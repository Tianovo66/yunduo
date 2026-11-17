/**
 * 数据库初始化（MySQL 版）—— SQLite 时代内容的对应迁移说明：
 *   - 原 initSchema/migrate/rebuildQuestionsTable/pragma 逻辑全部退役：
 *     MySQL 库为全新创建、DDL 由 db/schema.js 单一事实源定义、无存量 CHECK 约束包袱；
 *   - 原「getDb() 单例连接 + closeDb()」由 db/pool.js 的连接池取代（q/one/run/tx/close）。
 *
 * 职责：
 *   1) ensureSchema()  —— 幂等建表（CREATE TABLE IF NOT EXISTS，表数见 db/schema.js）
 *   2) initDatabase()  —— ping 连通性 + ensureSchema + 表存在性校验
 *   3) 支持直接运行：`node db/init.js`（npm run db:setup）
 *
 * ⚠️ 已知边界（评审提示）：全部 DDL 是 IF NOT EXISTS，**给已有表加列不会生效**
 *    （旧库上新增列必须另写 ALTER 迁移，或直接新建表）。新增功能优先用"新表"方案。
 *
 * 调用纪律：DDL 只允许出现在「服务启动引导 / 显式脚本 / 测试助手」，
 *   业务模块（queries/learningQueries/adminQueries）不得在 require 期初始化数据库。
 */
const { getDdlStatements, TABLE_ORDER } = require('./schema');
const { q, ping, close } = require('./pool');
const config = require('../config/env');

/** 幂等建表：逐条执行 schema.js 的 DDL */
async function ensureSchema() {
  for (const ddl of getDdlStatements()) {
    await q(ddl);
  }
}

/** 校验 schema 定义的全部表都已就位（防"建到一半失败"被静默吞掉） */
async function verifyTables() {
  const rows = await q(
    `SELECT TABLE_NAME AS t FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${TABLE_ORDER.map(() => '?').join(',')})`,
    TABLE_ORDER
  );
  const present = new Set(rows.map((r) => r.t));
  const missing = TABLE_ORDER.filter((t) => !present.has(t));
  if (missing.length > 0) {
    throw new Error(`建表校验失败，缺失 ${missing.length} 张表: ${missing.join(', ')}`);
  }
  return TABLE_ORDER.length;
}

/** 初始化数据库（幂等）：ping + 建表 + 校验。启动引导处 await 调用。 */
async function initDatabase() {
  await ping();
  await ensureSchema();
  const n = await verifyTables();
  console.log(`✅ 数据库初始化完成 (MySQL): ${config.db.host}:${config.db.port}/${config.db.name}，${n} 张表就位`);
}

module.exports = { initDatabase, ensureSchema, verifyTables };

// 直接运行：node db/init.js —— 只建表不导数据（导数据见 db/import-sqlite.js）
if (require.main === module) {
  initDatabase()
    .then(() => close())
    .then(() => process.exit(0))
    .catch((e) => {
      console.error('❌ 数据库初始化失败:\n' + e.message);
      process.exit(1);
    });
}
