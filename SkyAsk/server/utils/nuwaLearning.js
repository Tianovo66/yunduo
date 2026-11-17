const BRIDGE = 'http://127.0.0.1:3473/plugins/nuwa-learning';
function error(status, message) { return Object.assign(new Error(message), { statusCode: status }); }
function authorization(req) {
  const value = req.headers.authorization;
  if (req.user?.service || req.authMode === 'service' || req.headers['x-skyask-service-token'] || !/^Bearer [A-Za-z0-9_.-]{1,8192}$/.test(value || '')) {
    throw error(401, '请使用当前飞问学生登录身份授权女娲学习功能');
  }
  return value;
}
async function bridgeCall(req, path, body, fetchImpl = fetch) {
  const token = authorization(req);
  let response;
  try {
    response = await fetchImpl(BRIDGE + path, { method: 'POST', headers: { Authorization: token, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(10000) });
  } catch { throw error(503, '女娲学习授权服务暂不可用'); }
  let envelope;
  try { envelope = await response.json(); } catch { throw error(502, '女娲学习授权结果格式异常'); }
  if (!response.ok || envelope?.code !== 0) throw error([400, 401, 403, 429].includes(response.status) ? response.status : 503,
    response.status === 401 ? '登录或女娲学习授权已失效' : envelope?.message || '女娲学习授权请求失败');
  return envelope.data;
}
module.exports = { bridgeCall };
