import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { createHttpServer, openApi } from '../src/http.js';
import { processMessage } from '../src/protocol.js';

const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: {
  protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'integration-test', version: '1' } } };
const call = { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'calculate_mach', arguments: {
  true_airspeed: 900, airspeed_unit: 'km/h', speed_of_sound: 295, sound_speed_unit: 'm/s' } } };
const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' };

async function service(t, options = {}) {
  const server = createHttpServer(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeStreams();
    const stopped = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await stopped;
  });
  return `http://127.0.0.1:${server.address().port}`;
}
async function post(base, body, extraHeaders = {}, path = '/mcp') {
  return fetch(base + path, { method: 'POST', headers: { ...headers, ...extraHeaders }, body: JSON.stringify(body) });
}

test('protocol negotiation, tool list, tool errors and JSON-RPC validation', () => {
  const initialized = processMessage({ ...init, params: { ...init.params, protocolVersion: 'future-version' } });
  assert.equal(initialized.result.protocolVersion, '2025-03-26');
  assert.equal(processMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).result.tools.length, 4);
  assert.equal(processMessage(call).result.isError, false);
  assert.equal(processMessage({ ...call, params: { name: 'calculate_mach', arguments: {} } }).result.isError, true);
  assert.equal(processMessage({ ...call, params: { name: 'not_a_tool' } }).error.code, -32602);
  assert.equal(processMessage({ jsonrpc: '2.0', id: 1, method: 'unknown' }).error.code, -32601);
  assert.equal(processMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }).error.code, -32602);
  assert.equal(processMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  for (const invalid of [null, 1, {}, [], { jsonrpc: '1.0', id: 1, method: 'ping' }]) {
    assert.equal(processMessage(invalid).error.code, -32600);
  }
  assert.equal(processMessage([[call]])[0].error.code, -32600);
});

test('real Streamable HTTP initialize → initialized → list → call', async t => {
  const base = await service(t);
  assert.equal((await (await post(base, init)).json()).result.serverInfo.name, 'yun-duo-flight-principles');
  const notification = await post(base, { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(notification.status, 202);
  assert.equal(await notification.text(), '');
  const list = await (await post(base, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json();
  assert.deepEqual(list.result.tools.map(tool => tool.name), ['diagnose_learning', 'calculate_mach', 'calculate_lift', 'calculate_stall_speed_ratio']);
  const diagnosis = await (await post(base, { ...call, params: { name: 'diagnose_learning', arguments: {
    topics: [{ topic_id: 'mach', topic_name: '马赫数', attempted: 10, correct: 3 }], practice_budget: 5,
  } } })).json();
  assert.equal(JSON.parse(diagnosis.result.content[0].text).topics[0].status, 'needs_support');
  const output = await (await post(base, call)).json();
  assert.equal(JSON.parse(output.result.content[0].text).result.value, 250 / 295);
  assert.equal((await fetch(base + '/mcp')).status, 405);
});

test('HTTP authentication, origin validation and transport headers', async t => {
  const base = await service(t, { token: 'test-secret', allowedOrigins: ['https://trusted.example'] });
  assert.equal((await fetch(base + '/health')).status, 200);
  assert.equal((await post(base, init)).status, 401);
  assert.equal((await post(base, init, { Authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await post(base, init, { Authorization: 'Bearer test-secret', Origin: 'https://evil.example' })).status, 403);
  const ok = await post(base, init, { Authorization: 'Bearer test-secret', Origin: 'https://trusted.example' });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://trusted.example');
  assert.equal((await post(base, init, { 'X-Skyask-Service-Token': 'test-secret' })).status, 200);
  assert.equal((await post(base, init, { Authorization: 'Bearer test-secret', Accept: 'application/json' })).status, 406);
  assert.equal((await post(base, init, { Authorization: 'Bearer test-secret', 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post(base, init, { Authorization: 'Bearer test-secret', 'MCP-Protocol-Version': 'wrong' })).status, 200);
  assert.equal((await post(base, call, { Authorization: 'Bearer test-secret', 'MCP-Protocol-Version': 'wrong' })).status, 400);
});

test('malformed JSON, batch requests, all notifications and body size', async t => {
  const base = await service(t);
  const invalid = await fetch(base + '/mcp', { method: 'POST', headers, body: '{' });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, -32700);
  const batch = await (await post(base, [init, { jsonrpc: '2.0', method: 'notifications/initialized' }, call])).json();
  assert.equal(batch.length, 2);
  assert.equal(batch[1].id, 3);
  assert.equal((await post(base, [{ jsonrpc: '2.0', method: 'notifications/initialized' }])).status, 202);
  assert.equal((await post(base, { payload: 'x'.repeat(70 * 1024) })).status, 413);
});

test('HTTP plugin fallback reuses calculation; OpenAPI describes same four tools', async t => {
  const base = await service(t);
  const output = await (await post(base, call.params.arguments, {}, '/api/tools/calculate_mach')).json();
  assert.deepEqual(output, JSON.parse(processMessage(call).result.content[0].text));
  assert.equal((await post(base, {}, {}, '/api/tools/calculate_mach')).status, 422);
  assert.equal((await post(base, {}, {}, '/api/tools/unknown')).status, 404);
  const document = await (await fetch(base + '/openapi.json')).json();
  assert.deepEqual(document, openApi());
  assert.equal(Object.keys(document.paths).length, 4);
});

test('legacy SSE delivers initialize and tool call on the correct connection', async t => {
  const base = await service(t);
  const abort = new AbortController();
  t.after(() => abort.abort());
  const stream = await fetch(base + '/sse', { signal: abort.signal });
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  async function frame() {
    while (!buffer.includes('\n\n')) {
      const part = await reader.read();
      if (part.done) throw new Error('SSE stream ended early');
      buffer += decoder.decode(part.value, { stream: true });
    }
    const index = buffer.indexOf('\n\n');
    const text = buffer.slice(0, index);
    buffer = buffer.slice(index + 2);
    return text;
  }
  const endpoint = (await frame()).split('data: ')[1];
  assert.match(endpoint, /^\/messages\?sessionId=/);
  assert.equal((await post(base, { ...init, params: { ...init.params, protocolVersion: '2024-11-05' } }, {}, endpoint)).status, 202);
  assert.equal(JSON.parse((await frame()).split('data: ')[1]).result.protocolVersion, '2024-11-05');
  assert.equal((await post(base, call, {}, endpoint)).status, 202);
  assert.equal(JSON.parse((await frame()).split('data: ')[1]).result.isError, false);
  assert.equal((await post(base, init, {}, '/messages?sessionId=invalid')).status, 404);
  await reader.cancel();
});

test('real stdio process returns only protocol JSON on stdout', { timeout: 5000 }, async t => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], { stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  const lines = createInterface({ input: child.stdout });
  const outputs = [];
  lines.on('line', line => outputs.push(JSON.parse(line)));
  const stopped = once(child, 'exit');
  child.stdin.end([JSON.stringify(init), JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }), JSON.stringify(call), '{'].join('\n') + '\n');
  const [code] = await stopped;
  assert.equal(code, 0);
  assert.equal(outputs.length, 3);
  assert.equal(outputs[0].result.protocolVersion, '2025-03-26');
  assert.equal(outputs[1].result.isError, false);
  assert.equal(outputs[2].error.code, -32700);
});

test('public listening refuses missing authentication before binding', async () => {
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url)), '--http'],
    { env: { ...process.env, MCP_HOST: '0.0.0.0', MCP_TOKEN: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  const [code] = await once(child, 'exit');
  assert.equal(code, 1);
});
