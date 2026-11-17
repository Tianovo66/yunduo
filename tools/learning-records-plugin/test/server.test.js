import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from '../src/server.js';
const prefix = '/plugins/learning-records';
async function fixture(t, fetchImpl) {
  const server = createServer({ fetchImpl });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}${prefix}`;
}
test('no identity selectors, service credentials, writes or anonymous private reads', async t => {
  const base = await fixture(t, () => { throw new Error('Must not reach upstream'); });
  for (const path of ['/summary?userId=2', '/trend?days=0', '/trend?days=31', '/trend?days=2&days=3', '/demo?userId=1']) {
    assert.equal((await fetch(base + path)).status, 400);
  }
  assert.equal((await fetch(base + '/summary')).status, 401);
  assert.equal((await fetch(base + '/summary', { method: 'POST' })).status, 405);
  assert.equal((await fetch(base + '/summary', { headers: { 'X-Skyask-Service-Token': 'secret', Authorization: 'Bearer A' } })).status, 400);
  assert.equal((await fetch(base + '/summary', { headers: { Origin: 'https://evil.example' } })).status, 403);
});
test('two concurrent users keep upstream authentication and responses separate; PII never returned', async t => {
  const base = await fixture(t, async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:8080/api/v1/stats/mine');
    assert.deepEqual(Object.keys(options.headers).sort(), ['Accept', 'Authorization']);
    const value = options.headers.Authorization === 'Bearer A' ? 10 : 20;
    return Response.json({ code: 0, data: { today: value, week: value, total: value, todayCount: 1, streak: 1, userId: 'secret', username: 'secret' } });
  });
  const results = await Promise.all(['A', 'B'].map(async token => (await fetch(base + '/summary', { headers: { Authorization: `Bearer ${token}` } })).json()));
  assert.deepEqual(results.map(r => r.study_seconds.today), [10, 20]);
  assert.ok(results.every(r => !JSON.stringify(r).includes('secret')));
});
test('empty days are not zero accuracy; upstream error is not fabricated data', async t => {
  let mode = 'good';
  const base = await fixture(t, async () => {
    if (mode === 'revoked') return new Response('', { status: 401 });
    if (mode === 'down') throw new Error('private connection details');
    if (mode === 'bad') return Response.json({ code: 0, data: [{ date: '2026-10-11', total: 1, correct: 2 }] });
    return Response.json({ code: 0, data: [{ date: '2026-10-11', total: 0, correct: 0, rate: 0 }] });
  });
  const headers = { Authorization: 'Bearer A' };
  assert.equal((await (await fetch(base + '/trend', { headers })).json()).trend[0].accuracy_percent, null);
  for (const [next, status] of [['revoked', 401], ['down', 503], ['bad', 502]]) {
    mode = next;
    assert.equal((await fetch(base + '/trend', { headers })).status, status);
  }
});
test('demo is labeled synthetic and schema marks private operations authenticated', async t => {
  const base = await fixture(t, () => { throw new Error('No database for demo'); });
  assert.equal((await (await fetch(base + '/demo')).json()).is_demo, true);
  const schema = await (await fetch(base + '/openapi.json')).json();
  assert.deepEqual(schema.paths[prefix + '/demo'].get.security, []);
  assert.deepEqual(schema.paths[prefix + '/summary'].get.security, [{ flyaskLogin: [] }]);
});
test('upstream configuration cannot send a login token to a remote host', () => {
  for (const upstream of ['https://example.com', 'http://localhost:8080', 'http://127.0.0.1:8080/private', 'http://x:y@127.0.0.1:8080']) assert.throws(() => createServer({ upstream }));
});
