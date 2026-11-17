const { bridgeCall } = require('../utils/nuwaLearning');
const { wrapHandlers } = require('../utils/asyncHandler');
const { ok } = require('../config/response');
function exact(value, keys) { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) throw Object.assign(new Error('不接受userId等身份选择参数'), { statusCode: 400 }); }
async function grant(req, res) {
  exact(req.query, []); exact(req.body, ['consent']);
  if (req.body.consent !== true) throw Object.assign(new Error('请先确认允许女娲读取本人学习证据并写回本次练习结果'), { statusCode: 400 });
  return ok(res, await bridgeCall(req, '/authorize', { consent: true, scopes: ['learning:read', 'learning:practice'] }));
}
async function revoke(req, res) {
  exact(req.query, []); exact(req.body, ['learning_code']);
  if (typeof req.body.learning_code !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(req.body.learning_code)) throw Object.assign(new Error('授权码不合法'), { statusCode: 400 });
  return ok(res, await bridgeCall(req, '/revoke', { learning_code: req.body.learning_code }));
}
module.exports = wrapHandlers({ grant, revoke });
