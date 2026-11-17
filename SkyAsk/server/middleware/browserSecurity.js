function createBrowserSecurity(config) {
  return (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (req.headers['sec-fetch-site'] === 'cross-site' || (origin && (origin === 'null' || !config.corsOrigin.includes(origin)))) {
      return res.status(403).json({ code: 403, message: '请求来源不被允许，请从飞问页面操作' });
    }
    next();
  };
}
module.exports = { createBrowserSecurity };
