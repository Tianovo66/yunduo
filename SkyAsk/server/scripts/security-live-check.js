// Creates and deletes only its own random verification account; no model calls.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const base = process.env.SECURITY_CHECK_URL;
if (!base || !/^https?:\/\/(127\.0\.0\.1(?::\d+)?|flyaskagent\.cn)$/.test(base)) throw new Error('Set SECURITY_CHECK_URL to the local staged service or the FlyAsk HTTPS origin');
const username = `sec_${crypto.randomBytes(9).toString('hex')}`;
let password = crypto.randomBytes(24).toString('base64url'), token, refresh;
async function request(path, method = 'GET', body, bearer = token, headers = {}) {
  const res = await fetch(base + '/api' + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}), ...headers }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
  const json = await res.json();
  return { status: res.status, body: json, cookie: res.headers.get('set-cookie') };
}
function tokens(r) { assert.equal(r.status, 200); token = r.body.data.token; refresh = r.body.data.refresh_token; assert.ok(token && refresh); }
async function main() {
  assert.equal((await request('/ai/usage', 'GET', undefined, null)).status, 401);
  assert.equal((await request('/auth/register', 'POST', { username, password: 'short' }, null)).status, 400);
  const registered = await request('/auth/register', 'POST', { username, password }, null);
  assert.equal(registered.status, 201);
  const loggedIn = await request('/auth/login', 'POST', { username, password }, null);
  tokens(loggedIn);
  if (base.startsWith('https:')) assert.match(loggedIn.cookie, /Secure/);
  try {
    const usage = await request('/ai/usage');
    assert.equal(usage.status, 200); assert.equal(usage.body.data.unit, 'tokens'); assert.equal(usage.body.data.used, 0);
    assert.equal((await request('/ai/history')).status, 200);
    const oldRefresh = refresh;
    tokens(await request('/auth/refresh', 'POST', { refresh_token: refresh }, null));
    assert.equal((await request('/auth/refresh', 'POST', { refresh_token: oldRefresh }, null)).status, 401);
    const oldToken = token, nextPassword = crypto.randomBytes(24).toString('base64url');
    tokens(await request('/auth/password', 'PUT', { old_password: password, new_password: nextPassword }));
    password = nextPassword;
    assert.equal((await request('/ai/usage', 'GET', undefined, oldToken)).status, 401);
    assert.equal((await request('/ai/usage')).status, 200);
    assert.equal((await request('/auth/login', 'POST', { username, password }, null, { Origin: 'https://untrusted.example' })).status, 403);
    assert.equal((await request('/auth/logout', 'POST', { refresh_token: refresh })).status, 200);
    assert.equal((await request('/ai/usage')).status, 401);
    tokens(await request('/auth/login', 'POST', { username, password }, null));
    console.log(JSON.stringify({ ok: true, origin: base, checks: ['real registration', 'token quota read', 'history compatibility', 'refresh rotation', 'password session revocation', 'cross-origin denial', 'logout revocation', 'login'] }));
  } finally {
    const removed = await request('/auth/account', 'DELETE', { password });
    assert.equal(removed.status, 200, 'Verification account cleanup failed');
    console.log('Verification account deleted');
  }
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
