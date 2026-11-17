const { toggleFavorite, getFavorites, getUserLastAnswer } = require('../db/queries');
const { cachedAsync, invalidate } = require('../config/cache');
const { ok } = require('../config/response');
const { wrapHandlers } = require('../utils/asyncHandler');

/**
 * 剥离答案字段。
 * 🔴 getFavorites 走的是 SELECT q.*，会带出 correct_answer / explanation。
 *    收藏 ≠ 已作答 —— 用户完全可以先收藏一道没做过的题，再从收藏列表里直接读答案，
 *    这会绕开 /questions/:id 的答案屏蔽。因此这里也要按"是否已作答"分别处理。
 */
function stripAnswer(question) {
  const { correct_answer, explanation, ...safe } = question;
  return safe;
}

async function toggle(req, res) {
  const userId = req.user.id;
  const questionId = parseInt(req.params.question_id, 10);
  const result = await toggleFavorite(userId, questionId);
  invalidate(`favorites:${userId}`);
  return ok(res, result, result.favorited ? '已收藏' : '已取消收藏');
}

async function list(req, res) {
  const userId = req.user.id;
  const { page = 1, size = 20 } = req.query;
  const result = await cachedAsync(`favorites:${userId}:${page}:${size}`, () => getFavorites(userId, page, size), 30);
  // 已作答过的题才回传答案与解析，未作答的一律剥离。
  // 原实现 forEach 串行 await 会是 N 个 RTT，这里 Promise.all 并发拉取（顺序由 map 保持）
  const list = await Promise.all((result.list || []).map(async (q) => {
    const last = await getUserLastAnswer(userId, q.id);
    if (last) {
      return { ...q, answered: true, last_answer: last.user_answer, last_is_correct: last.is_correct === 1 };
    }
    return { ...stripAnswer(q), answered: false, last_answer: null, last_is_correct: null };
  }));
  return ok(res, { ...result, list });
}

module.exports = wrapHandlers({ toggle, list });
