/**
 * 测试直连数据库助手（MySQL 版，替代 SQLite 时代的 better-sqlite3 withDb）。
 *
 * 用法：
 *   const { withDb } = require('./db-helper');
 *   const row = await withDb(({ one }) => one('SELECT id FROM users WHERE username = ?', [username]));
 *
 * 说明：
 *   - 复用主进程连接池（DB_* 来自环境变量）；tests/run-all.js 会给子进程注入
 *     DB_NAME=flyask_test，测试数据都落在测试库，不碰生产库；
 *   - 池的连接由各测试脚本末尾的 process.exit 强制回收（原实现每次 withDb 开关一次
 *     SQLite 句柄；连接池按进程共享，无需逐次关闭）；如脚本可能在无 exit 路径下退出，
 *     可调用 closeTestDb() 显式关池。
 */
const { q, one, run, tx, close } = require('../db/pool');

/** fn 收到 { q, one, run, tx } 四个原语，返回值（含 Promise）原样透传 */
function withDb(fn) {
  return fn({ q, one, run, tx });
}

/** 显式关闭连接池（多数测试用 process.exit 强制退出，可不调用） */
function closeTestDb() {
  return close();
}

module.exports = { withDb, closeTestDb };
