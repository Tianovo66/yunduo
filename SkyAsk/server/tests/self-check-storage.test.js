const test = require('node:test');
const assert = require('node:assert/strict');
const { selfCheckContext } = require('../utils/selfCheckContext');
const calls = [];
let selected = null;
const poolPath = require.resolve('../db/pool');
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: {
  one: async (sql, params) => { calls.push({ sql, params }); return selected; },
  q: async (sql, params) => { calls.push({ sql, params }); return []; },
  run: async (sql, params) => { calls.push({ sql, params }); return { changes: 1 }; },
  tx: async fn => fn(),
} };
const repo = require('../db/selfChecks');
const id = 'ce60e732-0ab5-4be3-9ff3-cf267b5b109e';

test('storage reads/writes bind the authenticated account, use row locks and bound parameters', async () => {
  await repo.get(7, id); assert.deepEqual(calls.at(-1).params, [id, 7]);
  selected = { id, user_id: 7, hint_used: false };
  await repo.lock(7, id, row => repo.saveHint(row));
  assert.match(calls.at(-2).sql, /user_id=\? FOR UPDATE/);
  assert.deepEqual(calls.at(-1).params, [id, 7]);
  const result = { evidence_code: 'no_hint_correct', graded_at: '2026-10-12T00:00:00Z', review_due_at: '2026-10-13T00:00:00Z' };
  await repo.saveResult(selected, result);
  assert.deepEqual(calls.at(-1).params.slice(1), ['no_hint_correct', '2026-10-12 00:00:00.000', '2026-10-13 00:00:00.000', id, 7]);
  await repo.list(7); assert.deepEqual(calls.at(-1).params, [7]); assert.deepEqual(calls.at(-2).params, [7]);
  await repo.latestGraded(7); assert.match(calls.at(-1).sql, /n.user_id=c.user_id/); assert.deepEqual(calls.at(-1).params, [7]);
  assert.match(calls.at(-1).sql, /n.sequence_no>c.sequence_no/);
  await repo.saveResult(selected, { ...result, graded_at: '2026-10-12T00:00:00.321Z' });
  assert.equal(calls.at(-1).params[2], '2026-10-12 00:00:00.321');
});

test('new schema is isolated from formal grading and includes UTC date columns', () => {
  const schema = require('../db/schema');
  const sql = schema.getDdlStatements().find(s => s.includes('CREATE TABLE IF NOT EXISTS `learning_checks`'));
  assert.ok(sql); assert.match(sql, /fk_checks_user/); assert.match(sql, /result_json/);
  assert.deepEqual(schema.DATETIME_COLUMNS.learning_checks, ['expires_at', 'created_at', 'graded_at', 'review_due_at']);
});

test('cloud context includes only current student submitted evidence; unfinished, other-user and service access are denied', async () => {
  const req = { user: { id: 7 }, headers: {}, body: { self_check_id: id } };
  const row = { topic: 'mach', stem: '题干', answer_unit: '1', result_json: JSON.stringify({
    submitted_answer: 0.5, reasoning: 'V/a，已经统一单位。', confidence: 'unsure', hint_used: false,
    correct: true, expected_answer: 0.5, explanation_steps: ['统一单位'], evidence_label: '答对但还不确定',
  }), question_token: 'private-token', hint_text: 'hidden-hint' };
  const content = await selfCheckContext(req, async (userId, checkId) => { assert.equal(userId, 7); assert.equal(checkId, id); return row; });
  assert.match(content, /V\/a/); assert.match(content, /还不确定/); assert.match(content, /文字依据尚未自动评估/);
  assert.doesNotMatch(content, /private-token|hidden-hint/);
  await assert.rejects(selfCheckContext(req, async () => null), e => e.statusCode === 404);
  await assert.rejects(selfCheckContext(req, async () => ({ result_json: null })), e => e.statusCode === 409);
  await assert.rejects(selfCheckContext({ ...req, user: { id: 7, service: true } }, async () => row), e => e.statusCode === 403);
});
