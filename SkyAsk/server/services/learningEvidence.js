const DAY = 86400000;
const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
function stamp(value) {
  if (value instanceof Date) return value.getTime();
  return Date.parse(typeof value === 'string' && /^\d{4}-\d\d-\d\d /.test(value) ? value.replace(' ', 'T') + 'Z' : value);
}
function exact(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) throw fail(400, '含未声明的参数，不能指定其他学生身份');
}
function integer(value, min, max, name) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw fail(400, `${name}必须为${min}至${max}的整数`);
  return value;
}
function scope(input = {}) {
  exact(input, ['subject_id', 'window_days']);
  return { subject_id: input.subject_id == null ? null : integer(input.subject_id, 1, 2147483647, '学科'),
    window_days: input.window_days == null ? 30 : integer(input.window_days, 1, 365, '统计天数') };
}
function buildEvidence({ topics, legacy, sessions, unmappedChecks = 0, truncated = false }, options, now = Date.now()) {
  const start = now - options.window_days * DAY;
  const map = new Map(topics.map(t => [Number(t.id), { topic_id: Number(t.id), topic_name: t.name,
    subject_id: Number(t.subject_id), subject_name: t.subject_name, chapter_name: t.chapter_name,
    available_questions: Number(t.available_questions), available_types: t.available_types ? String(t.available_types).split(',') : [],type_counts:t.type_counts || {},
    independent_attempts: 0, independent_correct: 0, historical_attempts: 0, historical_correct: 0,
    assisted_attempts: 0, review_attempts: 0, pending_review: 0, changed_questions: 0, due_questions: Number(t.due_questions || 0),
    last_answer_at: null, status: 'needs_evidence', recommendation: '', evidence_ids: [] }]));
  const addTime = (topic, time) => { if (Number.isFinite(time) && (!topic.last_answer_at || time > Date.parse(topic.last_answer_at))) topic.last_answer_at = new Date(time).toISOString(); };
  for (const row of legacy) {
    const topic = map.get(Number(row.topic_id)), time = stamp(row.created_at);
    if (!topic || !Number.isFinite(time) || time < start || time > now) continue;
    addTime(topic, time);
    if (row.question_type === 'essay') { topic.pending_review++; continue; }
    if (row.updated_at && stamp(row.updated_at) > time) { topic.changed_questions++; continue; }
    // Historic rows do not record hints or solution exposure. Never invent independence.
    topic.historical_attempts++; topic.historical_correct += Number(row.is_correct) === 1 ? 1 : 0;
    if (topic.evidence_ids.length < 20) topic.evidence_ids.push(`record:${row.id}`);
  }
  const seenSessions=new Set(),latestGenerated=new Map();
  for (const row of sessions) {
    const topic = map.get(Number(row.topic_id)), state = parse(row.state_json);
    if (!topic || !state.result || !state.answered_at) continue;
    const time = stamp(state.answered_at);
    if (!Number.isFinite(time) || time < start || time > now) continue;
    addTime(topic, time);
    if(row.question_id===null && state.result.status==='graded' && time>(latestGenerated.get(topic.topic_id)?.time ?? 0))latestGenerated.set(topic.topic_id,{time,due:stamp(state.review_due_at)});
    if (state.result.status === 'needs_review' || typeof state.result.correct !== 'boolean') { topic.pending_review++; continue; }
    if (!state.first_for_question) { topic.review_attempts++; continue; }
    if(row.question_version && seenSessions.has(row.question_version)){topic.review_attempts++;continue;}
    if(row.question_version)seenSessions.add(row.question_version);
    if (state.first_hint_level > 0 || state.first_solution_seen) { topic.assisted_attempts++; continue; }
    topic.independent_attempts++; topic.independent_correct += state.result.correct ? 1 : 0;
    if (topic.evidence_ids.length < 20) topic.evidence_ids.push(`exercise:${row.id}`);
  }
  for (const topic of map.values()) {
    if(latestGenerated.get(topic.topic_id)?.due<=now)topic.due_questions++;
    const n = topic.independent_attempts, ratio = n ? topic.independent_correct / n : null;
    topic.accuracy = ratio;
    topic.status = n < 5 ? 'needs_evidence' : ratio < 0.6 ? 'needs_support' : ratio < 0.8 ? 'needs_consolidation' : 'review_candidate';
    topic.recommendation = {
      needs_evidence: topic.historical_attempts ? '有历史作答，但独立证据不足，先用新题检查理解。' : '先做少量诊断题，记录不足不能判断掌握情况。',
      needs_support: '近期有效首次作答存在困难，先核对概念与条件，再做针对性练习。',
      needs_consolidation: '用不同题目核对易混条件，继续积累理解证据。',
      review_candidate: '安排后续复查或新情境练习，当前表现不能直接认定掌握。',
    }[topic.status];
  }
  return { schema_version: 'learning-evidence-v1', data_source: 'flyask_authenticated_database', is_demo: false,
    generated_at: new Date(now).toISOString(), window_start: new Date(start).toISOString(), window_days: options.window_days,
    subject_id: options.subject_id, topics: [...map.values()], truncated, unmapped_self_checks: Number(unmappedChecks),
    policy_version: 'first-answer-v1', counting_basis: '全历史首次作答去重后取窗口；历史辅助未知记录单独统计；待复核不计对错。',
    limitations: ['只记录站内提示，无法排除站外帮助；单次答对不代表掌握。', '旧题缺少版本快照和辅助状态，不作为可靠独立样本。',
      '自测专题与题库知识点尚无明确映射的记录单独保留，不按名称猜测合并。', ...(truncated ? ['记录量超过单次证据读取上限，请缩小统计范围。'] : [])] };
}
module.exports = { buildEvidence, scope, exact, integer, stamp, parse, fail, DAY };
