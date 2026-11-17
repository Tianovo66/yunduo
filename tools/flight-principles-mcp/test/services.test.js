import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHttpServer, openApi } from '../src/http.js';
import { processMessage } from '../src/protocol.js';
import { calculationRegistry, diagnosisRegistry } from '../src/tools.js';

const call = (name, args = {}) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
test('independent registries reject cross-service calls, including batches', () => {
  for (const [registry, forbidden, count] of [[calculationRegistry, 'diagnose_learning', 3], [diagnosisRegistry, 'calculate_mach', 1]]) {
    assert.equal(processMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, registry).result.tools.length, count);
    assert.equal(processMessage(call(forbidden), registry).error.code, -32602);
    assert.equal(processMessage([call(forbidden)], registry)[0].error.code, -32602);
    assert.equal(Object.keys(openApi(registry).paths).length, count);
  }
});
test('independent HTTP instances keep discovery and plugin dispatch isolated', async t => {
  for (const [registry, forbidden] of [[calculationRegistry, 'diagnose_learning'], [diagnosisRegistry, 'calculate_mach']]) {
    const server = createHttpServer({ registry });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeStreams(); server.closeAllConnections(); server.close(); });
    const url = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await (await fetch(url + '/health')).json()).name, registry.name);
    const response = await fetch(url + '/mcp', { method: 'POST', headers: {
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream',
    }, body: JSON.stringify(call(forbidden)) });
    assert.equal((await response.json()).error.code, -32602);
    assert.equal((await fetch(url + '/api/tools/' + forbidden, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 404);
  }
});
test('both standalone stdio entrypoints expose only their own tools', async t => {
  for (const [entry, expected] of [
    [new URL('../src/calculation-server.js', import.meta.url), ['calculate_mach', 'calculate_lift', 'calculate_stall_speed_ratio']],
    [new URL('../../learning-diagnosis-mcp/src/server.js', import.meta.url), ['diagnose_learning']],
  ]) {
    const child = spawn(process.execPath, [entry.pathname.replace(/^\/([A-Za-z]:)/, '$1')], { stdio: ['pipe', 'pipe', 'pipe'] });
    t.after(() => child.kill());
    const lines = createInterface({ input: child.stdout });
    const next = once(lines, 'line');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + '\n');
    const [line] = await next;
    assert.deepEqual(JSON.parse(line).result.tools.map(tool => tool.name), expected);
    child.stdin.end();
    await once(child, 'exit');
  }
});
