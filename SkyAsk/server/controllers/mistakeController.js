const { getMistakeBook, masterMistake } = require('../db/queries');
const { retryMistake } = require('../services/agentTools');
const { cachedAsync, invalidate } = require('../config/cache');
const { ok, fail } = require('../config/response');
const { wrapHandlers } = require('../utils/asyncHandler');
const logger = require('../config/logger');

async function list(req, res) {
  const userId = req.user.id;
  const { kp_id, page = 1, size = 20, due_only } = req.query;
  // due_only：女娲/agent 只要到期需复习的错题时传 true（路由层已 toBoolean，此处兼容字符串形态）
  const dueOnly = due_only === true || due_only === 'true' || due_only === '1';
  // 缓存键必须带上 dueOnly，否则两种筛选结果会互相污染
  const result = await cachedAsync(
    `mistakes:${userId}:${kp_id || ''}:${page}:${size}:${dueOnly ? 'due' : 'all'}`,
    () => getMistakeBook(userId, kp_id || undefined, page, size, dueOnly),
    30
  );
  return ok(res, result);
}

async function master(req, res) {
  const userId = req.user.id;
  const questionId = parseInt(req.params.question_id, 10);
  const updated = await masterMistake(userId, questionId);
  if (!updated) return fail(res, 404, '该题目不在您的错题本中', 404);
  invalidate(`mistakes:${userId}`);
  logger.info({ userId, questionId }, '标记掌握');
  return ok(res, null, '已标记为已掌握');
}

// POST /api/mistakes/:question_id/retry —— 错题重做提交（云朵插件三 retryMistake）
async function retry(req, res) {
  const userId = req.user.id;
  const questionId = parseInt(req.params.question_id, 10);
  const { user_answer, used_time, client_uuid } = req.body;
  if (user_answer == null) return fail(res, 400, 'user_answer 必填');
  const r = await retryMistake(userId, questionId, user_answer, { used_time: used_time || 0, client_uuid: client_uuid || null });
  if (r.error) return fail(res, 404, r.error, 404);
  return ok(res, r);
}

module.exports = wrapHandlers({ list, master, retry });
