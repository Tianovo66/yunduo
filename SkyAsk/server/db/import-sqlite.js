#!/usr/bin/env node
/**
 * SQLite → MySQL 一次性数据迁移脚本（2026-10 迁 RDS 用）。
 *
 * 用法：
 *   node db/import-sqlite.js                # 导入到 .env 里 DB_NAME 指向的库（目标非空会拒绝）
 *   node db/import-sqlite.js --reset        # 先 TRUNCATE 全部目标表再导（可重复执行；测试库重灌用）
 *   node db/import-sqlite.js --dry-run      # 只统计与比对，不写任何数据
 *   node db/import-sqlite.js --source=x.db  # 指定 SQLite 源文件（默认 data/hangyi_quiz.db）
 *
 * 设计要点（评审结论均已落实）：
 *   - 源库以 better-sqlite3 readonly 打开（会连同 -wal 一起读，取到最新已提交数据）；
 *   - 全程占用「单条专用连接」并在其上 SET FOREIGN_KEY_CHECKS=0 —— FK 检查是
 *     session 级的，用连接池会串连接，禁用失效（chapters.parent_id 自引用、
 *     任意表顺序插入都依赖这一点）；
 *   - 列取 SQLite 与 MySQL 的交集（未来 schema 演进后旧快照仍可导）；
 *   - 时间列归一化：revoked_tokens.expires_at 存量 149 行是 toISOString() 的
 *     ISO 串（带 T/Z，MySQL 严格模式会 1292），user_records.created_at 有纯日期行，
 *     一律经 toUtcSqlStr 清洗；DATE 列只取日期部分（避免严格模式截断告警）；
 *   - 导入后逐表行数比对 + 外键悬挂抽查，不一致即非零退出。
 */
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const { pool, close } = require('./pool');
const { ensureSchema, verifyTables } = require('./init');
const { TABLE_ORDER, DATETIME_COLUMNS, DATE_COLUMNS } = require('./schema');
const { toUtcSqlStr } = require('../utils/dateTime');

// ============================================================
// 参数解析
// ============================================================
const args = process.argv.slice(2);
const RESET = args.includes('--reset');
const DRY_RUN = args.includes('--dry-run');
const sourceArg = args.find((a) => a.startsWith('--source='));
const SOURCE = sourceArg ? sourceArg.slice('--source='.length) : path.join(__dirname, '..', 'data', 'hangyi_quiz.db');

const CHUNK = 200; // 每批多行 INSERT 的行数（表都很小，200 足够且不碰 max_allowed_packet）

// ============================================================
// 工具
// ============================================================

/** 时间值归一化：DATETIME → 'YYYY-MM-DD HH:MM:SS'；DATE → 'YYYY-MM-DD'；空串 → NULL */
function normalizeTime(v, isDateOnly) {
  if (v == null) return null;
  const s = toUtcSqlStr(v);
  if (s == null) return null;
  return isDateOnly ? s.slice(0, 10) : s;
}

/** 分块执行多行 INSERT */
async function batchInsert(conn, table, columns, rows) {
  if (rows.length === 0) return 0;
  const colSql = columns.map((c) => `\`${c}\``).join(', ');
  let inserted = 0;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const valuesSql = chunk.map(() => `(${columns.map(() => '?').join(', ')})`).join(', ');
    const flat = [];
    for (const row of chunk) for (const c of columns) flat.push(row[c]);
    await conn.query(`INSERT INTO \`${table}\` (${colSql}) VALUES ${valuesSql}`, flat);
    inserted += chunk.length;
  }
  return inserted;
}

// ============================================================
// 主流程
// ============================================================
(async function main() {
  console.log('════════ SQLite → MySQL 数据迁移 ════════');
  console.log(`源:      ${SOURCE}`);
  console.log(`目标:    ${process.env.DB_HOST || '127.0.0.1'}:${process.env.DB_PORT || '3306'}/${process.env.DB_NAME}`);
  console.log(`模式:    ${DRY_RUN ? 'dry-run（只比对不写入）' : RESET ? 'reset（先清空再导）' : '增量校验（目标非空将拒绝）'}\n`);

  if (!fs.existsSync(SOURCE)) {
    console.error(`❌ 找不到源 SQLite 文件: ${SOURCE}`);
    process.exit(1);
  }
  const sqlite = new Database(SOURCE, { readonly: true });

  // 1) 目标库确保 schema 就位
  await ensureSchema();
  await verifyTables();

  // 2) 源/目标列交集
  // 🔴 源 SQLite 缺失的表（迁移后新增的表，如 user_checkins / user_feedback）跳过而非报错：
  //    新表在旧快照里本就不存在，属预期；重灌测试库（--reset）也必须能跑通。
  //    做法：先取源库表集合，缺失表按空处理（0 行），行数校验「源 0 / 目标 0」自动吻合。
  const srcTables = new Set(
    sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
  );
  const columnsByTable = {};
  const skippedTables = [];
  for (const table of TABLE_ORDER) {
    if (!srcTables.has(table)) {
      columnsByTable[table] = [];
      skippedTables.push(table);
      continue;
    }
    const srcCols = sqlite.prepare(`PRAGMA table_info("${table}")`).all().map((r) => r.name);
    const [dstRows] = await pool.query(
      'SELECT COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
      [table]
    );
    const dstCols = new Set(dstRows.map((r) => r.c));
    columnsByTable[table] = srcCols.filter((c) => dstCols.has(c));
    if (columnsByTable[table].length === 0) {
      throw new Error(`表 ${table} 在源/目标之间没有交集列，schema 疑似不匹配`);
    }
  }

  // 3) 读取源数据（含时间列归一化）
  const data = {};
  let srcTotal = 0;
  for (const table of TABLE_ORDER) {
    if (columnsByTable[table].length === 0) {
      data[table] = [];
      console.log(`  [跳过] ${table.padEnd(22)} （源快照无此表，迁移后新增）`);
      continue;
    }
    const cols = columnsByTable[table];
    const dtCols = new Set(DATETIME_COLUMNS[table] || []);
    const dateCols = new Set(DATE_COLUMNS[table] || []);
    const rows = sqlite.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(', ')} FROM "${table}"`).all();
    for (const row of rows) {
      for (const c of dtCols) if (c in row) row[c] = normalizeTime(row[c], false);
      for (const c of dateCols) if (c in row) row[c] = normalizeTime(row[c], true);
    }
    data[table] = rows;
    srcTotal += rows.length;
    console.log(`  [源] ${table.padEnd(24)} ${rows.length} 行`);
  }
  console.log(`\n源共 ${srcTotal} 行，${TABLE_ORDER.length} 张表\n`);

  if (DRY_RUN) {
    console.log('✅ dry-run 完成：列交集与时间归一化均通过，未写入任何数据。');
    sqlite.close();
    await close();
    return;
  }

  // 4) 专用连接：禁用 FK 检查（session 级）→ 清空（可选）→ 导入 → 恢复
  const conn = await pool.getConnection();
  try {
    // 4a) 目标非空保护
    let dstTotal = 0;
    for (const table of TABLE_ORDER) {
      const [r] = await conn.query(`SELECT COUNT(*) AS c FROM \`${table}\``);
      dstTotal += r[0].c;
    }
    if (dstTotal > 0 && !RESET) {
      console.error(`❌ 目标库已有 ${dstTotal} 行数据。请先确认是否为预期（重导请加 --reset）。`);
      process.exit(3);
    }

    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    try {
      if (RESET && dstTotal > 0) {
        console.log('🧹 --reset：清空目标表…');
        for (const table of [...TABLE_ORDER].reverse()) {
          await conn.query(`TRUNCATE TABLE \`${table}\``);
        }
      }

      // 4b) 逐表批量导入
      console.log('📥 开始导入…');
      for (const table of TABLE_ORDER) {
        const inserted = await batchInsert(conn, table, columnsByTable[table], data[table]);
        console.log(`  [导] ${table.padEnd(24)} ${inserted} 行`);
      }
    } finally {
      await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    }

    // 5) 校验：逐表行数 + 外键悬挂抽查
    console.log('\n🔍 校验…');
    let bad = 0;
    for (const table of TABLE_ORDER) {
      const [r] = await conn.query(`SELECT COUNT(*) AS c FROM \`${table}\``);
      const okCount = r[0].c === data[table].length;
      if (!okCount) bad++;
      console.log(`  ${okCount ? '✅' : '❌'} ${table.padEnd(24)} 源 ${data[table].length} / 目标 ${r[0].c}`);
    }
    const danglingChecks = [
      ['user_records.user_id → users', 'SELECT COUNT(*) c FROM user_records ur LEFT JOIN users u ON u.id = ur.user_id WHERE u.id IS NULL'],
      ['user_records.question_id → questions', 'SELECT COUNT(*) c FROM user_records ur LEFT JOIN questions q ON q.id = ur.question_id WHERE q.id IS NULL'],
      ['mistake_book.user_id → users', 'SELECT COUNT(*) c FROM mistake_book mb LEFT JOIN users u ON u.id = mb.user_id WHERE u.id IS NULL'],
      ['options.question_id → questions', 'SELECT COUNT(*) c FROM options o LEFT JOIN questions q ON q.id = o.question_id WHERE q.id IS NULL'],
      ['error_questions.kp → knowledge_points(悬挂知识点)', 'SELECT COUNT(*) c FROM questions q LEFT JOIN knowledge_points kp ON kp.id = q.knowledge_point_id WHERE q.knowledge_point_id IS NOT NULL AND kp.id IS NULL'],
      ['daily_quiz_items.set_id → daily_quiz_sets', 'SELECT COUNT(*) c FROM daily_quiz_items i LEFT JOIN daily_quiz_sets s ON s.id = i.set_id WHERE s.id IS NULL'],
    ];
    for (const [label, sql] of danglingChecks) {
      const [r] = await conn.query(sql);
      const ok = r[0].c === 0;
      if (!ok) bad++;
      console.log(`  ${ok ? '✅' : '❌'} ${label}${ok ? '' : ` —— ${r[0].c} 行悬挂!`}`);
    }

    if (bad > 0) {
      console.error(`\n❌ 校验未通过（${bad} 项），请检查上方输出。`);
      process.exit(4);
    }
    console.log('\n✅ 迁移完成，全部校验通过。');
    console.log('   回滚方式：目标库 --reset 重导即可；业务回滚 = 切回迁移前的代码版本。');
  } finally {
    conn.release();
    sqlite.close();
  }

  await close();
})().catch((e) => {
  console.error('❌ 迁移失败:', e.message);
  process.exit(1);
});
