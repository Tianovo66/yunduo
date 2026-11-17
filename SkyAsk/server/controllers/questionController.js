const {
  getSubjectTree,
  queryQuestions,
  getQuestionById,
  isQuestionFavorited,
  getUserLastAnswer,
  addUserRecord,
  upsertMistakeBook,
  scheduleMistakeReview,
} = require('../db/queries');
const { cachedAsync, invalidate } = require('../config/cache');
const { ok, fail } = require('../config/response');
// ❌ 旧实现：只用 isAnswerCorrect（布尔判分），大题恒为 false、填空题无部分分
// const { isAnswerCorrect } = require('../utils/scoring');
const { gradeAnswer } = require('../utils/scoring');
const { wrapHandlers } = require('../utils/asyncHandler');
const logger = require('../config/logger');

async function subjects(req, res) {
  const tree = await cachedAsync('subject:tree', () => getSubjectTree(), 120);
  return ok(res, tree);
}

async function list(req, res) {
  const { subject_id, chapter_id, kp_id, difficulty, type, page = 1, size = 20 } = req.query;
  const result = await queryQuestions({ subject_id, chapter_id, kp_id, difficulty, type, page, size });
  // 🔴 queryQuestions 用的是 SELECT q.*，会把 correct_answer / explanation 一并带出。
  //    列表接口一次能拉 100 条，泄露面比详情接口大得多 —— 必须在出口统一剥离。
  //    只在控制器层剥离，不改 queryQuestions 本身，避免影响组卷等内部调用方。
  // return ok(res, result);
  return ok(res, {
    ...result,
    list: (result.list || []).map(stripAnswer),
  });
}

/**
 * 剥离题目载荷中的答案字段。
 * 🔴 未作答前绝不能把 correct_answer / explanation 下发到客户端 ——
 *    只要下发了，任何人都能在 DevTools / 抓包里直接看到答案，
 *    客户端判分也就失去意义。
 *
 * 🔴 scoring_rubric 同样是答案。大题的评分标准里逐条列着得分关键词
 *    （如「迎角」「临界」「推杆」），拿到 rubric 等于拿到答案要点，
 *    照抄关键词就能拿满分。R1 新增该字段后必须一并剥离。
 */
function stripAnswer(question) {
  // ❌ 旧实现：漏了 scoring_rubric，大题评分关键词随列表接口泄露
  // const { correct_answer, explanation, ...safe } = question;
  // return safe;
  const { correct_answer, explanation, scoring_rubric, ...safe } = question;
  return safe;
}

async function detail(req, res) {
  const id = parseInt(req.params.id, 10);
  const userId = req.user.id;
  const question = await cachedAsync(`question:${id}`, () => getQuestionById(id), 30);
  if (!question) return fail(res, 404, '题目不存在', 404);
  // 收藏状态按用户实时查询（不放入 question 公共缓存，避免串用户）
  const favorited = await isQuestionFavorited(userId, id);

  // 已作答过的题目（错题本 / 收藏复习场景）才回传答案与解析
  const last = await getUserLastAnswer(userId, id);
  const answered = !!last;
  const payload = answered ? { ...question } : stripAnswer(question);

  return ok(res, {
    ...payload,
    favorited,
    answered,
    // 回显上次作答，供前端还原选择态
    last_answer: last ? last.user_answer : null,
    last_is_correct: last ? last.is_correct === 1 : null,
  });
}

/**
 * 单题作答提交 —— 后端判分权威。
 * 客户端提交答案后由后端比对并落库，返回 is_correct / correct_answer / explanation。
 * 与 /exam/submit 共用 utils/scoring.js，保证整卷与单题判分口径完全一致。
 */
async function answer(req, res) {
  const id = parseInt(req.params.id, 10);
  const userId = req.user.id;
  const { user_answer, used_time, client_uuid } = req.body;

  const question = await getQuestionById(id);
  if (!question) return fail(res, 404, '题目不存在', 404);

  // ❌ 旧实现：布尔判分
  // const isCorrect = isAnswerCorrect(question.question_type, user_answer, question.correct_answer);
  // 统一走 gradeAnswer：单选/多选/判断走全对全错，填空按空给分，大题按关键词权重给分
  const grade = gradeAnswer(question, user_answer);
  const isCorrect = grade.isCorrect;

  // client_uuid 幂等：离线队列重发同一条作答时不重复计数
  // （INSERT IGNORE 命中重复时 info.changes === 0，与 SQLite OR IGNORE 语义一致）
  const info = await addUserRecord({
    user_id: userId,
    question_id: id,
    user_answer: String(user_answer),
    is_correct: isCorrect ? 1 : 0,
    used_time: used_time || 0,
    client_uuid: client_uuid || null,
    score: grade.score,
  });
  const isFirstWrite = !info || info.changes > 0;
  if (isFirstWrite) {
    // 待人工复核的大题不进错题本 —— 机器判定不可靠时不应污染错题数据
    if (grade.needsManualReview) {
      // 不做错题本 / SM-2 副作用，等待人工批阅
    } else if (!isCorrect) {
      await upsertMistakeBook(userId, id);
    } else {
      await scheduleMistakeReview(userId, id, 5);
    }
  }

  invalidate(`mistakes:${userId}`);
  invalidate(`stats:${userId}`);
  logger.info({ userId, questionId: id, isCorrect, score: grade.score }, '单题作答');

  return ok(res, {
    question_id: id,
    is_correct: isCorrect,
    // 判分明细：前端据此渲染部分分与逐空对错
    ratio: grade.ratio,
    score: grade.score,
    max_score: grade.maxScore,
    needs_manual_review: grade.needsManualReview,
    detail: grade.detail,
    correct_answer: question.correct_answer,
    explanation: question.explanation || '',
  });
}

module.exports = wrapHandlers({ subjects, list, detail, answer });
