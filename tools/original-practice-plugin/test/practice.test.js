import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createPractice, buildQuestion } from '../src/practice.js';
import { createServer } from '../src/server.js';
const key = randomBytes(32);
test('six authored templates agree with independent known numerical examples', () => {
  const expected = { mach: [0.45, 453.6], lift: [800, 1152], stall: [24, 1.44] };
  for (const [topic, values] of Object.entries(expected)) for (const [i, difficulty] of ['basic', 'transfer'].entries()) {
    const q = buildQuestion(topic, difficulty, 0);
    assert.ok(Math.abs(q.answer - values[i]) < 1e-9, `${topic}/${difficulty}`);
    assert.ok(q.stem.length > 20 && q.assumptions.length >= 2);
  }
});
test('answers stay hidden until grading, and grading is stable across restarts with same key', () => {
  const service = createPractice({ key });
  for (const topic of ['mach', 'lift', 'stall']) for (const difficulty of ['basic', 'transfer']) {
    const q = service.question({ topic, difficulty });
    assert.ok(!('answer' in q) && !('expected_answer' in q) && !('explanation_steps' in q));
    const wrong = service.grade({ question_token: q.question_token, answer: 0 });
    assert.equal(wrong.correct, false); assert.equal(wrong.record_saved, false);
    const right = createPractice({ key }).grade({ question_token: q.question_token, answer: wrong.expected_answer });
    assert.equal(right.correct, true); assert.equal(right.error_hypothesis, null);
    assert.equal(service.grade({ question_token: q.question_token, answer: right.expected_answer + 2 * q.absolute_tolerance }).correct, false);
  }
});
test('encrypted question identifiers reject tampering, wrong keys and expiry', () => {
  let time = 1800000000000;
  const service = createPractice({ key, now: () => time }), q = service.question({ topic: 'mach' });
  const token = q.question_token;
  assert.throws(() => service.grade({ question_token: (token[0] === 'A' ? 'B' : 'A') + token.slice(1), answer: 0 }));
  assert.throws(() => createPractice({ key: randomBytes(32) }).grade({ question_token: token, answer: 0 }));
  time += 1800000;
  assert.throws(() => service.grade({ question_token: token, answer: 0 }), e => e.status === 410);
});
test('strict inputs never accept identity selectors, model supplied questions or coercion', () => {
  const service = createPractice({ key }), q = service.question({ topic: 'mach' });
  for (const input of [null, [], { topic: 'mach', userId: 1 }, { topic: 'unknown' }, { topic: 'mach', difficulty: 'expert' }]) assert.throws(() => service.question(input));
  for (const answer of ['0.5', NaN, Infinity, -1, null, 1e10]) assert.throws(() => service.grade({ question_token: q.question_token, answer }));
  assert.throws(() => service.grade({ question_token: q.question_token, answer: 0, expected_answer: 0 }));
});
test('HTTP question-answer flow, method/content/size/origin errors and complete schemas', async t => {
  const server = createServer({ key }); server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/plugins/original-practice`;
  const post = (path, body, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const q = await (await post('/question', { topic: 'lift', difficulty: 'transfer' })).json();
  const grade = await (await post('/grade', { question_token: q.question_token, answer: 0 })).json();
  assert.equal(grade.question_id, q.question_id); assert.equal(grade.correct, false);
  assert.equal((await fetch(base + '/question')).status, 405);
  assert.equal((await post('/question', { topic: 'mach' }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post('/question', { topic: 'mach' }, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('/question', { topic: 'mach', userId: 2 })).status, 400);
  assert.equal((await fetch(base + '/catalog?userId=2')).status, 400);
  assert.equal((await post('/question', { topic: 'x'.repeat(9000) })).status, 413);
  const schema = await (await fetch(base + '/openapi.json')).json();
  assert.equal(Object.keys(schema.paths).length, 3);
  assert.ok(schema.paths['/plugins/original-practice/question'].post.responses[200].content['application/json'].schema.properties.question_token);
});
