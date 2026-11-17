/**
 * 云朵 agent 工具服务层（Single Surface：HTTP 路由 + MCP server 共用）
 *
 * 所有「云朵」在女娲平台可调用的工具，其业务逻辑统一收敛于此模块。
 * routes/knowledge.js、routes/grading.js、mistakes 的 retry、以及 mcp/server.js
 * 都复用本模块，避免 HTTP 与 MCP 两套逻辑分叉。
 *
 * 设计约束：
 *   - 仅依赖 db/queries、db/learningQueries、db/pool、utils/scoring、utils/growth、constants，
 *     不依赖 Express 的 req/res，因此可被 MCP（stdio 进程）直接调用。
 *   - 判分统一走 utils/scoring.gradeAnswer（与 Web 全系统一致），不在此另立判分口径。
 *
 * MySQL 迁移（2026-10）：除 gradeFreeAnswer（纯计算）外全部改为 async ——
 *   调用方（HTTP 路由经控制器、MCP 经 processMessage）必须 await；
 *   原先两处裸 db.prepare 已改经 db/pool 的 one()。
 */

const {
  queryQuestions,
  getQuestionById,
  getMistakeBook,
  addUserRecord,
  upsertMistakeBook,
  scheduleMistakeReview,
} = require('../db/queries');
const { one } = require('../db/pool');
const L = require('../db/learningQueries');
const { gradeAnswer, gradeFreeText } = require('../utils/scoring');
const {
  levelByPoints,
  clampDailyQuizCount,
  POINTS,
} = require('../utils/growth');
const { invalidate } = require('../config/cache');
const logger = require('../config/logger');

// ------------------------------------------------------------
// 内部工具
// ------------------------------------------------------------

/** 剥离题目载荷中的答案字段（未作答前不下发 correct_answer / explanation） */
function stripAnswer(question) {
  const { correct_answer, explanation, scoring_rubric, ...safe } = question;
  return safe;
}

/** 组装对外的画像 + 成长快照（与 learningController.buildProfilePayload 同口径） */
async function buildProfile(userId) {
  const p = await L.getOrCreateProfile(userId);
  const today = L.todayStr();
  return {
    user_id: userId,
    grade: p.grade,
    semester: p.semester,
    current_chapter_id: p.current_chapter_id,
    daily_quiz_count: clampDailyQuizCount(p.daily_quiz_count),
    growth: {
      ...levelByPoints(p.points),
      streak: p.streak || 0,
      last_checkin_date: p.last_checkin_date || null,
      checked_in_today: p.last_checkin_date === today,
    },
  };
}

// ------------------------------------------------------------
// 工具实现
// ------------------------------------------------------------

/**
 * 题目查询（插件一 searchQuestions）
 * 复用 queryQuestions，出口统一剥离答案字段（与 /api/questions 行为一致）。
 */
async function searchQuestions({
  subject_id,
  chapter_id,
  kp_id,
  difficulty,
  type,
  keyword,
  page = 1,
  size = 20,
} = {}) {
  const result = await queryQuestions({ subject_id, chapter_id, kp_id, difficulty, type, keyword, page, size });
  return {
    ...result,
    list: (result.list || []).map(stripAnswer),
  };
}

/**
 * 学习进度概览（插件二 getLearningOverview）
 * 对应 { todayCount, consecutiveDays, weeklyAccuracy, subjectMastery, level, points }。
 */
async function getLearningOverview(userId) {
  const profile = await L.getOrCreateProfile(userId);
  const daily = await L.getDailySetDetail(userId);
  const progress = await L.inferLearningProgress(userId);
  return {
    // 扁平友好字段（补齐插件输出示例）
    todayCount: daily.answered,
    consecutiveDays: profile.streak || 0,
    level: levelByPoints(profile.points).level,
    points: profile.points,
    // 原始结构（供云朵自由组织表述）
    profile: await buildProfile(userId),
    progress, // 含 weeklyAccuracy / subjectMastery 等
    timeline: await L.getLearningTimeline(userId, 7, 30),
    daily: {
      date: daily.date,
      total: daily.total,
      answered: daily.answered,
      correct: daily.correct,
      finished: daily.finished,
    },
  };
}

/**
 * 错题本查询（插件三 getMistakes）
 * dueOnly=true 时仅返回 SM-2 到期需复习的错题（next_review_at <= now）。
 */
async function getMistakes(userId, { kp_id, dueOnly = true, page = 1, size = 20 } = {}) {
  return getMistakeBook(userId, kp_id || undefined, page, size, dueOnly);
}

/**
 * 每日题集（插件四 getDailyQuiz）
 * 返回当日题集；已作答的题回显正确答案与解析，未作答的不泄露。
 * 注：amount 仅作提示，题集题量由用户设置（daily_quiz_count）在生成时确定。
 */
async function getDailyQuiz(userId, amount = 10) {
  const d = await L.getDailySetDetail(userId);
  return {
    date: d.date,
    total: d.total,
    answered: d.answered,
    correct: d.correct,
    finished: d.finished,
    requested_amount: amount,
    items: d.items.map((i) => ({
      question_id: i.question_id,
      seq: i.seq,
      stem: i.stem,
      question_type: i.question_type,
      difficulty: i.difficulty,
      knowledge_point_id: i.knowledge_point_id,
      knowledge_point_name: i.knowledge_point_name,
      chapter_name: i.chapter_name,
      options: i.options,
      answered: !!i.answered_at,
      correct_answer: i.answered_at ? i.correct_answer : undefined,
      explanation: i.answered_at ? i.explanation : undefined,
    })),
  };
}

/**
 * 提交每日题集答案（插件四 submitDailyQuiz）
 * 批量判分 + 落库 + 积分，逻辑与 learningController.answerDaily 同口径。
 * MySQL 迁移后循环串行 await（每题 1 读 + 至多 3 写），保持"逐题独立成功/失败"的语义。
 */
async function submitDailyQuiz(userId, answers = []) {
  const results = [];
  let gained = 0;
  for (const a of answers) {
    const question = await getQuestionById(a.question_id);
    if (!question) {
      results.push({ question_id: a.question_id, error: '题目不存在' });
      continue;
    }
    const grade = gradeAnswer(question, a.answer);
    const isCorrect = grade.isCorrect;
    const r = await L.saveDailyAnswer(userId, a.question_id, a.answer, isCorrect);
    if (r.inSet && r.firstTime) {
      const info = await addUserRecord({
        user_id: userId,
        question_id: a.question_id,
        user_answer: String(a.answer ?? ''),
        is_correct: isCorrect ? 1 : 0,
        used_time: a.used_time || 0,
        client_uuid: a.client_uuid || null,
        score: grade.score,
      });
      if (!info || info.changes > 0) {
        if (grade.needsManualReview) {
          // 待人工批阅的大题不进错题本
        } else if (!isCorrect) {
          await upsertMistakeBook(userId, a.question_id);
        } else {
          await scheduleMistakeReview(userId, a.question_id, 5);
        }
      }
      gained += isCorrect ? POINTS.ANSWER_CORRECT : POINTS.ANSWER_WRONG;
      if (r.justFinished) gained += POINTS.DAILY_SET_DONE;
      // 积分不在循环内结算（修复：原循环内 addPoints(gained) 会随累计值重复加分，
      // 批量提交 N 题时会按 1+2+...+N 翻倍），统一移到循环外一次性结算
    }
    results.push({
      question_id: a.question_id,
      is_correct: isCorrect,
      correct_answer: question.correct_answer,
      explanation: question.explanation || '',
      ratio: grade.ratio,
      score: grade.score,
      max_score: grade.maxScore,
      needs_manual_review: grade.needsManualReview,
      first_time: !!(r.inSet && r.firstTime),
    });
  }
  // 循环外统一结算积分（修复重复加分 bug）
  if (gained > 0) await L.addPoints(userId, gained);
  invalidate(`mistakes:${userId}`);
  invalidate(`stats:${userId}`);
  const daily = await L.getDailySetDetail(userId);
  const graded = results.filter((r) => !r.error);
  return {
    results,
    gained_points: gained,
    set_finished: !!daily.finished,
    score: graded.filter((r) => r.is_correct).length,
    total: graded.length,
    growth: (await buildProfile(userId)).growth,
  };
}

/**
 * 知识点讲解与关联推荐（插件五 getKnowledgePoint，新增接口）
 * 返回讲解（库 description 列，空则由云朵 prompt 生成兜底）+ 关联题目。
 * 知识图谱 prerequisites/nextTopics 当前库未建模，返回空数组。
 */
async function getKnowledgePoint(id, { includeQuestions = true } = {}) {
  const kp = await one(
    `SELECT kp.id, kp.name, kp.description, kp.chapter_id,
            ch.name AS chapter_name,
            s.id AS subject_id, s.name AS subject_name
     FROM knowledge_points kp
     LEFT JOIN chapters ch ON kp.chapter_id = ch.id
     LEFT JOIN subjects s ON ch.subject_id = s.id
     WHERE kp.id = ?`,
    [id]
  );
  if (!kp) return null;

  let relatedQuestions = [];
  if (includeQuestions) {
    const r = await queryQuestions({ kp_id: id, size: 20 });
    relatedQuestions = (r.list || []).map(stripAnswer);
  }

  return {
    id: kp.id,
    name: kp.name,
    description: kp.description || '',
    chapter: { id: kp.chapter_id, name: kp.chapter_name },
    subject: { id: kp.subject_id, name: kp.subject_name },
    prerequisites: [], // 知识图谱未建模，交由云朵 prompt 生成讲解时补充
    nextTopics: [],
    relatedQuestions,
  };
}

/**
 * 错题重做提交（插件三 retryMistake，新增接口）
 * 复用判分与 SM-2 调度：答对 quality=5 推进复习，答错重置。
 */
async function retryMistake(userId, questionId, userAnswer, { used_time = 0, client_uuid = null } = {}) {
  const question = await getQuestionById(questionId);
  if (!question) return { error: '题目不存在' };

  const grade = gradeAnswer(question, userAnswer);
  const isCorrect = grade.isCorrect;

  const info = await addUserRecord({
    user_id: userId,
    question_id: questionId,
    user_answer: String(userAnswer ?? ''),
    is_correct: isCorrect ? 1 : 0,
    used_time,
    client_uuid,
    score: grade.score,
  });
  if (!info || info.changes > 0) {
    if (grade.needsManualReview) {
      // 待人工批阅不污染错题数据
    } else if (!isCorrect) {
      await upsertMistakeBook(userId, questionId);
    } else {
      await scheduleMistakeReview(userId, questionId, 5);
    }
  }

  const mb = await one(
    'SELECT next_review_at, mastered FROM mistake_book WHERE user_id = ? AND question_id = ?',
    [userId, questionId]
  );

  invalidate(`mistakes:${userId}`);
  invalidate(`stats:${userId}`);
  logger.info({ userId, questionId, isCorrect }, '错题重做');

  return {
    question_id: questionId,
    is_correct: isCorrect,
    correct_answer: question.correct_answer,
    explanation: question.explanation || '',
    ratio: grade.ratio,
    score: grade.score,
    max_score: grade.maxScore,
    needs_manual_review: grade.needsManualReview,
    detail: grade.detail,
    next_review_at: mb ? mb.next_review_at : null,
    mastered: mb ? !!mb.mastered : false,
  };
}

/**
 * 变式题 / 自由文本判分（新增接口 gradeFreeAnswer）
 * 云朵现编的变式题无 DB id，凭标准答案做关键词命中率判分，不落库。
 * 纯计算函数，保持同步（调用方可直接返回值或 await，均兼容）。
 */
function gradeFreeAnswer({ question_text = '', user_answer = '', correct_answer = '', threshold } = {}) {
  const g = gradeFreeText(user_answer, correct_answer, threshold);
  return {
    question_text,
    user_answer,
    correct_answer,
    is_correct: g.isCorrect,
    ratio: g.ratio,
    matched: g.matched,
    missed: g.missed,
    note: g.note,
  };
}

module.exports = {
  searchQuestions,
  getLearningOverview,
  getMistakes,
  getDailyQuiz,
  submitDailyQuiz,
  getKnowledgePoint,
  retryMistake,
  gradeFreeAnswer,
};
