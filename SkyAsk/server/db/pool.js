/**
 * MySQL 连接池 —— 全后端唯一数据库入口（阿里云 RDS / 本地 SSH 隧道共用）。
 *
 * 背景（2026-10）：后端自 better-sqlite3（同步单连接）迁移到 RDS MySQL（异步连接池）。
 * 三个数据访问模块（queries / learningQueries / adminQueries）及各控制器统一经由
 * 本模块的 q / one / run / tx 原语访问数据库。
 *
 * 🔴 铁律：数据层函数内部一律不得出现裸 pool.query()。
 *    必须走 q/one/run —— 它们经由 AsyncLocalStorage 感知"当前是否在事务里"：
 *    事务中自动改用事务连接，事务外的模块级函数调用（如 examController 事务体内
 *    调 addUserRecord）才能被同一个 BEGIN/COMMIT 真正包住。绕开则事务形同虚设。
 *
 * 时间口径：
 *   - 库内时间一律 UTC（DATETIME 列）；显式 SQL 一律用 UTC_TIMESTAMP()，
 *     不依赖实例/会话默认时区；pool.on('connection') 里再固定 session time_zone='+00:00' 作保险丝；
 *   - dateStrings:true 让 DATETIME/DATE 以 'YYYY-MM-DD HH:MM:SS' / 'YYYY-MM-DD' 字符串返回，
 *     与 SQLite 时代的 API 响应格式、utils 侧 utcToLocalStr 的假定完全一致
 *     （默认行为是返回 JS Date 对象，JSON 序列化会变成 ISO 串并随时区漂移，破坏兼容）。
 *
 * 驱动选择：统一用 pool.query()（文本协议，客户端转义）而不是 pool.execute()
 *   （二进制预处理协议）。原因：本项目大量使用动态 IN (...) 占位符与 LIMIT ? OFFSET ?，
 *   mysql2 的 execute() 对 LIMIT 数值占位符在 MySQL ≥8.0.22 会抛
 *   "Incorrect arguments to mysqld_stmt_execute"；query() 无此坑。
 *   配套纪律：LIMIT/OFFSET 参数一律先经 toInt() 归一化成 number。
 */
const { AsyncLocalStorage } = require('async_hooks');
const mysql = require('mysql2/promise');
const config = require('../config/env');
const logger = require('../config/logger');

const pool = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.name,
  // charset 按 collation 名传（mysql2 对裸 'utf8mb4' 在部分版本会 Unknown charset；
  // 旧版还把 utf8mb4_unicode_ci 错映射成 3 字节 clientEncoding，故用 0900 系列 + SET NAMES 双保险）
  charset: 'utf8mb4_0900_ai_ci',
  connectionLimit: config.db.connectionLimit,
  waitForConnections: true,
  queueLimit: 0,
  dateStrings: true, // DATETIME/DATE → 字符串（见文件头「时间口径」）
  decimalNumbers: true, // SUM()/AVG() 返回 DECIMAL，默认给字符串，会让 stats 接口数值类型漂移
  timezone: 'Z', // 驱动侧 Date→字符串换算固定 UTC（与库内 UTC 语义一致）
  connectTimeout: 10000, // 连不上尽快失败，便于启动时给出明确的「隧道未开」提示
});

// 保险丝：每个新连接固定会话时区为 UTC + 明确 NAMES（防 clientEncoding 映射问题）。
// 显式 SQL 不依赖它（一律 UTC_TIMESTAMP()），这里防的是将来有人写 NOW()/CURRENT_TIMESTAMP
// 时静默写进 +8 墙钟时间。注意：'connection' 事件回传核心（回调式）连接对象，写法无关 promise 池。
pool.on('connection', (conn) => {
  conn.query("SET time_zone = '+00:00', NAMES utf8mb4 COLLATE utf8mb4_0900_ai_ci", (err) => {
    if (err) logger.warn({ err: err.message }, '[db] 设置会话时区/字符集失败（显式 SQL 不受影响）');
  });
});

// ============================================================
// AsyncLocalStorage：让事务对"模块级函数"也生效（见文件头铁律）
// ============================================================
const als = new AsyncLocalStorage();

/** 当前执行器：事务内为事务连接，事务外为连接池 */
function exec() {
  return als.getStore()?.conn || pool;
}

/**
 * 把 LIMIT/OFFSET/分页参数归一化为安全整数。
 * 🔴 必须：query() 文本协议下字符串会被加引号变成 LIMIT '20' → 1064 语法错误。
 */
function toInt(v, fallback) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function shapeResult(result) {
  // 双命名（changes/lastInsertRowid 为 better-sqlite3 兼容别名）：
  // 迁移期约 20 处读点原样可用；5 处幂等门控（info.changes > 0）语义见各调用点注释。
  // INSERT IGNORE 命中重复时 affectedRows=0，与 SQLite changes=0 完全一致；
  // ⚠️ 注意 INSERT IGNORE 会把 FK/CHECK/截断类错误降级为 warning 并丢行（SQLite 的 OR IGNORE 不会），
  //    因此 warningStatus>0 时记一条 debug 日志，便于排查这类"静默丢行"。
  const out = {
    affectedRows: result.affectedRows || 0,
    insertId: Number(result.insertId) || 0,
    warningStatus: result.warningStatus || 0,
  };
  out.changes = out.affectedRows;
  out.lastInsertRowid = out.insertId;
  return out;
}

/** 查询多行（Promise<Array>） */
async function q(sql, params = []) {
  const [rows] = await exec().query(sql, params);
  return rows;
}

/** 查询单行（Promise<object|null>，无行时返回 null 而非 undefined） */
async function one(sql, params = []) {
  const [rows] = await exec().query(sql, params);
  return rows[0] ?? null;
}

/** 执行写语句（Promise<{affectedRows, insertId, changes, lastInsertRowid, warningStatus}>） */
async function run(sql, params = []) {
  const [result] = await exec().query(sql, params);
  const out = shapeResult(result);
  if (out.warningStatus > 0) {
    logger.debug({ sql: String(sql).slice(0, 80), warnings: out.warningStatus }, '[db] 语句产生 warning（检查是否有被忽略的错误）');
  }
  return out;
}

/**
 * 事务：fn 返回值透传；失败自动 rollback 后原样抛出；连接一定归还池。
 *
 * 与 better-sqlite3 的对应：
 *   原 `const tx = db.transaction(fn); tx(args)` → 现 `await tx(fn, args)`；
 *   fn 内部调用任何数据层函数（q/one/run）都会自动落到同一事务连接（ALS）。
 *   嵌套调用（事务体内再 tx()）：直接复用外层事务，不重复 BEGIN。
 */
async function tx(fn, ...args) {
  const existing = als.getStore();
  if (existing) return fn.apply(null, args); // 已在外层事务里：复用，不再嵌套事务
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await als.run({ conn }, () => fn.apply(null, args));
    await conn.commit();
    return result;
  } catch (e) {
    try { await conn.rollback(); } catch { /* 连接已断等情况忽略，原错误优先 */ }
    throw e;
  } finally {
    conn.release();
  }
}

/** 连通性探针（启动引导 / 测试助手用），失败时抛出带排障提示的错误 */
async function ping() {
  try {
    const conn = await pool.getConnection();
    try { await conn.ping(); } finally { conn.release(); }
  } catch (e) {
    const target = `${config.db.host}:${config.db.port}/${config.db.name} (user=${config.db.user})`;
    throw new Error(
      `无法连接 MySQL：${target} —— ${e.code || e.message}\n` +
      `  本地开发的常见原因：SSH 隧道未建立（ssh -N -L 3307:<RDS内网地址>:3306 <user>@120.26.122.250），\n` +
      `  或 RDS 白名单未放行 / DB_* 配置错误。详见 docs/迁移_RDS_MySQL.md。`
    );
  }
}

/** 关闭池（优雅停机用） */
async function close() {
  await pool.end();
}

module.exports = { pool, q, one, run, tx, ping, close, toInt };
