const { randomUUID } = require('node:crypto');

const TOPICS = Object.freeze({ mach: '马赫数与真空速', lift: '升力关系与条件控制', stall: '正载荷因数与失速速度' });
const DAY = 24 * 60 * 60 * 1000;
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) {
    throw fail(400, '请只提交自测接口声明的参数');
  }
}
function timestamp(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== 'string') return NaN;
  return Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,3})?$/.test(value) ? value.replace(' ', 'T') + 'Z' : value);
}
function json(value) { return typeof value === 'string' ? JSON.parse(value) : value; }
function publicCheck(row) {
  return {
    id: row.id, topic: row.topic, topic_name: TOPICS[row.topic], purpose: row.purpose,
    difficulty: row.difficulty, parent_id: row.parent_id, stem: row.stem, answer_unit: row.answer_unit,
    assumptions: json(row.assumptions_json), expires_at: new Date(timestamp(row.expires_at)).toISOString(),
    hint_used: Boolean(row.hint_used), hint: row.hint_used ? row.hint_text : undefined,
    result: row.result_json ? json(row.result_json) : null,
    review_due_at: row.review_due_at ? new Date(timestamp(row.review_due_at)).toISOString() : null,
  };
}
function evidence(row, correct, confidence) {
  if (!correct) return ['needs_support', '本次尚未答对'];
  if (row.hint_used) return ['supported_correct', '使用站内提示后答对'];
  if (confidence === 'unsure') return ['uncertain_correct', '答对，但自述仍不确定'];
  if (row.purpose === 'review') return ['review_correct', '间隔复查答对，未用站内提示'];
  if (row.purpose === 'transfer') return ['transfer_correct', '同知识点变式答对，未用站内提示'];
  return ['no_hint_correct', '未用站内提示答对'];
}

// Inject storage and the deterministic practice tool so tests never import the production DB.
function createSelfCheckService({ repo, practice, now = Date.now }) {
  function student(userId) {
    if (!Number.isSafeInteger(userId) || userId <= 0) throw fail(401, '请先登录');
  }
  async function owned(userId, id) {
    student(userId);
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw fail(400, '自测标识无效');
    const row = await repo.get(userId, id);
    if (!row) throw fail(404, '未找到当前账号的这道自测');
    return row;
  }
  function unexpired(row) {
    const expiry = timestamp(row.expires_at);
    if (!Number.isFinite(expiry)) throw fail(502, '自测有效期数据异常，请重新出题');
    if (expiry <= now()) throw fail(410, '这道自测已过期，请重新出题');
  }
  return {
    async list(userId) {
      student(userId);
      const { recent, counts } = await repo.list(userId);
      // Each topic's latest graded attempt supplies the next review, avoiding duplicate due queues.
      const latest = await repo.latestGraded(userId);
      return { topics: Object.entries(TOPICS).map(([id, name]) => ({ id, name })),
        recent: recent.map(publicCheck), counts,
        due: latest.filter(r => timestamp(r.review_due_at) <= now()).map(publicCheck),
        basis: '每道自测只保留首次提交；只记录学习证据，不给出掌握率。复查间隔暂定24小时。' };
    },
    async start(userId, input) {
      student(userId);
      exact(input, ['topic', 'purpose', 'parent_id']);
      const purpose = input.purpose ?? 'initial';
      if (!Object.hasOwn(TOPICS, input.topic) || !['initial', 'transfer', 'review'].includes(purpose)) throw fail(400, '请选择支持的知识点与自测类型');
      if ((purpose === 'initial') !== (input.parent_id == null)) throw fail(400, '变式和复查必须关联已作答的自测');
      let parent;
      if (input.parent_id) {
        parent = await owned(userId, input.parent_id);
        if (!parent.result_json || parent.topic !== input.topic) throw fail(409, '请先完成同知识点的原自测');
        const due = timestamp(json(parent.result_json).review_due_at);
        if (purpose === 'review' && (!Number.isFinite(due) || due > now())) throw fail(409, '复查需在原作答至少24小时后开始');
      }
      const difficulty = purpose === 'initial' ? 'basic' : 'transfer';
      let question;
      for (let i = 0; i < 6; i++) {
        question = await practice.question({ topic: input.topic, difficulty });
        if (!question || typeof question !== 'object' || Array.isArray(question)) throw fail(502, '自测工具返回的题目无效');
        if (!parent || question.stem !== parent.stem) break;
      }
      if (parent && question.stem === parent.stem) throw fail(503, '暂时没有生成不同题目，请稍后再试');
      if (question.topic !== input.topic || question.difficulty !== difficulty || question.content_origin !== 'flyask_original_parameterized_v1'
        || typeof question.stem !== 'string' || !question.stem || question.stem.length > 4000
        || typeof question.question_token !== 'string' || !question.question_token || question.question_token.length > 2048
        || typeof question.question_id !== 'string' || !/^[a-f0-9-]{36}$/i.test(question.question_id)
        || typeof question.hint !== 'string' || question.hint.length > 2000
        || typeof question.answer_unit !== 'string' || !question.answer_unit || question.answer_unit.length > 32
        || !Array.isArray(question.assumptions) || question.assumptions.length > 20
        || question.assumptions.some(s => typeof s !== 'string' || s.length > 2000)
        || !Number.isFinite(timestamp(question.expires_at)) || timestamp(question.expires_at) <= now()) throw fail(502, '自测工具返回的题目无效');
      const row = { id: randomUUID(), user_id: userId, topic: input.topic, purpose, difficulty,
        parent_id: parent?.id ?? null, stem: question.stem, question_token: question.question_token,
        tool_question_id: question.question_id, hint_text: question.hint, answer_unit: question.answer_unit,
        assumptions_json: question.assumptions, expires_at: question.expires_at, hint_used: false,
        result_json: null, review_due_at: null, created_at: new Date(now()).toISOString() };
      return publicCheck(await repo.create(row, now()));
    },
    async hint(userId, id) {
      await owned(userId, id);
      return repo.lock(userId, id, async row => {
        if (row.result_json) throw fail(409, '已提交的自测请查看解析');
        unexpired(row);
        await repo.saveHint(row);
        return { hint: row.hint_text, hint_used: true };
      });
    },
    async submit(userId, id, input) {
      exact(input, ['answer', 'reasoning', 'confidence']);
      if (typeof input.answer !== 'number' || !Number.isFinite(input.answer) || input.answer < 0 || input.answer > 1e9) throw fail(400, '答案需为0至10亿之间的数字');
      if (typeof input.reasoning !== 'string' || !input.reasoning.trim() || input.reasoning.length > 1000) throw fail(400, '请简述列式或判断依据，最多1000字');
      if (!['sure', 'unsure'].includes(input.confidence)) throw fail(400, '请先选择对本次作答是否有把握');
      const row = await owned(userId, id);
      // Freeze the first attempt. Exact retries are idempotent; changes after seeing feedback are not new evidence.
      function existing(value) {
        const result = json(value.result_json);
        if (result.submitted_answer !== input.answer || result.reasoning !== input.reasoning.trim() || result.confidence !== input.confidence) throw fail(409, '这道自测已记录首次作答，请使用新题继续练习');
        return result;
      }
      if (row.result_json) return existing(row);
      unexpired(row);
      const grade = await practice.grade({ question_token: row.question_token, answer: input.answer });
      if (!grade || typeof grade !== 'object' || Array.isArray(grade)
        || grade.question_id !== row.tool_question_id || grade.topic !== row.topic || grade.difficulty !== row.difficulty
        || grade.submitted_answer !== input.answer || typeof grade.correct !== 'boolean' || !Number.isFinite(grade.expected_answer)
        || grade.expected_answer < 0 || grade.answer_unit !== row.answer_unit
        || !Number.isFinite(grade.absolute_tolerance) || grade.absolute_tolerance < 0
        || !Array.isArray(grade.explanation_steps) || !grade.explanation_steps.length || grade.explanation_steps.length > 20
        || grade.explanation_steps.some(s => typeof s !== 'string' || s.length > 2000)
        || grade.correct !== (Math.abs(input.answer - grade.expected_answer) <= grade.absolute_tolerance + Number.EPSILON * Math.max(1, grade.expected_answer) * 8)) throw fail(502, '自测工具返回的判分无效');
      return repo.lock(userId, id, async locked => {
        if (locked.result_json) return existing(locked);
        unexpired(locked);
        const [code, label] = evidence(locked, grade.correct, input.confidence);
        const gradedAt = now();
        const result = { correct: grade.correct, submitted_answer: input.answer, expected_answer: grade.expected_answer,
          answer_unit: locked.answer_unit, absolute_tolerance: grade.absolute_tolerance,
          reasoning: input.reasoning.trim(), confidence: input.confidence, hint_used: Boolean(locked.hint_used),
          evidence_code: code, evidence_label: label, explanation_steps: grade.explanation_steps,
          error_hypothesis: typeof grade.error_hypothesis === 'string' ? grade.error_hypothesis : null,
          graded_at: new Date(gradedAt).toISOString(), review_due_at: new Date(gradedAt + DAY).toISOString(),
          record_saved: true, record_scope: 'self_check_first_attempt',
          limitations: ['数字由专用规则判分，文字依据只留存，暂未自动评估。', '无法排除站外帮助；单次答对不等于掌握，不据此认定猜对。', '仅覆盖三个知识点的教学模型；不用于真实飞行决策，不计入正式题库成绩。'] };
        await repo.saveResult(locked, result);
        return result;
      });
    },
  };
}
module.exports = { createSelfCheckService, publicCheck, timestamp, fail, TOPICS };
