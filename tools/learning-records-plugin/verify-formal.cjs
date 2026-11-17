// Run on ECS with FlyAsk installed. Two disposable accounts and only their own test rows.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
process.chdir('/opt/skyask/server');
const { one, q, run, close } = require('/opt/skyask/server/db/pool');
const BASE = 'https://flyaskagent.cn/api/v1';
const PLUGIN = 'https://flyaskagent.cn/plugins/learning-records';
const accounts = [];
async function call(base, path, body, token, method) {
  const response = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'),
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  const text = await response.text();
  return { status: response.status, data: response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : text };
}
async function main() {
  try {
    const question = await one('SELECT id FROM questions ORDER BY id LIMIT 1');
    assert.ok(question, 'A question ID is needed; no question text or answer is read');
    for (const [index, usedTime] of [111, 222].entries()) {
      const username = `flyask_formal_test_${crypto.randomBytes(6).toString('hex')}`;
      const password = crypto.randomBytes(12).toString('base64url') + '!9a';
      assert.equal((await call(BASE, '/auth/register', { username, password })).status, 201);
      const account = { username, password }; accounts.push(account);
      const login = await call(BASE, '/auth/login', { username, password }); assert.equal(login.status, 200);
      account.token = login.data.data.token;
      account.id = (await one('SELECT id FROM users WHERE username=?', [username])).id;
      for (let i = 0; i <= index; i++) await run('INSERT INTO user_records (user_id,question_id,user_answer,is_correct,used_time,client_uuid,score) VALUES (?,?,?,?,?,?,?)',
        [account.id, question.id, '__synthetic_formal_plugin_probe__', index === 0 ? 1 : 0, usedTime, crypto.randomUUID(), index === 0 ? 1 : 0]);
    }
    const [a, b] = accounts;
    for (const [index, account] of accounts.entries()) {
      const expectedSeconds = index === 0 ? 111 : 444;
      const real = await call(BASE, '/ai/learning-records', undefined, account.token);
      assert.equal(real.status, 200); assert.equal(real.data.data.summary.is_demo, false);
      assert.equal(real.data.data.summary.study_seconds.today, expectedSeconds);
      assert.equal(real.data.data.summary.today_answer_attempts, index + 1);
      assert.equal((await call(BASE, `/ai/learning-records?userId=${b.id}`, undefined, account.token)).status, 400);
      const chat = await call(BASE, '/ai/chat', { question_id: 0, mode: 'speed', message: '看看我的学习档案' }, account.token);
      assert.equal(chat.status, 200);
      const events = chat.data.split('\n').filter(line => line.startsWith('data:')).map(line => JSON.parse(line.slice(5)));
      assert.ok(events.some(event => event.type === 'tool_result' && event.is_demo === false));
      assert.ok(events.find(event => event.type === 'done').full_content.includes(`${expectedSeconds}秒`));
      const grant = await call(BASE, '/ai/learning-records/grant', { consent: true }, account.token);
      assert.equal(grant.status, 200); account.code = grant.data.data.learning_code;
      assert.ok(!JSON.stringify(grant.data).includes(account.token));
      const delegated = await call(PLUGIN, '/granted-summary', { learning_code: account.code });
      assert.equal(delegated.status, 200); assert.equal(delegated.data.is_demo, false);
      assert.equal(delegated.data.study_seconds.today, expectedSeconds);
      const trend = await call(PLUGIN, '/granted-trend', { learning_code: account.code, days: 7 });
      assert.equal(trend.status, 200); assert.equal(trend.data.trend.reduce((sum, day) => sum + day.total, 0), index + 1);
      assert.equal((await call(PLUGIN, '/granted-summary', { learning_code: account.code, userId: b.id })).status, 400);
    }
    assert.equal((await call(BASE, '/ai/learning-records')).status, 401);
    assert.equal((await call(BASE, '/ai/learning-records/grant', { consent: false }, a.token)).status, 400);
    assert.equal((await call(PLUGIN, '/granted-summary', { learning_code: 'x'.repeat(32) })).status, 401);
    assert.equal((await call(BASE, '/ai/learning-records/revoke', { learning_code: a.code }, a.token)).status, 200);
    assert.equal((await call(PLUGIN, '/granted-summary', { learning_code: a.code })).status, 401);
    assert.equal((await call(BASE, '/auth/logout', {}, b.token)).status, 200);
    assert.equal((await call(PLUGIN, '/granted-summary', { learning_code: b.code })).status, 401);
    const relogin = await call(BASE, '/auth/login', { username: b.username, password: b.password });
    assert.equal(relogin.status, 200); b.token = relogin.data.data.token;
    console.log(JSON.stringify({ status: 'PASS', accounts_isolated: 2, true_study_seconds: [111, 444],
      FlyAsk_chat_reads_real_plugin: true, Nuwa_readonly_grants_read_real_data: true,
      anonymous_forgery_identity_override_revoke_and_logout_checked: true, existing_students_accessed: false }));
  } finally {
    for (const account of accounts) {
      {
        const login = await call(BASE, '/auth/login', { username: account.username, password: account.password });
        account.token = login.data?.data?.token;
      }
      assert.equal((await call(BASE, '/auth/account', { password: account.password }, account.token, 'DELETE')).status, 200, 'Disposable account cleanup');
      if (account.id) {
        assert.equal((await one('SELECT COUNT(*) AS n FROM user_records WHERE user_id=?', [account.id])).n, 0);
        assert.equal((await one('SELECT COUNT(*) AS n FROM users WHERE id=?', [account.id])).n, 0);
      }
    }
    console.log(JSON.stringify({ disposable_accounts_and_records_deleted: accounts.length }));
    await close();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
