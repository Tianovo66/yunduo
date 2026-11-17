/**
 * 管理员鉴权中间件（MySQL 迁移后为 async —— getUserRole 走连接池）
 *
 * 🔴 角色以数据库为准，不信任 JWT 里的 role 声明。
 *    原因：access token 有效期内如果管理员被降权，仅看 token 会导致权限"粘住"；
 *    而且 token 载荷一旦被伪造（密钥泄露场景），DB 查询是最后一道闸。
 *    单次 SELECT 走主键索引，开销可忽略。
 *
 * 必须挂在 authMiddleware 之后（依赖 req.user.id）。
 * DB 查询失败时 next(err)（不伪装 403/401），由全局错误处理返回 500。
 */
const { getUserRole } = require('../db/adminQueries');
const { fail } = require('../config/response');
const logger = require('../config/logger');

async function requireAdmin(req, res, next) {
  if (!req.user || !req.user.id) {
    return fail(res, 401, '未认证', 401);
  }
  let role;
  try {
    role = await getUserRole(req.user.id);
  } catch (e) {
    return next(e);
  }
  if (role !== 'admin') {
    // 记录越权尝试，便于审计
    logger.warn({ userId: req.user.id, path: req.originalUrl, role }, '非管理员访问管理接口被拒');
    // 不透露"这是管理接口"，统一返回 403
    return fail(res, 403, '无权限执行此操作', 403);
  }
  req.user.role = role;
  next();
}

module.exports = requireAdmin;
