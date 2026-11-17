// Opt-in: live model + local HTTP API + dedicated test DB; never production DB.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config/env');
const { one, q, close } = require('../db/pool');
const { getAiConversations } = require('../db/queries');
const base = 'http://127.0.0.1:3457/api';
async function main() {
  assert.equal(config.db.name, 'flyask_test', 'Only flyask_test is permitted');
  const username = `ai_live_${Date.now().toString(36)}`;
  const password = crypto.randomBytes(18).toString('base64url');
  const results = [];
  let token;
  async function request(route, body) {
    return fetch(base + route, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60000),
    });
  }
  try {
    let response = await request('/auth/register', { username, password });
    assert.equal(response.status, 201, 'Synthetic test account registration');
    response = await request('/auth/login', { username, password });
    assert.equal(response.status, 200);
    token = (await response.json()).data.token;
    assert.ok(token);
    const user = await one('SELECT id FROM users WHERE username = ?', [username]);
    for (const mode of ['speed', 'guide']) {
      const start = Date.now();
      response = await request('/ai/chat', {
        question_id: 0, mode,
        message: '学习测试：迎角指哪个夹角？A. 翼弦线与相对气流方向；B. 机身与地平线。请用150字以内帮助我学习。',
      });
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /text\/event-stream/);
      const raw = await response.text();
      const events = raw.split('\n').filter(s => s.startsWith('data:')).map(s => JSON.parse(s.slice(5)));
      assert.ok(!events.some(e => e.type === 'error'), 'No SSE error event');
      const done = events.find(e => e.type === 'done');
      assert.ok(done?.full_content?.trim(), 'Nonempty done event');
      assert.equal(events.filter(e => e.type === 'chunk').map(e => e.content).join(''), done.full_content);
      const saved = await q('SELECT role, content FROM ai_conversations WHERE user_id = ? AND mode = ? ORDER BY id', [user.id, mode]);
      assert.equal(saved.length, 2, 'User and assistant persisted before done');
      assert.equal(saved[1].content, done.full_content);
      const isolated = await getAiConversations(user.id, null, 5, mode);
      assert.equal(isolated.length, 2, 'Mode-specific history excludes the other mode');
      assert.equal(isolated[1].content, done.full_content);
      const result = { mode, ok: true, elapsedMs: Date.now() - start, eventTypes: events.map(e => e.type), savedMessages: saved.length, reply: done.full_content };
      results.push(result);
      console.log(JSON.stringify(result));
    }
    response = await request('/ai/history');
    assert.equal(response.status, 200);
    assert.equal((await response.json()).data.messages.length, 4);
    results.push({ check: 'HTTP history returns both conversations', ok: true });
  } finally {
    const output = path.resolve(__dirname, '../../../output/aic2026/tests/ai-live-integration-20261009.json');
    fs.mkdirSync(path.dirname(output), { recursive: true });
    fs.writeFileSync(output, JSON.stringify({ testedAt: new Date().toISOString(), database: config.db.name, syntheticAccount: username, results }, null, 2));
    await close();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
