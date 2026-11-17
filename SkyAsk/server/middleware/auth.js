const jwt = require('jsonwebtoken');
const config = require('../config/env');
const { isTokenRevoked } = require('../db/queries');

/**
 * JWT 访问令牌验证中间件（MySQL 迁移后为 async —— isTokenRevoked 走连接池）。
 *
 * 从 Authorization: Bearer <token> 提取并验证 access token。
 * 成功后将 decoded 挂载到 req.user，失败返回 401。
 * 支持自动跳过 refresh token（type: 'refresh' 的 token 不允许通过此中间件）。
 * 若令牌携带 jti 且已被吊销（登出/泄露），拒绝访问。
 *
 * 🔴 错误分流（迁移评审要求）：JWT 校验失败 → 401；DB 查询失败（隧道断/RDS 抖动）
 *    绝不能被同一个 catch 吞成"无效的认证令牌"——那会让全站在 DB 故障时显示登录失效。
 *    DB 错误一律 next(err) 交给全局错误处理（500/503）。
 */
async function authMiddleware(req, res, next) {
  // 已被上游 serviceAuth 认证（女娲/agent 出站调用，服务凭证 + userId），
  // 直接放行——此处不能再要求 Bearer JWT，否则 agent 调用会被 401 拦死。

  const header = req.headers.authorization;
  if (!header) {
    return res.status(401).json({ code: 401, message: '未提供认证令牌' });
  }
  const parts = header.split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer') {
    return res.status(401).json({ code: 401, message: '认证格式错误，请使用 Bearer <token>' });
  }
  const token = parts[1];

  let decoded;
  try {
    decoded = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    if (!Number.isSafeInteger(decoded.id) || decoded.id <= 0 || typeof decoded.username !== 'string' || typeof decoded.jti !== 'string' || !Number.isFinite(decoded.iat)) throw new Error('invalid claims');
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ code: 401, message: '登录已过期', data: { expired: true } });
    }
    return res.status(401).json({ code: 401, message: '无效的认证令牌' });
  }

  // 拒绝 refresh token 通过
  if (decoded.type === 'refresh') {
    return res.status(401).json({ code: 401, message: '请使用 access token' });
  }

  // 吊销检查（登出/泄露/改密/注销的令牌即使未过期也立即失效）—— DB 区，错误交给全局处理
  // 传 id 与 iat：除精确 jti 外，还覆盖「用户级哨兵」（改密/注销后签发时间早于分界线的会话）。
  try {
    if (decoded.jti && (await isTokenRevoked(decoded.jti, decoded.id, decoded.iat))) {
      return res.status(401).json({ code: 401, message: '登录已失效，请重新登录' });
    }
  } catch (e) {
    return next(e);
  }

  req.user = { id: decoded.id, username: decoded.username };
  next();
}

module.exports = authMiddleware;
