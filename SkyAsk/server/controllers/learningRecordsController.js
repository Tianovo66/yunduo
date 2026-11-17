const { pluginCall, readRecords } = require('../utils/learningRecords');
const { wrapHandlers } = require('../utils/asyncHandler');
const { ok } = require('../config/response');
function exact(value, keys) { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) throw Object.assign(new Error('不接受userId等身份选择参数'), { statusCode: 400 }); }
async function read(req, res) {
  exact(req.query, ['days']);
  const raw = req.query.days ?? '7';
  if (typeof raw !== 'string' || !/^\d{1,2}$/.test(raw)) throw Object.assign(new Error('统计天数不合法'), { statusCode: 400 });
  return ok(res, await readRecords(req, Number(raw)));
}
async function grant(req, res) {
  exact(req.query, []); exact(req.body, ['consent']);
  if (req.body.consent !== true) throw Object.assign(new Error('请先确认本次档案只读授权'), { statusCode: 400 });
  return ok(res, await pluginCall(req, '/grant', { consent: true }));
}
async function revoke(req, res) {
  exact(req.query, []); exact(req.body, ['learning_code']);
  if (typeof req.body.learning_code !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(req.body.learning_code)) throw Object.assign(new Error('授权码不合法'), { statusCode: 400 });
  return ok(res, await pluginCall(req, '/revoke', { learning_code: req.body.learning_code }));
}
module.exports = wrapHandlers({ read, grant, revoke });
