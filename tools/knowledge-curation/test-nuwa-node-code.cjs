const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const folder = path.join(root, '比赛资料/智能体大赛/女娲开发/节点代码');
const load = name => { const context = vm.createContext({}); vm.runInContext(fs.readFileSync(path.join(folder, name), 'utf8'), context); return context; };
test('knowledge conversion preserves exact evidence and never invents page numbers', () => {
  const code = load('整理检索结果.js');
  const hit = { rawText: '真空速是飞机相对空气的速度。', fileName: '速度概念.md', page: 7 };
  const result = code.handler({ hits: [hit, { rawText: '地速是相对地面的速度。' }] });
  const sources = JSON.parse(result.sources_json);
  assert.equal(sources[0].text, hit.rawText); assert.equal(sources[0].locator, '7');
  assert.equal(sources[1].locator_type, 'platform_hit'); assert.equal(sources[1].file, '女娲知识库检索片段');
  assert.equal(code.main({ params: { hits: [] } }).has_sources, false);
});
test('wrong or oversized knowledge output fails closed', () => {
  const code = load('整理检索结果.js');
  assert.throws(() => code.handler({ hits: { rawText: 'x' } }), /不是数组/);
  assert.throws(() => code.handler({ hits: [{ output: 'model summary' }] }), /缺少rawText/);
  assert.throws(() => code.handler({ hits: [{ rawText: 'x'.repeat(8001) }] }), /8000/);
});
test('unsupported generation stops; malformed JSON and string booleans cannot pass review', () => {
  const question = load('检查出题结果.js'), review = load('检查审题结果.js');
  assert.equal(question.handler({ question_text: '{"unsupported":true,"reason":"资料不足"}' }).has_question, false);
  assert.throws(() => question.handler({ question_text: '{invalid' }), /合法JSON/);
  assert.equal(review.handler({ review_text: '{"approved":false,"reason":"缺少条件"}' }).approved, false);
  assert.throws(() => review.handler({ review_text: '{"approved":"true","reason":"x"}' }), /布尔值/);
  assert.equal(review.main({ params: { review_text: '{"approved":true,"reason":"条件与原文一致"}' } }).approved, true);
});
test('student result removes private assessment but preserves requested hints and nullable scores', () => {
  const code = load('整理学生可见结果.js');
  const task = { status: 'awaiting_answer', hint: '先确认速度类别。', exercise_token: 'isolated-token', assessment_context: 'private rubric', reference_answer: 'hidden', explanation: 'hidden' };
  const first = code.handler({ task, initial: true }).result;
  assert.equal(first.hint, ''); assert.equal(first.reference_answer, ''); assert.equal(first.assessment_context, undefined);
  assert.equal(first.exercise_token, 'isolated-token'); assert.equal(task.hint, '先确认速度类别。');
  const hinted = code.handler({ task, initial: false }).result;
  assert.equal(hinted.hint, '先确认速度类别。'); assert.equal(hinted.assessment_context, undefined);
  const uncertain = code.handler({ task: { status: 'needs_review', score: null, correct: null }, initial: false }).result;
  assert.equal(uncertain.score, null); assert.equal(uncertain.correct, null);
});
test('failure branches cannot masquerade as saved practice', () => {
  const result = load('返回未出题结果.js').main({ feedback: '未命中' }).result;
  assert.equal(result.status, 'not_created'); assert.equal(result.record_saved, false); assert.equal(result.exercise_token, undefined);
});
test('manual links and five operation contracts are present and UTF-8 is intact', () => {
  const file = path.join(root, '比赛资料/智能体大赛/女娲开发/女娲平台补齐配置手册.md');
  const text = fs.readFileSync(file, 'utf8'); assert.equal(text.includes('\uFFFD'), false);
  for (const match of text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    if (/^https?:/.test(match[1])) continue;
    assert.ok(fs.existsSync(path.resolve(path.dirname(file), match[1])), match[1]);
  }
  for (const suffix of ['catalog', 'start', 'respond', 'assess', 'status']) assert.ok(text.includes('/aviation/' + suffix));
  assert.ok(text.includes('initial（Boolean）填固定值false'));
});
