const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { createSelfCheckService, timestamp } = require('../utils/selfChecks');
const { call } = require('../utils/selfCheckPractice');

async function fixture() {
  const { createPractice } = await import('../../../tools/original-practice-plugin/src/practice.js');
  let clock = Date.parse('2026-10-12T00:00:00.000Z');
  const rows = new Map(), queue = new Map();
  const clone = value => structuredClone(value);
  const repo = {
    async get(userId, id) { const r = rows.get(id); return r?.user_id === userId ? clone(r) : null; },
    async create(row) {
      if (row.parent_id) {
        const child = [...rows.values()].find(r => r.user_id === row.user_id && r.parent_id === row.parent_id && r.purpose === row.purpose);
        if (child?.result_json) throw Object.assign(new Error('completed'), { statusCode: 409 });
        if (child && timestamp(child.expires_at) > clock) return clone(child);
      }
      rows.set(row.id, clone(row)); return row;
    },
    async lock(userId, id, fn) {
      const previous = queue.get(id) ?? Promise.resolve();
      const work = previous.catch(() => {}).then(async () => {
        const row = rows.get(id);
        if (!row || row.user_id !== userId) throw Object.assign(new Error('notfound'), { statusCode: 404 });
        return fn(clone(row));
      });
      queue.set(id, work); return work;
    },
    async saveHint(row) { rows.get(row.id).hint_used = true; },
    async saveResult(row, result) { Object.assign(rows.get(row.id), { result_json: clone(result), graded_at: result.graded_at, review_due_at: result.review_due_at }); },
    async list(userId) {
      const recent = [...rows.values()].filter(r => r.user_id === userId).reverse();
      const counts = {}; for (const r of recent) if (r.result_json) counts[r.result_json.evidence_code] = (counts[r.result_json.evidence_code] ?? 0) + 1;
      return { recent: clone(recent.slice(0, 20)), counts };
    },
    async latestGraded(userId) {
      const latest = new Map();
      for (const r of rows.values()) if (r.user_id === userId && r.result_json) latest.set(r.topic, clone(r));
      return [...latest.values()];
    },
  };
  const practice = createPractice({ key: randomBytes(32), now: () => clock });
  const service = createSelfCheckService({ repo, practice, now: () => clock });
  const input = (id, extra = {}) => ({ answer: practice.grade({ question_token: rows.get(id).question_token, answer: 0 }).expected_answer, reasoning: '统一单位后代入题目关系式。', confidence: 'sure', ...extra });
  return { service, rows, input, now: () => clock, advance: ms => { clock += ms; }, repo, practice };
}
const status = expected => e => e.statusCode === expected;

test('real authored practice engine integrates with student evidence, hides answer/token/hint upfront', async () => {
  const f = await fixture();
  for (const topic of ['mach', 'lift', 'stall']) {
    const q = await f.service.start(7, { topic });
    assert.equal(q.result, null); assert.equal(q.hint, undefined);
    assert.equal(q.question_token, undefined); assert.equal(q.expected_answer, undefined);
    assert.equal(q.hint_text, undefined); assert.equal(q.tool_question_id, undefined);
    const result = await f.service.submit(7, q.id, f.input(q.id));
    assert.equal(result.evidence_code, 'no_hint_correct'); assert.equal(result.record_saved, true);
    assert.equal(result.record_scope, 'self_check_first_attempt');
    assert.ok(result.limitations.some(s => s.includes('暂未自动评估')));
    const variation = await f.service.start(7, { topic, purpose: 'transfer', parent_id: q.id });
    assert.notEqual(variation.stem, q.stem);
    assert.equal((await f.service.submit(7, variation.id, f.input(variation.id))).evidence_code, 'transfer_correct');
  }
  assert.equal((await f.service.list(7)).counts.no_hint_correct, 3);
});

test('hint, uncertainty and incorrect answers produce distinct evidence; failed answers are not mastery', async () => {
  const f = await fixture();
  const a = await f.service.start(7, { topic: 'mach' });
  assert.equal((await f.service.hint(7, a.id)).hint_used, true);
  assert.equal((await f.service.submit(7, a.id, f.input(a.id))).evidence_code, 'supported_correct');
  const b = await f.service.start(7, { topic: 'lift' });
  assert.equal((await f.service.submit(7, b.id, f.input(b.id, { confidence: 'unsure' }))).evidence_code, 'uncertain_correct');
  const c = await f.service.start(7, { topic: 'stall' });
  const result = await f.service.submit(7, c.id, f.input(c.id, { answer: 0 }));
  assert.equal(result.evidence_code, 'needs_support'); assert.match(result.error_hypothesis, /需要学生/);
});

test('review cannot run immediately; 24h review uses a fresh question, then updates due queue', async () => {
  const f = await fixture();
  const q = await f.service.start(7, { topic: 'mach' });
  await f.service.submit(7, q.id, f.input(q.id));
  await assert.rejects(f.service.start(7, { topic: 'mach', purpose: 'review', parent_id: q.id }), status(409));
  f.advance(86400000 - 1);
  await assert.rejects(f.service.start(7, { topic: 'mach', purpose: 'review', parent_id: q.id }), status(409));
  f.advance(1); assert.equal((await f.service.list(7)).due.length, 1);
  const review = await f.service.start(7, { topic: 'mach', purpose: 'review', parent_id: q.id });
  assert.notEqual(review.stem, q.stem);
  assert.equal((await f.service.start(7, { topic: 'mach', purpose: 'review', parent_id: q.id })).id, review.id);
  assert.equal((await f.service.submit(7, review.id, f.input(review.id))).evidence_code, 'review_correct');
  assert.equal((await f.service.list(7)).due.length, 0);
  await assert.rejects(f.service.start(7, { topic: 'mach', purpose: 'review', parent_id: q.id }), status(409));
});

test('only first answer counts; concurrent retries are idempotent and a hint race cannot disappear', async () => {
  const f = await fixture(); const q = await f.service.start(7, { topic: 'lift' });
  const input = f.input(q.id);
  const [a, b] = await Promise.all([f.service.submit(7, q.id, input), f.service.submit(7, q.id, input)]);
  assert.deepEqual(a, b);
  assert.equal((await f.service.list(7)).counts.no_hint_correct, 1);
  await assert.rejects(f.service.submit(7, q.id, { ...input, answer: 0 }), status(409));
  await assert.rejects(f.service.hint(7, q.id), status(409));
  const r = await f.service.start(7, { topic: 'stall' });
  const originalGrade = f.practice.grade;
  let resolveGrade, gradeStarted;
  const started = new Promise(resolve => { gradeStarted = resolve; });
  const delayed = new Promise(resolve => { resolveGrade = resolve; });
  f.practice.grade = async input => { gradeStarted(); await delayed; return originalGrade(input); };
  const pending = f.service.submit(7, r.id, { answer: originalGrade({ question_token: f.rows.get(r.id).question_token, answer: 0 }).expected_answer, reasoning: '计算正载荷平方根。', confidence: 'sure' });
  await started; await f.service.hint(7, r.id); resolveGrade();
  assert.equal((await pending).evidence_code, 'supported_correct');
});

test('ownership, expiration, non-finite values, unsolicited identity and malformed tool output fail closed', async () => {
  const f = await fixture(); const q = await f.service.start(7, { topic: 'mach' }); const input = f.input(q.id);
  await assert.rejects(f.service.submit(8, q.id, input), status(404));
  await assert.rejects(f.service.hint(8, q.id), status(404));
  await assert.rejects(f.service.start(8, { topic: 'mach', purpose: 'transfer', parent_id: q.id }), status(404));
  assert.equal((await f.service.list(8)).recent.length, 0);
  for (const answer of [NaN, Infinity, -1, 1e10, '0']) await assert.rejects(f.service.submit(7, q.id, { ...input, answer }), status(400));
  await assert.rejects(f.service.submit(7, q.id, { ...input, reasoning: '  ' }), status(400));
  await assert.rejects(f.service.start(7, { topic: 'mach', userId: 8 }), status(400));
  await assert.rejects(f.service.start(null, { topic: 'mach' }), status(401));
  f.advance(1800000);
  await assert.rejects(f.service.submit(7, q.id, input), status(410));
  await assert.rejects(f.service.hint(7, q.id), status(410));
  const bad = createSelfCheckService({ repo: f.repo, practice: { question: async () => ({ topic: 'mach' }) } });
  await assert.rejects(bad.start(7, { topic: 'mach' }), status(502));
  for (const response of [null, [], 'invalid']) {
    const malformed = createSelfCheckService({ repo: f.repo, practice: { question: async () => response } });
    await assert.rejects(malformed.start(7, { topic: 'mach' }), status(502));
  }
  const fresh = await f.service.start(7, { topic: 'lift' });
  const freshInput = f.input(fresh.id);
  const malformedGrade = createSelfCheckService({ repo: f.repo, practice: { grade: async () => null }, now: f.now });
  await assert.rejects(malformedGrade.submit(7, fresh.id, freshInput), status(502));
  assert.equal(f.rows.get(fresh.id).result_json, null);
});

test('practice adapter uses fixed loopback URL, no student credentials, rejects outage/expiry/bad JSON', async () => {
  const body = { topic: 'mach', difficulty: 'basic' };
  await call('/question', body, async (url, opts) => {
    assert.equal(url, 'http://127.0.0.1:3472/plugins/original-practice/question');
    assert.equal(opts.redirect, 'error'); assert.equal(opts.headers.Authorization, undefined);
    assert.deepEqual(JSON.parse(opts.body), body); return Response.json({ ok: true });
  });
  await assert.rejects(call('/question', body, async () => { throw new Error(); }), status(503));
  await assert.rejects(call('/grade', body, async () => new Response('', { status: 410 })), status(410));
  await assert.rejects(call('/grade', body, async () => new Response('invalid')), status(502));
  assert.equal(timestamp('2026-10-12 00:00:00'), Date.parse('2026-10-12T00:00:00Z'));
});
