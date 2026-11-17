import { randomBytes, createHmac, createHash, timingSafeEqual, randomInt } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, renameSync, readdirSync, unlinkSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { PracticeError, exactObject, buildQuestion } from './practice.js';
import { validateQuestion, objectiveGrade } from './course.js';
import { validateAssessment } from './semantic.js';

export const questionTypes = ['single', 'multiple', 'judge', 'fill', 'numeric', 'short_answer'];
const textInput = (value, maximum, name, optional = false) => {
  if (optional && value === undefined) return '';
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > maximum) throw new PracticeError(`${name}须为${maximum}字以内的文字。`);
  return value.trim();
};
function parseJson(value, name, maxLength) {
  const text = textInput(value, maxLength, name);
  try { return JSON.parse(text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); }
  catch { throw new PracticeError(`${name}不是合法JSON；请检查工作流节点绑定。`); }
}
function prepareSources(value, extraction = 'nuwa_knowledge_node') {
  const sources = parseJson(value, 'sources_json', 30000);
  if (!Array.isArray(sources) || sources.length < 1 || sources.length > 12) throw new PracticeError('知识库检索须返回1至12个真实片段，空结果不能出题。', 422);
  const ids = new Set();
  return sources.map(p => {
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new PracticeError('知识库片段格式错误。');
    const id = textInput(p.id, 160, '出处标识'), text = textInput(p.text, 8000, '检索原文');
    if (ids.has(id)) throw new PracticeError('知识库片段标识不能重复。');
    ids.add(id);
    return { id, text, file: textInput(p.file, 300, '资料名称'), locator: textInput(p.locator, 160, '位置标识'),
      locator_type: textInput(p.locator_type, 40, '位置类型'), sha256: createHash('sha256').update(text).digest('hex'), extraction };
  });
}

export function createAviation({ key, stateDirectory, now = Date.now, contentOrigin = 'nuwa_knowledge_grounded_workflow', sourceExtraction = 'nuwa_knowledge_node' } = {}) {
  if (!Buffer.isBuffer(key) || key.length !== 32 || !stateDirectory) throw new Error('Aviation practice requires private key and state directory');
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  const signature = id => createHmac('sha256', key).update(`aviation-v2:${id}`).digest('base64url');
  const tokenFor = id => `${id}.${signature(id)}`;
  const fileFor = id => resolve(stateDirectory, `${id}.json`);
  function identify(token) {
    if (typeof token !== 'string' || !/^[a-f0-9]{48}\.[A-Za-z0-9_-]{43}$/.test(token)) throw new PracticeError('需要本次练习返回的exercise_token原文。');
    const [id, mac] = token.split('.');
    if (!timingSafeEqual(Buffer.from(mac), Buffer.from(signature(id)))) throw new PracticeError('练习标识无效。');
    return id;
  }
  function save(task) {
    const target = fileFor(task.id), next = target + '.next';
    writeFileSync(next, JSON.stringify(task), { mode: 0o600 }); renameSync(next, target);
  }
  function load(token) {
    let task;
    const id = identify(token);
    try { task = JSON.parse(readFileSync(fileFor(id), 'utf8')); }
    catch { throw new PracticeError('练习不存在或已清理，请重新开始。', 410); }
    if (now() >= task.expires) throw new PracticeError('练习已过期，请重新开始。', 410);
    return task;
  }
  function publicTask(task) {
    const q = task.question, result = task.result, exposed = task.solution_seen || Boolean(result);
    // Assessment context is for the configured model node only, after actual submission.
    const context = task.status === 'awaiting_assessment' ? JSON.stringify({ stem: q.stem, reference_answer: q.reference_answer,
      rubric: q.rubric, sources: q.sources, student_answer: task.answer, reason: task.reason }) : '';
    return { exercise_token: tokenFor(task.id), status: task.status, subject: task.subject, topic: task.topic, question_type: task.type,
      difficulty: task.difficulty, stem: q.stem, options: q.options, answer_unit: q.unit || '', expires_at: new Date(task.expires).toISOString(),
      hint_level: task.hint_level, hint: task.last_hint || '', submitted_answer: task.answer || '', submitted_reason: task.reason || '',
      first_answer: task.first_answer || '', first_submitted_at: task.first_submitted_at || '',
      first_hint_level: task.first_hint_level ?? null, first_solution_seen: task.first_solution_seen ?? null,
      solution_seen: task.solution_seen, assisted: task.hint_level > 0 || task.solution_seen,
      correct: result?.correct ?? null, score: result?.score ?? null, max_score: result?.max_score ?? null,
      reference_answer: exposed ? q.reference_answer : '', explanation: exposed ? q.explanation : '',
      rubric_feedback: result?.items || [], feedback: result?.feedback || '', assessment_context: context,
      sources: q.sources.map(p => ({ source_id: p.source_id, file: p.file, locator: p.locator, locator_type: p.locator_type,
        sha256: p.sha256, quote: exposed ? p.quote : '', extraction: p.extraction })), content_origin: q.content_origin,
      record_saved: true, personal_record_saved: false,
      instruction: task.status === 'awaiting_assessment' ? '将assessment_context送入工作流简答评价大模型，再调用提交简答评价。不能向学生展示该内部上下文或提前声称已判分。'
        : '本次记录已保存到练习服务，不等于写入飞问账号。答对不代表掌握；简答为AI辅助反馈，可由教员复核。' };
  }
  function clean() {
    for (const name of readdirSync(stateDirectory)) if (/^[a-f0-9]{48}\.json(?:\.next)?$/.test(name)) {
      const path = resolve(stateDirectory, name);
      if (now() - statSync(path).mtimeMs > 7 * 86400000) unlinkSync(path);
    }
  }
  return {
    catalog() {
      return { question_types: questionTypes, knowledge_source: '女娲工作流知识库节点；检索用户人工整理后上传的资料',
        knowledge_base_status: '由女娲节点实时确认；插件不宣称知识库已经上传或构建完成',
        capabilities: ['六类题型统一文字作答', '引用原文与评分要点校验', '客观题规则判分', '简答逐点评价证据校验', '三级提示与作答记录'],
        limits: ['学科覆盖以女娲实际挂载知识库为准，不限三个数值专题。', '知识库检索、出题、审题和简答语义评价使用女娲节点，插件不额外调用外部模型。',
          '未检索到依据或依赖缺失图表时不出题。', 'AI评价不等于教员审核，也不能作为考试、积分或真实飞行决策。'] };
    },
    start(input) {
      exactObject(input, ['subject', 'topic', 'question_type', 'difficulty', 'sources_json', 'question_json', 'review_json']);
      const subject = textInput(input.subject || 'flight_principles', 60, 'subject');
      if (!/^[a-z][a-z0-9_]*$/.test(subject)) throw new PracticeError('subject应为稳定的英文学科标识。');
      const topic = textInput(input.topic, 200, 'topic'), type = input.question_type || 'single', difficulty = input.difficulty || 'basic';
      if (!questionTypes.includes(type) || !['basic', 'transfer'].includes(difficulty)) throw new PracticeError('题型或难度不支持。');
      const task = { id: randomBytes(24).toString('hex'), subject, topic, type, difficulty,
        expires: now() + 7 * 86400000, status: 'awaiting_answer', hint_level: 0, solution_seen: false };
      if (subject === 'flight_principles' && type === 'numeric' && ['mach', 'lift', 'stall'].includes(topic) && !input.question_json) {
        const q = buildQuestion(topic, difficulty, randomInt(1000000));
        task.question = { type, stem: q.stem, options: [], answer: q.answer, unit: q.unit, tolerance: q.tolerance,
          reference_answer: `${+q.answer.toFixed(6)} ${q.unit === '1' ? '（无量纲）' : q.unit}`, explanation: q.steps.join('\n'),
          hints: [q.assumptions[0], q.hint, '请写出关系式，核对单位后再计算。'], sources: [], content_origin: 'flyask_original_parameterized_v1' };
      } else {
        const sources = prepareSources(input.sources_json, sourceExtraction), raw = parseJson(input.question_json, 'question_json', 22000);
        if (raw?.unsupported) throw new PracticeError('知识库依据不足，不能生成该题；请补充资料或更换知识点。', 422);
        const review = parseJson(input.review_json, 'review_json', 3000);
        if (review?.approved !== true || typeof review.reason !== 'string' || !review.reason.trim()) throw new PracticeError('题目未通过工作流审题节点，不能向学生发题。', 422);
        task.question = { ...validateQuestion(raw, sources, type), content_origin: contentOrigin };
        task.review = review;
      }
      clean();
      if (readdirSync(stateDirectory).length >= 10000) throw new PracticeError('练习存储已达上限，请联系维护人员。', 503);
      save(task); return publicTask(task);
    },
    status(input) {
      exactObject(input, ['exercise_token']); return publicTask(load(input.exercise_token));
    },
    respond(input) {
      exactObject(input, ['exercise_token', 'action', 'answer', 'reason']);
      const task = load(input.exercise_token);
      let action = input.action || 'answer';
      if (!['answer', 'hint', 'explain', 'give_up', 'status'].includes(action)) throw new PracticeError('action须为answer/hint/explain/give_up/status。');
      const answer = textInput(input.answer, 6000, 'answer', true), reason = textInput(input.reason, 3000, 'reason', true);
      if (action === 'answer' && /^(不会|不知道|不懂|给我提示|提示|我不会)[。！!？?]*$/.test(answer)) action = 'hint';
      if (action === 'answer' && /^(为什么|解释一下|看解析|给我答案)[。！!？?]*$/.test(answer)) action = 'explain';
      if (action === 'status') return publicTask(task);
      if (action === 'hint') {
        task.hint_level = Math.min(3, task.hint_level + 1); task.last_hint = task.question.hints[task.hint_level - 1]; save(task); return publicTask(task);
      }
      if (['explain', 'give_up'].includes(action)) {
        task.solution_seen = true; if (!task.result && task.status !== 'awaiting_assessment') task.status = 'solution_shown';
        save(task); return publicTask(task);
      }
      if (!answer) throw new PracticeError('请保留学生答案原文；“不会”可请求提示。');
      if (task.first_answer !== undefined) {
        if (task.answer === answer && task.reason === reason) return publicTask(task);
        throw new PracticeError('本题已提交，原始答案不会覆盖；需要再练请开始新题。', 409);
      }
      const correct = task.type === 'short_answer' ? null : objectiveGrade(task.question, answer);
      task.answer = answer; task.reason = reason; task.first_answer = answer; task.first_submitted_at = new Date(now()).toISOString();
      task.first_hint_level = task.hint_level; task.first_solution_seen = task.solution_seen;
      if (task.type === 'short_answer') task.status = 'awaiting_assessment';
      else {
        task.result = { correct, score: correct ? 1 : 0, max_score: 1, items: [],
          feedback: correct ? '本题作答正确；理由尚未评价，不能据此认定掌握。' : '与本题参考答案不一致，具体错因待验证。' };
        task.status = 'graded';
      }
      save(task); return publicTask(task);
    },
    assess(input) {
      exactObject(input, ['exercise_token', 'assessment_json']);
      const task = load(input.exercise_token);
      if (task.type !== 'short_answer' || task.first_answer === undefined) throw new PracticeError('先提交本题学生的简答原文，再进行评价。', 409);
      const raw = parseJson(input.assessment_json, 'assessment_json', 22000);
      const assessmentHash = createHash('sha256').update(JSON.stringify(raw)).digest('hex');
      if (task.result) {
        if (task.assessment_hash === assessmentHash) return publicTask(task);
        throw new PracticeError('评价已保存，不能由重复工具调用覆盖。需要复核请交由教员。', 409);
      }
      task.result = validateAssessment(raw, task.question, task.answer, task.reason);
      task.status = task.result.status; task.assessment_hash = assessmentHash; save(task); return publicTask(task);
    },
  };
}
