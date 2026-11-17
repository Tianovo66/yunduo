/**
 * 学习域控制器：首页 AI 对话总览、每日题、成长体系与设置。
 *
 * 注意：
 *  - 判分统一走 utils/scoring.gradeAnswer，与 /questions/:id/answer、/exam/submit 口径一致
 *  - 每日题不调用任何 AI 出题模型，全部来自既有题库采样
 *  - MySQL 迁移（2026-10）后全部处理器为 async；错误由 wrapHandlers 兜底进全局错误处理
 */

const { ok, fail } = require('../config/response');
const { invalidate } = require('../config/cache');
const { wrapHandlers } = require('../utils/asyncHandler');
const { addDaysStr } = require('../utils/dateTime');
const logger = require('../config/logger');
const { getQuestionById, addUserRecord, upsertMistakeBook, scheduleMistakeReview } = require('../db/queries');
const { gradeAnswer } = require('../utils/scoring');
const {
  levelByPoints,
  clampDailyQuizCount,
  POINTS,
  DAILY_QUIZ_OPTIONS,
  DAILY_QUIZ_MIN,
  DAILY_QUIZ_MAX,
} = require('../utils/growth');
const L = require('../db/learningQueries');

/** 组装对外的画像 + 成长快照 */
async function buildProfilePayload(userId) {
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

/** GET /api/learning/profile —— 画像 + 成长 + 题量档位 */
async function profile(req, res) {
  return ok(res, {
    ...(await buildProfilePayload(req.user.id)),
    options: {
      daily_quiz_options: DAILY_QUIZ_OPTIONS,
      daily_quiz_min: DAILY_QUIZ_MIN,
      daily_quiz_max: DAILY_QUIZ_MAX,
    },
  });
}

/**
 * GET /api/learning/overview —— 首页一次拉齐：
 * 画像成长 + 学习进度推测 + 近期学习对话记录 + 今日题概览
 * 说明：按顺序 await（而非 Promise.all）—— getDailySetDetail 可能触发今日题集生成（写），
 *       与 inferLearningProgress 的「今日题集读取」存在先后依赖，串行更稳。
 */
async function overview(req, res) {
  const userId = req.user.id;
  const daily = await L.getDailySetDetail(userId);
  return ok(res, {
    profile: await buildProfilePayload(userId),
    progress: await L.inferLearningProgress(userId),
    timeline: await L.getLearningTimeline(userId, 7, 30),
    daily: {
      date: daily.date,
      total: daily.total,
      answered: daily.answered,
      correct: daily.correct,
      finished: daily.finished,
    },
  });
}

/** PATCH /api/learning/settings —— 目前仅每日题量可调 */
async function updateSettings(req, res) {
  const userId = req.user.id;
  const { daily_quiz_count } = req.body;
  if (daily_quiz_count === undefined) return fail(res, 400, '没有需要更新的设置项');

  const r = await L.updateDailyQuizCount(userId, daily_quiz_count);
  logger.info({ userId, dailyQuizCount: r.dailyQuizCount }, '更新每日题量');
  return ok(res, {
    ...(await buildProfilePayload(userId)),
    applied_today: r.appliedToday,
    message: r.appliedToday
      ? `已设为每天 ${r.dailyQuizCount} 题，今日题目已同步更新。`
      : `已设为每天 ${r.dailyQuizCount} 题。今天你已经开始答题，新题量将从明天生效。`,
  });
}

/** POST /api/learning/checkin —— 每日打卡（date 为服务端认定的北京时间"今日"，供日历经直接点亮） */
async function doCheckin(req, res) {
  const userId = req.user.id;
  const r = await L.checkin(userId);
  invalidate(`stats:${userId}`);
  return ok(res, {
    already_checked_in: r.alreadyCheckedIn,
    streak: r.streak,
    gained: r.gained,
    date: L.todayStr(),
    growth: (await buildProfilePayload(userId)).growth,
    message: r.alreadyCheckedIn
      ? '今天已经打过卡啦'
      : `打卡成功，+${r.gained} 积分，连续 ${r.streak} 天`,
  });
}

/**
 * GET /api/learning/checkins?from=YYYY-MM-DD&to=YYYY-MM-DD —— 打卡日历数据（区间制）。
 * 日历是 6×7 网格、会跨上月尾/下月头，故用区间而非单月；上限 62 天防滥用。
 * 缺省：以"今天"为基准的当前月整月。
 */
async function checkins(req, res) {
  const userId = req.user.id;
  const today = L.todayStr();
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  let from = String(req.query.from || '');
  let to = String(req.query.to || '');
  if (!dateRe.test(from) || !dateRe.test(to)) {
    const [y, m] = today.split('-').map(Number);
    from = `${y}-${String(m).padStart(2, '0')}-01`;
    to = addDaysStr(`${y + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, '0')}-01`, -1); // 本月最后一天
  }
  // 跨度上限 62 天（6×7 网格 + 余量），防扫描式拉全量
  if (addDaysStr(from, 62) < to) return fail(res, 400, '查询区间不能超过 62 天');
  if (to < from) return fail(res, 400, '日期区间无效');
  return ok(res, await L.getCheckins(userId, from, to));
}

/** GET /api/learning/daily —— 今日题集（幂等生成，不下发答案） */
async function dailySet(req, res) {
  const userId = req.user.id;
  const d = await L.getDailySetDetail(userId);
  return ok(res, {
    date: d.date,
    total: d.total,
    answered: d.answered,
    correct: d.correct,
    finished: d.finished,
    generated_by: d.set.generated_by,
    questions: d.items.map((i) => ({
      question_id: i.question_id,
      seq: i.seq,
      stem: i.stem,
      question_type: i.question_type,
      difficulty: i.difficulty,
      blank_count: i.blank_count,
      score: i.score,
      knowledge_point_id: i.knowledge_point_id,
      knowledge_point_name: i.knowledge_point_name,
      chapter_name: i.chapter_name,
      options: i.options,
      // 已作答的题回显历史结果，支持断点续答
      answered: !!i.answered_at,
      student_answer: i.student_answer,
      is_correct: i.is_correct === null ? null : i.is_correct === 1,
      // 🔴 已作答的题才回显正确答案与解析（未作答不下发，C 端不泄露答案）。
      //    这样从「问云朵 / 切 Tab」返回后，已答过的题仍能显示原有正确答案与解析。
      correct_answer: i.answered_at ? i.correct_answer : undefined,
      explanation: i.answered_at ? i.explanation : undefined,
    })),
  });
}

/** POST /api/learning/daily/answer —— 每日题单题提交（后端判分权威） */
async function answerDaily(req, res) {
  const userId = req.user.id;
  const { question_id, user_answer, used_time, client_uuid } = req.body;

  const question = await getQuestionById(question_id);
  if (!question) return fail(res, 404, '题目不存在', 404);

  const grade = gradeAnswer(question, user_answer);
  const isCorrect = grade.isCorrect;

  // 🔴 幽灵作答防护（2026-08-08）：先落每日题集，只有「当日首次作答」才写库。
  //    重复提交 / 「再练一遍」重答（firstTime=false）一律不产生任何写入：
  //    不改 official 答案、不新增 user_records、不污染错题本、不刷积分。
  //    并发防护：saveDailyAnswer 内部的条件 UPDATE（AND answered_at IS NULL）保证并发下只有一个 firstTime=true。
  const r = await L.saveDailyAnswer(userId, question_id, user_answer, isCorrect);
  let gained = 0;
  if (r.inSet && r.firstTime) {
    const info = await addUserRecord({
      user_id: userId,
      question_id,
      user_answer: String(user_answer ?? ''),
      is_correct: isCorrect ? 1 : 0,
      used_time: used_time || 0,
      client_uuid: client_uuid || null,
      score: grade.score,
    });
    // client_uuid 幂等兜底：同流水号重发（弱网重试）不重复维护错题本
    if (!info || info.changes > 0) {
      if (grade.needsManualReview) {
        // 待人工批阅的大题不进错题本
      } else if (!isCorrect) {
        await upsertMistakeBook(userId, question_id);
      } else {
        await scheduleMistakeReview(userId, question_id, 5);
      }
    }
    // 结算积分（仅首次作答计分，重复提交不刷分）
    gained += isCorrect ? POINTS.ANSWER_CORRECT : POINTS.ANSWER_WRONG;
    if (r.justFinished) gained += POINTS.DAILY_SET_DONE;
    await L.addPoints(userId, gained);
  }

  invalidate(`mistakes:${userId}`);
  invalidate(`stats:${userId}`);

  return ok(res, {
    question_id,
    is_correct: isCorrect,
    ratio: grade.ratio,
    score: grade.score,
    max_score: grade.maxScore,
    needs_manual_review: grade.needsManualReview,
    detail: grade.detail,
    correct_answer: question.correct_answer,
    explanation: question.explanation || '',
    gained_points: gained,
    set_finished: !!r.setFinished,
    // 🔴 是否当日首次作答：false = 重复/练习提交，前端据此不推进官方进度计数
    first_time: !!(r.inSet && r.firstTime),
    growth: (await buildProfilePayload(userId)).growth,
  });
}

/** GET /api/learning/timeline —— 学习对话记录 */
async function timeline(req, res) {
  const days = Math.min(30, Math.max(1, parseInt(req.query.days, 10) || 7));
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 30));
  return ok(res, await L.getLearningTimeline(req.user.id, days, limit));
}

/** GET /api/learning/progress —— 学习进度推测 */
async function progress(req, res) {
  return ok(res, await L.inferLearningProgress(req.user.id));
}

module.exports = wrapHandlers({
  profile,
  overview,
  updateSettings,
  doCheckin,
  checkins,
  dailySet,
  answerDaily,
  timeline,
  progress,
});
