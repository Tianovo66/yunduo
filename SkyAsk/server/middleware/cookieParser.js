/**
 * 极简 cookie 解析中间件（零依赖，避免引入额外包）
 * 将 req.headers.cookie 解析为 req.cookies 对象（仅解析，不签名校验）。
 */
function cookieParser(req, _res, next) {
  req.cookies = {};
  const raw = req.headers.cookie;
  if (!raw) return next();
  for (const pair of raw.split(';')) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const name = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    if (name) {
      try {
        req.cookies[name] = decodeURIComponent(value);
      } catch {
        req.cookies[name] = value;
      }
    }
  }
  next();
}

module.exports = cookieParser;
