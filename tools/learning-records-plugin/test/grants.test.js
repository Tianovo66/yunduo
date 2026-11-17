import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from '../src/server.js';
import { createGrants } from '../src/grants.js';
test('grants expire, revoke, cap usage and never expose login tokens', () => {
  let now = 1000000;
  const grants = createGrants({ now: () => now, limit: 1 });
  const a = grants.issue('Bearer private-login');
  assert.equal(JSON.stringify(a).includes('private-login'), false);
  assert.equal(grants.issue('Bearer B'), null);
  for (let i = 0; i < 40; i++) assert.equal(grants.resolve(a.learning_code), 'Bearer private-login');
  assert.equal(grants.resolve(a.learning_code), null);
  const b = grants.issue('Bearer B'); now += 300000;
  assert.equal(grants.resolve(b.learning_code), null);
  const c = grants.issue('Bearer C'); grants.revoke(c.learning_code); assert.equal(grants.resolve(c.learning_code), null);
});
test('authorized real data stays bound to issuing login; revoke and logout invalidate access', async t => {
  let revoked = false, now = 1000000;
  const server = createServer({ now: () => now, fetchImpl: async (_url, options) => {
    if (revoked) return new Response('', { status: 401 });
    const n = options.headers.Authorization === 'Bearer A' ? 11 : 22;
    return Response.json({ code: 0, data: { today: n, week: n, total: n, todayCount: n, streak: 1 } });
  } });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/plugins/learning-records`;
  const post = (path, body, token) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  assert.equal((await post('/grant', { consent: true })).status, 401);
  assert.equal((await post('/grant', { consent: false }, 'A')).status, 400);
  const a = await (await post('/grant', { consent: true }, 'A')).json();
  const b = await (await post('/grant', { consent: true }, 'B')).json();
  for (const [grant, expected] of [[a, 11], [b, 22]]) {
    const data = await (await post('/granted-summary', { learning_code: grant.learning_code })).json();
    assert.equal(data.is_demo, false); assert.equal(data.today_answer_attempts, expected);
  }
  assert.equal((await post('/granted-summary', { learning_code: a.learning_code, userId: 2 })).status, 400);
  assert.equal((await post('/granted-summary', { learning_code: 'invalid' })).status, 401);
  await post('/revoke', { learning_code: a.learning_code });
  assert.equal((await post('/granted-summary', { learning_code: a.learning_code })).status, 401);
  revoked = true; assert.equal((await post('/granted-summary', { learning_code: b.learning_code })).status, 401);
  revoked = false; assert.equal((await post('/granted-summary', { learning_code: b.learning_code })).status, 401);
  const c = await (await post('/grant', { consent: true }, 'A')).json(); now += 300000;
  assert.equal((await post('/granted-summary', { learning_code: c.learning_code })).status, 401);
  const schema = await (await fetch(base + '/openapi-nuwa.json')).json();
  assert.equal(Object.keys(schema.paths).length, 2);
  assert.ok(Object.keys(schema.paths).every(path => path.includes('/granted-')));
});
