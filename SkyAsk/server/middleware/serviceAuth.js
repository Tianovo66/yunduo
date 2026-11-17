/**
 * 保留历史服务头入口，但共享密钥不能选择学生身份。
 * 本人 JWT 继续交给正常鉴权；学习档案使用既有短期只读授权协议。
 */
function serviceAuth(req, res, next) {
  const token = req.headers['x-skyask-service-token'];
  // 无服务凭证：交给下游 JWT 中间件处理（浏览器/App 正常流程）
  if (!token) return next();

  // Shared platform secrets never select a student's identity. Existing Bearer
  // callers continue through normal JWT authorization; userId is not trusted.
  if (req.headers.authorization?.startsWith('Bearer ')) return next();
  return res.status(403).json({ code: 403, message: '共享服务凭证不能访问个人数据，请使用本人登录或学习档案只读授权' });
}

module.exports = serviceAuth;
