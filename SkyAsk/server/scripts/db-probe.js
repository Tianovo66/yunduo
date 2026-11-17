#!/usr/bin/env node
/**
 * MySQL 方言事实探针（迁移验收第一步）。
 *
 * 用法：node scripts/db-probe.js   （连 .env 里 DB_* 指向的库；不写任何业务数据，临时表用完即删）
 *
 * 把迁移依赖的 7 条关键事实从"推断"钉成"事实"——
 * 任何一条不符合预期，说明驱动配置或 MySQL 版本与设计假设不符，先修再跑业务。
 */
const { pool, q, one, run, close } = require('../db/pool');
const config = require('../config/env');

let pass = 0;
let fail = 0;
const failList = [];

function check(name, ok, detail) {
  if (ok) {
    pass++;
    console.log(`  ✅ ${name}${detail ? `（${detail}）` : ''}`);
  } else {
    fail++;
    failList.push(name);
    console.log(`  ❌ ${name}${detail ? ` —— ${detail}` : ''}`);
  }
}

(async function main() {
  console.log('════════ MySQL 方言事实探针 ════════');
  console.log(`目标: ${config.db.host}:${config.db.port}/${config.db.name}\n`);

  // #1 会话时区固定 +00:00（时间口径前提）
  const tz = await one("SELECT @@session.time_zone AS tz");
  check('会话时区为 +00:00', tz.tz === '+00:00', `实际=${tz.tz}`);

  // #2 字符集（utf8mb4 四字节安全）
  const cs = await one("SELECT @@character_set_client AS cs, @@collation_connection AS coll");
  check('连接字符集为 utf8mb4', String(cs.cs).toLowerCase() === 'utf8mb4', `client=${cs.cs} collation=${cs.coll}`);

  // #3 服务端版本（表达式默认值 / CHECK 约束要求 8.0.13+/8.0.16+）
  const v = await one('SELECT VERSION() AS v');
  check('MySQL 版本 ≥ 8.0.16（表达式默认值 + CHECK 强制）', /^8\.0\.(1[6-9]|[2-9]\d)/.test(v.v) || /^[9-9]\./.test(v.v), `实际=${v.v}`);

  // 临时表：验证 #4~#7
  await q('DROP TABLE IF EXISTS `_probe_tmp`');
  try {
    // #4 表达式默认值 DEFAULT (UTC_TIMESTAMP()) 可用（RDS 8.0.13+）
    let okDefault = true;
    let defaultErr = '';
    try {
      await q('CREATE TABLE `_probe_tmp` (id INT PRIMARY KEY AUTO_INCREMENT, t DATETIME NOT NULL DEFAULT (UTC_TIMESTAMP()))');
    } catch (e) {
      okDefault = false;
      defaultErr = e.message;
    }
    check('DDL：DATETIME DEFAULT (UTC_TIMESTAMP()) 可用', okDefault, defaultErr);

    if (okDefault) {
      // #5 dateStrings:true 生效：DATETIME 读出为 'YYYY-MM-DD HH:MM:SS' 字符串（API 兼容关键）
      await run('INSERT INTO `_probe_tmp` (t) VALUES (UTC_TIMESTAMP())');
      const row = await one('SELECT t FROM `_probe_tmp` LIMIT 1');
      check('读出：DATETIME 为字符串且格式 YYYY-MM-DD HH:MM:SS',
        typeof row.t === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.t),
        `typeof=${typeof row.t} value=${row.t}`);

      // #6 值不变的 UPDATE affectedRows ≥ 1（mysql2 默认 CLIENT_FOUND_ROWS，与 SQLite changes 对齐）
      const upd = await run('UPDATE `_probe_tmp` SET t = ? WHERE id = 1', [row.t]);
      check('值不变的 UPDATE affectedRows ≥ 1（CLIENT_FOUND_ROWS 语义）', upd.affectedRows >= 1, `affectedRows=${upd.affectedRows}`);

      // #7 INSERT IGNORE 命中重复 → affectedRows = 0（幂等门控语义）
      await q('CREATE TABLE `_probe_idem` (id INT PRIMARY KEY, v INT)');
      await run('INSERT INTO `_probe_idem` (id, v) VALUES (1, 1)');
      const dup = await run('INSERT IGNORE INTO `_probe_idem` (id, v) VALUES (1, 2)');
      check('INSERT IGNORE 重复 → affectedRows = 0', dup.affectedRows === 0, `affectedRows=${dup.affectedRows}`);
      await q('DROP TABLE `_probe_idem`');
    }
  } finally {
    await q('DROP TABLE IF EXISTS `_probe_tmp`');
  }

  // #8 保留字列 interval 反引号可读写（mistake_book.interval 同款写法；用临时表独立验证，
  //    不依赖 schema 是否已建 —— 探针先于首次导入运行是常态）
  let kwOk = true;
  let kwErr = '';
  try {
    await q('CREATE TABLE `_probe_kw` (`id` INT PRIMARY KEY, `interval` DOUBLE NOT NULL DEFAULT 0)');
    await run('INSERT INTO `_probe_kw` (`id`, `interval`) VALUES (1, 0)');
    await run('UPDATE `_probe_kw` SET `interval` = 2.5 WHERE `id` = 1');
    const kwRow = await one('SELECT `interval` AS iv FROM `_probe_kw` WHERE `id` = 1');
    if (Number(kwRow.iv) !== 2.5) { kwOk = false; kwErr = `读出=${kwRow.iv}`; }
  } catch (e) {
    kwOk = false;
    kwErr = e.message;
  } finally {
    await q('DROP TABLE IF EXISTS `_probe_kw`');
  }
  check('保留字列 `interval` 反引号可读写（mistake_book.interval 同款）', kwOk, kwErr);

  // #9 LIMIT 占位符：整数参数经 query() 可用（字符串必须避免，数据层已 toInt 统一）
  const lim = await q('SELECT 1 AS x FROM DUAL LIMIT ?', [1]);
  check('LIMIT ? 传整数可用', lim.length === 1);

  console.log(`\n════════ 结果：${pass} 通过 / ${fail} 失败 ════════`);
  if (failList.length) {
    console.log('失败项：');
    failList.forEach((f) => console.log(`  · ${f}`));
  }
  await close();
  process.exit(fail > 0 ? 1 : 0);
})().catch(async (e) => {
  console.error('\n💥 探针执行异常:', e.message);
  await close().catch(() => {});
  process.exit(1);
});
