// Offline protocol regression tests. Never calls the real provider or uses its key.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const config = require('../config/env');
const { chatCompletionsUrl, resolveChatMode, localSystemPrompt } = require('../utils/aiConnection');
const { nuwaStreamChat } = require('../utils/nuwaClient');

test('versioned provider bases do not duplicate v1, explicit completion URLs stay intact', () => {
  assert.equal(chatCompletionsUrl('https://example.test/tokenplan/v1/'), 'https://example.test/tokenplan/v1/chat/completions');
  assert.equal(chatCompletionsUrl('https://example.test/v1'), 'https://example.test/v1/chat/completions');
  assert.equal(chatCompletionsUrl('https://example.test'), 'https://example.test/v1/chat/completions');
  assert.equal(chatCompletionsUrl('https://example.test/tokenplan/v1/chat/completions'), 'https://example.test/tokenplan/v1/chat/completions');
  assert.throws(() => chatCompletionsUrl('https://user:password@example.test'), /不含账号密码/);
});

test('explicit speed overrides guide default and local strategies are distinct', () => {
  assert.equal(resolveChatMode('speed', 'guide'), 'speed');
  assert.equal(resolveChatMode('guide', 'speed'), 'guide');
  assert.equal(resolveChatMode(undefined, 'guide'), 'guide');
  assert.notEqual(localSystemPrompt('guide'), localSystemPrompt('speed'));
  assert.match(localSystemPrompt('guide'), /不要直接报出/);
});

test('SSE handles split UTF-8 frames, unterminated final frame and awaits async persistence', async () => {
  const oldFetch = global.fetch;
  const old = { ...config.nuwa };
  try {
    config.nuwa.endpoint = 'https://offline.example/tokenplan/v1';
    config.nuwa.apiKey = 'offline-test-key';
    const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"迎角"}}]}\n\ndata: {"choices":[{"delta":{"content":"学习"}}]}');
    global.fetch = async (url, opts) => {
      assert.equal(url, 'https://offline.example/tokenplan/v1/chat/completions');
      assert.equal(JSON.parse(opts.body).model, 'test-model');
      return new Response(new ReadableStream({start(c) {
        for (let i=0; i<bytes.length; i+=7) c.enqueue(bytes.slice(i,i+7));
        c.close();
      }}));
    };
    let persisted=false; const chunks=[];
    const result=await nuwaStreamChat({messages:[{role:'user',content:'概念说明'}],model:'test-model',onChunk:c=>chunks.push(c),onDone:async()=>{await Promise.resolve();persisted=true;}});
    assert.equal(result,'迎角学习'); assert.equal(chunks.join(''),result); assert.equal(persisted,true);
  } finally { global.fetch=oldFetch; Object.assign(config.nuwa,old); }
});

test('HTTP failure does not expose upstream secrets and empty SSE is not success', async () => {
  const oldFetch=global.fetch; const old={...config.nuwa};
  try {
    config.nuwa.endpoint='https://offline.example/v1'; config.nuwa.apiKey='offline-test-key';
    global.fetch=async()=>new Response('sensitive-token-echo',{status:401});
    await assert.rejects(nuwaStreamChat({messages:[{role:'user',content:'test'}]}),e=>e.message.includes('401')&&!e.message.includes('sensitive-token'));
    global.fetch=async()=>new Response('data: [DONE]\n\n');
    let completed=false;
    await assert.rejects(nuwaStreamChat({messages:[{role:'user',content:'test'}],onDone:()=>{completed=true;}}),/未返回有效文本/);
    assert.equal(completed,false);
  } finally {global.fetch=oldFetch; Object.assign(config.nuwa,old);}
});

test('DONE completes without waiting for a provider connection that stays open; private reasoning is not output', async () => {
  const oldFetch = global.fetch; const old = { ...config.nuwa };
  let cancelled = false;
  try {
    config.nuwa.endpoint = 'https://offline.example/v1'; config.nuwa.apiKey = 'offline-test-key';
    global.fetch = async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"reasoning_content":"private hidden reasoning"}}]}\n\ndata: {"choices":[{"delta":{"content":"可展示的回答"}}]}\n\ndata: [DONE]\n\n'));
        // Deliberately do not close: provider transport may stay alive after DONE.
      }, cancel() { cancelled = true; },
    }));
    const chunks = []; let activity = 0;
    const text = await nuwaStreamChat({ messages: [{ role: 'user', content: 'test' }], signal: AbortSignal.timeout(1000), onActivity: () => activity++, onChunk: c => chunks.push(c) });
    assert.equal(text, '可展示的回答'); assert.deepEqual(chunks, ['可展示的回答']); assert.equal(activity, 1); assert.equal(cancelled, true);
  } finally { global.fetch = oldFetch; Object.assign(config.nuwa, old); }
});
