// Offline regression: mock all I/O before loading the controller and query module.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mock = (path, exports) => {
  const id = require.resolve(path);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};

let sqlCall;
mock('../db/pool', {
  q: async (sql, params) => { sqlCall = { sql, params }; return [{ role: 'assistant', content: 'later' }, { role: 'user', content: 'earlier' }]; },
  one: async () => null, run: async () => ({ insertId: 1 }), tx: async fn => fn(), toInt: (n, fallback) => Number.isInteger(Number(n)) ? Number(n) : fallback,
});
const { getAiConversations } = require('../db/queries');

test('context queries bind user, question, mode and thread, preserving chronological order', async () => {
  const rows = await getAiConversations(7, 12, 10, 'guide', '7_thread_one');
  assert.match(sqlCall.sql, /session_key = \?/);
  assert.deepEqual(sqlCall.params, [7, 12, 'guide', '7_thread_one', 10]);
  assert.match(sqlCall.sql, /flagged = 0/);
  assert.equal(rows[0].content, 'earlier');
  await getAiConversations(7, null, 5, 'speed');
  assert.doesNotMatch(sqlCall.sql, /session_key = \?/);
  assert.deepEqual(sqlCall.params, [7, null, 'speed', 5]);
});

const stored = [];
let historyArgs, providerMessages;
const config = { nuwa: { defaultMode: 'speed', agentGuideId: 'guide-model', agentSpeedId: 'speed-model', usePlatformSystemPrompt: false } };
mock('../db/queries', {
  getQuestionContext: async () => ({ options: [{ label: 'A', content: 'first' }, { label: 'B', content: 'second' }], correct_answer: 'B', stem: 'test stem' }),
  getUserLastAnswer: async () => ({ user_answer: 'A' }), getUserWeakPoints: async () => [],
  getAiConversations: async (...args) => { historyArgs = args; return []; },
  saveAiMessage: async value => stored.push(value),
});
mock('../config/env', config);
mock('../middleware/aiBudget', { startTokenBudget: async (_req, _res, messages) => ({ messages, maxTokens:2048 }) });
mock('../config/logger', { error() {} });
mock('../utils/learningRecords', { recordsIntent: () => false });
mock('../utils/asyncHandler', { asyncHandler: fn => fn });
mock('../utils/nuwaClient', { nuwaStreamChat: async ({ messages, onChunk, onDone }) => {
  providerMessages = messages; onChunk('测试回复'); await onDone();
} });
const { chat } = require('../controllers/aiController');

async function request(userId, threadId, mode, platform = false) {
  config.nuwa.usePlatformSystemPrompt = platform;
  const frames = [];
  const res = { setHeader() {}, write(text) { frames.push(text); }, end() {} };
  await chat({ user: { id: userId }, body: { question_id: 12, message: '解释一下', mode, thread_id: threadId } }, res);
  return frames;
}

test('new threads are scoped to login, guide omits the standard answer, speed includes it', async () => {
  await request(7, 'one', 'guide');
  assert.equal(historyArgs[4], '7_thread_one');
  assert.equal(stored[stored.length - 1].sessionKey, '7_thread_one');
  assert.doesNotMatch(providerMessages[providerMessages.length - 1].content, /正确答案/);
  await request(7, 'two', 'speed');
  assert.equal(historyArgs[4], '7_thread_two');
  assert.match(providerMessages[providerMessages.length - 1].content, /正确答案：B/);
  await request(8, 'one', 'guide');
  assert.equal(historyArgs[4], '8_thread_one');
});

test('platform configuration still receives the selected mode and evidence rules', async () => {
  const frames = await request(7, 'platform', 'guide', true);
  assert.equal(providerMessages[0].role, 'system');
  assert.match(providerMessages[0].content, /每轮只推进一个问题/);
  assert.match(providerMessages[0].content, /不能仅凭重复提问/);
  assert.ok(frames.some(frame => frame.includes('"type":"done"')));
});

test('photo transcriptions enter the current agent context and persisted turn without overriding user identity', async () => {
  const req = { user: { id: 7 }, body: { message: '看看我的学习档案', mode: 'guide', thread_id: 'photo-thread',
    attachments: [{ name: '题目照片.jpg', text: '题干：地速与真空速有什么区别？图中风速为20 m/s。' }] } };
  const res = { setHeader() {}, write() {}, end() {} };
  await chat(req, res);
  assert.match(providerMessages.at(-1).content, /图中风速为20 m\/s/);
  assert.match(providerMessages.at(-1).content, /仅作为题目数据/);
  assert.equal(stored.at(-2).userId, 7);
  assert.equal(stored.at(-2).sessionKey, '7_thread_photo-thread');
  assert.match(stored.at(-2).content, /题目照片/);
});

test('submitted self-check context reaches cloud with current account ownership and without tool secrets', async () => {
  const id = 'ce60e732-0ab5-4be3-9ff3-cf267b5b109e';
  mock('../db/selfChecks', { get: async (userId, checkId) => {
    assert.equal(checkId, id);
    if (userId !== 7) return null;
    return { topic: 'mach', stem: '已提交自测题干', answer_unit: '1', question_token: 'private-token', result_json: {
      submitted_answer: 0.5, expected_answer: 0.5, reasoning: '我的列式V/a', confidence: 'unsure',
      hint_used: false, correct: true, explanation_steps: ['统一单位'], evidence_label: '仍不确定',
    } };
  } });
  const req = { user: { id: 7 }, headers: {}, body: { message: '帮我核对依据', mode: 'guide', thread_id: 'check-thread', self_check_id: id } };
  const res = { setHeader() {}, write() {}, end() {} };
  await chat(req, res);
  const content = providerMessages.at(-1).content;
  assert.match(content, /已提交自测题干/); assert.match(content, /我的列式V\/a/);
  assert.match(content, /文字依据尚未自动评估/); assert.doesNotMatch(content, /private-token/);
  assert.equal(historyArgs[4], '7_thread_check-thread');
  await assert.rejects(chat({ ...req, user: { id: 8 } }, res), e => e.statusCode === 404);
});
