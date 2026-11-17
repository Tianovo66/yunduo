const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mock = (name, exports) => { const id = require.resolve(name); require.cache[id] = { id, filename: id, loaded: true, exports }; };
let provider, save = async () => {}, records = async () => ({});
const stored = [];
mock('../db/queries', {
  getQuestionContext: async () => null, getUserLastAnswer: async () => null,
  getUserWeakPoints: async () => [], getAiConversations: async () => [],
  saveAiMessage: async value => { await save(); stored.push(value); },
});
mock('../config/env', { nuwa: { defaultMode: 'speed', usePlatformSystemPrompt: false, agentSpeedId: 'unchanged-model' } });
mock('../config/logger', { error() {} });
mock('../utils/learningRecords', { recordsIntent: text => text === 'records', readRecords: () => records(), reportRecords: () => '真实档案结果' });
mock('../middleware/aiBudget', { startTokenBudget: async (req, res, messages) => {
  const controller = new AbortController(); req.aiAbortSignal = controller.signal;
  res.once('close', () => controller.abort()); req.settleAiBudget = async () => {};
  return { messages, maxTokens: 2048, reserved: 3000 };
} });
mock('../utils/nuwaClient', { nuwaStreamChat: options => provider(options) });
const { chat } = require('../controllers/aiController');
const app = express(); app.use(express.json()); app.use((req, _res, next) => { req.user = { id: 7 }; next(); });
app.post('/chat', chat);
let server, base;
before(async () => { server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${server.address().port}`; });
after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
async function post(message = '解释一下') {
  return fetch(base + '/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, thread_id: 'stream-check' }) });
}
async function until(reader, text, previous = '') {
  let result = previous;
  while (!result.includes(text)) {
    let timer;
    const part = await Promise.race([reader.read(), new Promise((_r, reject) => { timer = setTimeout(() => reject(new Error('stream blocked before ' + text)), 1500); })]).finally(() => clearTimeout(timer));
    if (part.done) throw new Error('stream ended early');
    result += new TextDecoder().decode(part.value);
  }
  return result;
}
test('first content reaches HTTP client before model completion and before database persistence; final text is not duplicated', async () => {
  const generation = deferred(), saving = deferred(); let completed = false;
  save = () => saving.promise;
  provider = async options => {
    assert.equal(options.model, 'unchanged-model');
    options.onActivity?.(); options.onChunk('第一段'); await generation.promise;
    options.onChunk('第二段'); completed = true; await options.onDone();
  };
  const response = await post(); assert.match(response.headers.get('content-type'), /event-stream/);
  assert.equal(response.headers.get('x-accel-buffering'), 'no');
  const reader = response.body.getReader();
  let wire = await until(reader, '第一段'); assert.equal(completed, false);
  assert.doesNotMatch(wire, /"type":"done"/);
  generation.resolve(); wire = await until(reader, '正在保存对话', wire);
  assert.match(wire, /第二段/); assert.doesNotMatch(wire, /"type":"done"/);
  saving.resolve(); wire = await until(reader, '"type":"done"', wire);
  const frames = wire.split('\n\n').filter(s => s.startsWith('data:')).map(s => JSON.parse(s.slice(5)));
  assert.deepEqual(frames.filter(e => e.type === 'chunk').map(e => e.content), ['第一段', '第二段']);
  assert.equal(frames.find(e => e.type === 'done').full_content, '第一段第二段');
  assert.equal(stored.at(-1).content, '第一段第二段'); await reader.cancel(); save = async () => {};
});
test('partial content stays on the wire when upstream fails, and a failure never reports done', async () => {
  provider = async options => { options.onChunk('已收到的内容'); throw new Error('private upstream body'); };
  const text = await (await post()).text();
  assert.match(text, /已收到的内容/); assert.match(text, /"type":"error"/);
  assert.doesNotMatch(text, /"type":"done"|private upstream body/);
});
test('learning record tool status precedes actual lookup and success is emitted only after lookup succeeds', async () => {
  const lookup = deferred(); records = () => lookup.promise;
  const reader = (await post('records')).body.getReader();
  let text = await until(reader, '正在读取你的学习档案');
  assert.doesNotMatch(text, /"type":"tool_result"/);
  lookup.resolve({}); text = await until(reader, '"type":"done"', text);
  assert.match(text, /"tool":"learning_records"/); assert.match(text, /真实档案结果/); await reader.cancel();
  records = async () => { throw new Error('failed'); };
  const failed = await (await post('records')).text();
  assert.match(failed, /"type":"error"/); assert.doesNotMatch(failed, /"type":"tool_result"|"type":"done"/);
});
