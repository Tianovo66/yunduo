const { getRandomQuestions, getQuestionsAnswerMap, addUserRecord, upsertMistakeBook, scheduleMistakeReview, getDueMistakes, getWeaknessQuestions } = require('../db/queries');
// 整卷提交的事务：MySQL 迁移前是 better-sqlite3 的同步 db.transaction；
// 现走 db/pool 的 tx()，其内部用 AsyncLocalStorage 保证这里调用的
// addUserRecord/upsertMistakeBook/scheduleMistakeReview（模块级函数）都落在同一事务连接上。
const { tx } = require('../db/pool');
const { invalidate } = require('../config/cache');
const { ok, fail } = require('../config/response');
const { wrapHandlers } = require('../utils/asyncHandler');
const logger = require('../config/logger');

// 判分实现已抽到 utils/scoring.js 作为全系统唯一权威，
// 供 examController（整卷提交）与 questionController（单题提交）共用，避免两处逻辑漂移。
// 原内联实现保留在下方注释中作为对照：
//
// function normalizeAnswer(questionType, answer) {
//   const s = String(answer == null ? '' : answer).trim();
//   if (questionType === 'multiple') return s.toUpperCase().replace(/\s+/g, '').split('').sort().join('');
//   if (questionType === 'fill') return s.toUpperCase().replace(/\s+/g, ' ');
//   return s.toUpperCase();
// }
// function isAnswerCorrect(questionType, userAnswer, correctAnswer) {
//   return normalizeAnswer(questionType, userAnswer) === normalizeAnswer(questionType, correctAnswer);
// }
// ❌ 旧引入：布尔判分，无法表达填空部分分与大题权重分
// const { isAnswerCorrect } = require('../utils/scoring');
const { gradeAnswer } = require('../utils/scoring');

async function generate(req, res) {
  const { subject_id, question_count, difficulty, types } = req.body;
  const count = Math.min(question_count, 200);
  const result = await getRandomQuestions({ subject_id, question_count: count, difficulty, types });
  return ok(res, { subject_id, total_available: result.total, actual_count: result.questions.length, questions: result.questions });
}

/** 弱点专练 — 优先到期需复习的错题（SM-2），其次薄弱知识点 */
async function weakness(req, res) {
  const userId = req.user.id;
  const { question_count = 20 } = req.body;
  const due = await getDueMistakes(userId, Math.min(question_count, 200));
  if (due.total > 0) {
    // 🔴 缺陷修复：getDueMistakes 数据层主键名是 list（questions 为其别名）。
    //    ❌ 原实现：actual_count: due.questions.length, questions: due.questions
    //    当数据层只返回 { list, total } 时 due.questions 为 undefined，取 .length 直接 500。
    //    此处显式对齐数据层主键名 list，并做兜底，双保险防止同类命名漂移再次击穿。
    const dueQuestions = due.list || due.questions || [];
    return ok(res, { type: 'due', actual_count: dueQuestions.length, questions: dueQuestions });
  }
  const result = await getWeaknessQuestions(userId, Math.min(question_count, 200));
  if (result.total === 0) return fail(res, 404, '暂无薄弱知识点，继续加油！', 404);
  return ok(res, { type: 'weakness', actual_count: result.questions.length, questions: result.questions });
}

async function submit(req, res) {
  const { answers } = req.body;
  const userId = req.user.id;
  const questionIds = answers.map(a => a.question_id).filter(Boolean);
  if (questionIds.length === 0) return fail(res, 400, '题目 ID 列表无效', 400);
  const answerMap = await getQuestionsAnswerMap(questionIds);
  let correctCount = 0;
  // 卷面总分/实得分：按题目 score 加权，而非简单的对题数占比
  let gotScore = 0;
  let fullScore = 0;
  let manualReviewCount = 0;
  const details = [];
  await tx(async () => {
    for (const ans of answers) {
      const q = answerMap.get(ans.question_id);
      if (!q) { details.push({ question_id: ans.question_id, result: 'not_found' }); continue; }
      // ❌ 旧实现：const isCorrect = isAnswerCorrect(q.question_type, ans.user_answer, q.correct_answer);
      const grade = gradeAnswer(q, ans.user_answer);
      const isCorrect = grade.isCorrect;
      if (isCorrect) correctCount++;
      if (grade.needsManualReview) manualReviewCount++;
      gotScore += grade.score;
      fullScore += grade.maxScore;
      // client_uuid：离线队列幂等去重（弱网重发同一条不重复计入）
      const info = await addUserRecord({ user_id: userId, question_id: ans.question_id, user_answer: String(ans.user_answer), is_correct: isCorrect ? 1 : 0, used_time: ans.used_time || 0, client_uuid: ans.client_uuid, score: grade.score });
      // INSERT IGNORE 命中唯一约束时 changes = 0（INSERT IGNORE 重复 → affectedRows 0，语义与 SQLite 一致），
      // 说明是离线队列重发的同一条作答。
      // 此时必须跳过所有副作用（错题本 wrong_count 累加、SM-2 调度推进），
      // 否则去重只做到 user_records 层，错题本仍会被重复计数。
      const isFirstWrite = !info || info.changes > 0;
      if (isFirstWrite) {
        // 待人工复核的大题不进错题本，避免机器误判污染错题数据
        if (grade.needsManualReview) {
          // 等待人工批阅，不产生错题本 / SM-2 副作用
        } else if (!isCorrect) {
          await upsertMistakeBook(userId, ans.question_id);
        } else {
          // 答对则推进该错题的 SM-2 间隔复习调度（其内部 tx 会复用本事务，见 db/pool.tx）
          await scheduleMistakeReview(userId, ans.question_id, 5);
        }
      }
      details.push({
        question_id: ans.question_id,
        stem: q.stem,
        question_type: q.question_type,
        user_answer: String(ans.user_answer),
        correct_answer: q.correct_answer,
        is_correct: isCorrect,
        // 判分明细，前端渲染部分分
        ratio: grade.ratio,
        score: grade.score,
        max_score: grade.maxScore,
        needs_manual_review: grade.needsManualReview,
        detail: grade.detail,
        explanation: q.explanation || '',
      });
    }
  });
  invalidate(`mistakes:${userId}`);
  // 答题会改变今日做题数/连续打卡，使 stats 缓存立即失效
  invalidate(`stats:${userId}`);
  logger.info({ userId, correctCount, total: details.length, gotScore, fullScore }, '试卷提交');
  const total = details.length;
  // ❌ 旧实现：score 按对题数占比，混合题型时不合理（大题 5 分与单选 1 分等价）
  // return ok(res, { total, correct_count: correctCount, wrong_count: total - correctCount, score: total > 0 ? Math.round((correctCount / total) * 100) : 0, details });
  return ok(res, {
    total,
    correct_count: correctCount,
    wrong_count: total - correctCount - manualReviewCount,
    manual_review_count: manualReviewCount,
    // score 保持百分制语义（前端已按 0-100 展示），但改为按题目分值加权
    score: fullScore > 0 ? Math.round((gotScore / fullScore) * 100) : 0,
    got_score: Math.round(gotScore * 100) / 100,
    full_score: Math.round(fullScore * 100) / 100,
    details,
  });
}

module.exports = wrapHandlers({ generate, submit, weakness });
