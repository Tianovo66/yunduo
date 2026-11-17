import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createAviation } from '../src/aviation.js';
import { validateQuestion, objectiveGrade } from '../src/course.js';
import { validateAssessment } from '../src/semantic.js';
import { createServer } from '../src/server.js';

// Isolated test sources and models never enter the production corpus or package.
const source = { id: 'test-source', file: 'isolated-test.txt', locator: '1', locator_type: 'paragraph', sha256: 'test', text: '马赫数是真空速与当地声速的比值，计算前必须统一速度单位。' };
const course = { manifest: [], questions: [], search: () => [source] };
function shortQuestion() { return { type: 'short_answer', stem: '请说明马赫数的定义及计算时的单位要求。', options: [], answer: null, reference_answer: source.text, explanation: source.text,
  hints: ['先确定所比较的两个量。', '考虑相对空气的速度。', '检查两项速度的单位。'], citations: [{ source_id: source.id, quote: source.text }],
  rubric: [{ id: 'r1', criterion: '真空速与当地声速之比', points: 2, source_id: source.id }, { id: 'r2', criterion: '统一速度单位', points: 2, source_id: source.id }] }; }
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), 'aviation-test-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = { key: randomBytes(32), stateDirectory: dir };
  return { options, service: createAviation(options) };
}
function register(service) {
  return service.start({ topic: '马赫数', question_type: 'short_answer', sources_json: JSON.stringify([source]),
    question_json: JSON.stringify(shortQuestion()), review_json: JSON.stringify({ approved: true, reason: '隔离测试审题结果' }) });
}

test('six response types handle text and deterministic objective comparison', () => {
  assert.equal(objectiveGrade({ type: 'single', options: [{ label: 'A' }, { label: 'B' }], answer: ['B'] }, '我选B'), true);
  assert.equal(objectiveGrade({ type: 'multiple', options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }], answer: ['A', 'C'] }, 'C、A'), true);
  assert.throws(() => objectiveGrade({ type: 'multiple', options: [{ label: 'A' }], answer: ['A'] }, 'AA'));
  assert.equal(objectiveGrade({ type: 'judge', answer: false }, '错误'), true);
  assert.equal(objectiveGrade({ type: 'fill', accepted_answers: ['真空速', 'TAS'] }, 'tas'), true);
  assert.equal(objectiveGrade({ type: 'numeric', answer: 306, tolerance: 0.05, unit: 'm/s' }, '306 m/s'), true);
  assert.throws(() => objectiveGrade({ type: 'numeric', answer: 306, tolerance: 0.05, unit: 'm/s' }, '1101.6 km/h'));
});
test('source validation rejects invented citations and rubric without source', () => {
  assert.equal(validateQuestion(shortQuestion(), [source], 'short_answer').sources[0].locator, '1');
  const fake = shortQuestion(); fake.citations[0].quote = '空气密度在任何条件下都不变。';
  assert.throws(() => validateQuestion(fake, [source], 'short_answer'));
  const missing = shortQuestion(); missing.rubric[0].source_id = 'fake';
  assert.throws(() => validateQuestion(missing, [source], 'short_answer'));
});
test('malformed generated entries return a controlled validation error', () => {
  for (const question of [
    { ...shortQuestion(), citations: [null] },
    { ...shortQuestion(), rubric: [null, shortQuestion().rubric[1]] },
    { ...shortQuestion(), type: 'single', options: [null, { label: 'B', text: '选项' }], answer: ['B'] },
  ]) {
    assert.throws(() => validateQuestion(question, [source], question.type), e => e.status === 502);
  }
});
test('citations require substantive source text after whitespace normalization', () => {
  for (const quote of ['        ', '马       ']) {
    const question = shortQuestion(); question.citations[0].quote = quote;
    assert.throws(() => validateQuestion(question, [source], 'short_answer'), e => e.status === 502);
  }
  const question = shortQuestion(); question.citations[0].quote = '马赫数是  真空速与当地声速';
  assert.equal(validateQuestion(question, [source], 'short_answer').sources[0].quote, question.citations[0].quote);
});
test('exercise creation rejects blank citations without saving a practice', t => {
  const { service, options } = setup(t), question = shortQuestion();
  question.citations[0].quote = '        ';
  assert.throws(() => service.start({ topic: '马赫数', question_type: 'short_answer', sources_json: JSON.stringify([source]),
    question_json: JSON.stringify(question), review_json: JSON.stringify({ approved: true, reason: '隔离测试审题结果' }) }), e => e.status === 502);
  assert.deepEqual(readdirSync(options.stateDirectory), []);
});
test('semantic scores require exact student evidence and abstain on uncertainty', () => {
  const q = shortQuestion(), answer = '用真空速除以当地声速。';
  const result = validateAssessment({ summary: '还需核对单位。', items: [
    { id: 'r1', status: 'met', evidence: answer, feedback: '定义正确。' },
    { id: 'r2', status: 'uncertain', evidence: '', feedback: '没有说明单位处理。' }] }, q, answer);
  assert.equal(result.status, 'needs_review'); assert.equal(result.score, null); assert.equal(result.correct, null);
  assert.throws(() => validateAssessment({ summary: '', items: [
    { id: 'r1', status: 'met', evidence: '并且单位一致', feedback: '' },
    { id: 'r2', status: 'met', evidence: answer, feedback: '' }] }, q, answer));
});
test('short answer lifecycle hides answers, preserves intent and evidence across restart', t => {
  const { service, options } = setup(t);
  const ready = register(service);
  assert.equal(ready.status, 'awaiting_answer'); assert.equal(ready.reference_answer, ''); assert.equal(ready.sources[0].quote, '');
  const hint = service.respond({ exercise_token: ready.exercise_token, answer: '不会' });
  assert.equal(hint.hint_level, 1); assert.equal(hint.first_answer, ''); assert.equal(hint.score, null);
  const pending = service.respond({ exercise_token: ready.exercise_token, answer: '用真空速除以当地声速。' });
  assert.equal(pending.status, 'awaiting_assessment'); assert.equal(pending.score, null);
  assert.equal(JSON.parse(pending.assessment_context).student_answer, '用真空速除以当地声速。');
  const assessment = { summary: '定义正确，单位还需补充。', items: [
    { id: 'r1', status: 'met', evidence: '用真空速除以当地声速。', feedback: '正确表达比值。' },
    { id: 'r2', status: 'not_met', evidence: '', feedback: '未说明统一单位。' }] };
  const graded = service.assess({ exercise_token: ready.exercise_token, assessment_json: JSON.stringify(assessment) });
  assert.equal(graded.score, 2); assert.equal(graded.max_score, 4); assert.equal(graded.assisted, true); assert.equal(graded.personal_record_saved, false);
  assert.equal(service.assess({ exercise_token: ready.exercise_token, assessment_json: JSON.stringify(assessment) }).score, 2);
  assert.equal(createAviation(options).status({ exercise_token: ready.exercise_token }).first_answer, '用真空速除以当地声速。');
  assert.throws(() => service.respond({ exercise_token: ready.exercise_token, answer: '修改答案' }), e => e.status === 409);
  assert.throws(() => service.status({ exercise_token: ready.exercise_token.replace(/^./, 'z') }));
});
test('missing knowledge, rejected review and invalid evidence cannot create fake grades', t => {
  const { service } = setup(t);
  assert.throws(() => service.start({ topic: '升力', question_type: 'short_answer' }));
  assert.throws(() => service.start({ topic: '升力', question_type: 'short_answer', sources_json: '[]', question_json: '{}', review_json: '{}' }));
  const q = register(service);
  assert.throws(() => service.assess({ exercise_token: q.exercise_token, assessment_json: '{}' }), e => e.status === 409);
  service.respond({ exercise_token: q.exercise_token, answer: '不知道具体比值' });
  assert.throws(() => service.assess({ exercise_token: q.exercise_token, assessment_json: '{broken' }));
  assert.equal(service.status({ exercise_token: q.exercise_token }).status, 'awaiting_assessment');
  assert.equal(service.status({ exercise_token: q.exercise_token }).first_answer, '不知道具体比值');
});
test('HTTP unified tools and legacy paths coexist, rejecting identity and malformed text', async t => {
  const { service, options } = setup(t, null);
  const server = createServer({ key: options.key, aviation: service }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const root = `http://127.0.0.1:${server.address().port}/plugins/original-practice`;
  const post = async (path, body) => fetch(root + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const q = await (await post('/aviation/start', { topic: 'mach', question_type: 'numeric' })).json();
  assert.equal(q.status, 'awaiting_answer');
  const hint = await (await post('/aviation/respond', { exercise_token: q.exercise_token, answer: '不知道' })).json();
  assert.equal(hint.hint_level, 1); assert.equal(hint.correct, null);
  assert.equal((await post('/aviation/start', { topic: '马赫数', question_type: 'short_answer' })).status, 400);
  assert.equal((await post('/aviation/start', { topic: 'mach', userId: 1 })).status, 400);
  assert.equal((await post('/aviation/respond', { exercise_token: q.exercise_token, answer: 0.5 })).status, 400);
  assert.equal((await post('/question', { topic: 'mach' })).status, 200);
  assert.equal(Object.keys(await (await fetch(root + '/aviation/openapi.json')).json()).includes('paths'), true);
});
