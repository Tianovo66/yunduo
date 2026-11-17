/**
 * Express 4 异步错误兜底（SQLite 同步时代不需要 —— 同步抛错 Express 自动接住）。
 *
 * 背景（2026-10 MySQL 迁移）：SQLite→MySQL 后所有控制器变异步（async 函数返回 Promise）。
 * Express 4 不会捕获被拒绝的 Promise：没有兜底时，任何一次 DB 报错都会变成
 * "请求挂起 + unhandledRejection"，而不是走进全局错误处理返回 500。
 *
 * 采用策略（评审建议的省力做法）：在控制器模块出口统一包装（wrapHandlers），
 * 而不是逐个路由注册点包 asyncHandler —— 11 个文件各一行，
 * 且未来新增路由自动获得兜底。两处内联处理器（index.js 的 /api/subjects、
 * routes/knowledge.js）单独用 asyncHandler 包。
 */

/**
 * 包装单个处理器：同步抛错与 Promise rejection 统一交给 next(err)。
 * 对同步函数透明（行为不变），因此也可用于暂未异步化的处理器。
 */
function asyncHandler(fn) {
  return function wrapped(req, res, next) {
    try {
      const result = fn(req, res, next);
      if (result && typeof result.then === 'function') {
        return result.catch(next);
      }
    } catch (e) {
      next(e);
    }
  };
}

/** 包装控制器模块的全部函数导出（保持非函数导出原样） */
function wrapHandlers(handlers) {
  const out = {};
  for (const [key, value] of Object.entries(handlers)) {
    out[key] = typeof value === 'function' ? asyncHandler(value) : value;
  }
  return out;
}

module.exports = { asyncHandler, wrapHandlers };
