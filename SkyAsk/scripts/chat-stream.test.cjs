const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const source = fs.readFileSync(path.join(__dirname, '../src/lib/chat-stream.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const exportsObject = {};
new Function('exports', compiled)(exportsObject);
const { readChatStream } = exportsObject;
const responseCode = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/lib/chat-response.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const responseExports = {};
new Function('exports', responseCode)(responseExports);
const { applyChatEvent } = responseExports;

function response(text, step = 7) {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({ start(controller) {
    for (let i = 0; i < bytes.length; i += step) controller.enqueue(bytes.slice(i, i + step));
    controller.close();
  } }));
}

test('browser stream preserves split Chinese UTF-8 and an unterminated final event', async () => {
  const events = [];
  await readChatStream(response('data: {"type":"chunk","content":"先想一想"}\r\n\r\ndata: {"type":"done"}', 1), event => events.push(event));
  assert.equal(events[0].content, '先想一想');
  assert.deepEqual(events.map(e => e.type), ['chunk', 'done']);
});
test('truncation rejects instead of leaving the composer permanently loading', async () => {
  await assert.rejects(readChatStream(response('data: {"type":"chunk","content":"半截"}\n\n'), () => {}), /提前结束/);
  await assert.rejects(readChatStream(response(''), () => {}), /提前结束/);
});
test('error events terminate once and malformed frames do not swallow valid events', async () => {
  const events = [];
  await readChatStream(response('data: invalid\n\ndata: {"type":"error","message":"请重试"}\n\ndata: {"type":"chunk","content":"忽略"}\n\n'), e => events.push(e));
  assert.equal(events.length, 1);
  assert.equal(events[0].message, '请重试');
});
test('literal DONE is translated to completion and event handler errors propagate', async () => {
  const events = [];
  await readChatStream(response('data: [DONE]\n\n'), e => events.push(e.type));
  assert.deepEqual(events, ['done']);
  await assert.rejects(readChatStream(response('data: {"type":"chunk","content":"x"}\n\n'), () => { throw new Error('handler failure'); }), /handler failure/);
});

test('status and actual tool events survive the SSE parser; heartbeats do not become fake messages', async () => {
  const events = [];
  await readChatStream(response(': heartbeat\n\ndata: {"type":"status","stage":"connecting","message":"等待回答"}\n\ndata: {"type":"tool_result","tool":"learning_records","message":"档案读取完成"}\n\ndata: {"type":"done"}\n\n'), e => events.push(e));
  assert.equal(events.length, 3); assert.equal(events[0].stage, 'connecting'); assert.equal(events[1].tool, 'learning_records');
});
test('render state accumulates live chunks, does not duplicate done snapshot and preserves partial output on error', () => {
  let state = { content: '', isStreaming: true };
  state = applyChatEvent(state, { type: 'status', stage: 'connecting', message: '等待回答' });
  state = applyChatEvent(state, { type: 'chunk', content: '第一段' });
  assert.equal(state.content, '第一段'); assert.equal(state.isStreaming, true);
  state = applyChatEvent(state, { type: 'chunk', content: '第二段' });
  const done = applyChatEvent(state, { type: 'done', fullContent: '第一段第二段' });
  assert.equal(done.content, '第一段第二段'); assert.equal(done.isStreaming, false);
  const failed = applyChatEvent(state, { type: 'error', message: '连接中断' });
  assert.equal(failed.content, '第一段第二段'); assert.equal(failed.errorMessage, '连接中断'); assert.equal(failed.hasError, true);
  assert.equal(failed.activity[0].message, '等待回答');
});

test('tool lifecycle updates one row, preserves sources and marks an interrupted step',async()=>{
 const events=[];
 await readChatStream(response('data: '+JSON.stringify({type:'status',stage:'search',tool:'search_knowledge',message:'检索',state:'running'})+'\n\ndata: '+JSON.stringify({type:'tool_result',stage:'search',tool:'search_knowledge',message:'检索完成',state:'done',sources:['法规.md'],detail:'一段原文'})+'\n\ndata: {"type":"done"}\n\n'),e=>events.push(e));
 let state={content:'',isStreaming:true};for(const e of events)state=applyChatEvent(state,e);
 assert.equal(state.activity.length,1);assert.deepEqual(state.activity[0].sources,['法规.md']);assert.equal(state.activity[0].state,'done');
 const waiting=applyChatEvent(state,{type:'status',stage:'review',message:'审题',state:'running'});
 const failed=applyChatEvent(waiting,{type:'error',message:'审题未完成'});assert.equal(failed.activity[1].state,'error');
});
