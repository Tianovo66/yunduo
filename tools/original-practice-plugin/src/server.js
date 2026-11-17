import http from 'node:http';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPractice, PracticeError, topics } from './practice.js';
import { openApi } from './schema.js';
import { aviationOpenApi } from './aviation-schema.js';
import { createAviation } from './aviation.js';
const prefix = '/plugins/original-practice';
function reply(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(value));
}
export function createServer({ key, now, base = 'https://flyaskagent.cn', allowedOrigins = [base], aviation } = {}) {
  const practice = createPractice({ key, now });
  const server = http.createServer(async (req, res) => {
    try {
      if (req.headers.origin && !allowedOrigins.includes(req.headers.origin)) return reply(res, 403, { error: 'origin_not_allowed' });
      const url = new URL(req.url, 'http://localhost');
      if (url.search || req.headers['x-skyask-service-token']) throw new PracticeError('不接受查询参数、userId或服务凭据。');
      if (req.method === 'GET' && url.pathname === '/health') return reply(res, 200, { status: 'ok', name: 'flyask-original-practice-plugin', version: '2.0.0', aviation_enabled: Boolean(aviation) });
      const route = url.pathname.startsWith(prefix + '/') ? url.pathname.slice(prefix.length) : '';
      if (route === '/aviation/openapi.json' && req.method === 'GET') return reply(res, 200, aviationOpenApi(base));
      const aviationMethod = { '/aviation/catalog': 'catalog', '/aviation/start': 'start', '/aviation/respond': 'respond', '/aviation/status': 'status', '/aviation/assess': 'assess' }[route];
      if (aviationMethod) {
        if (req.method !== (aviationMethod === 'catalog' ? 'GET' : 'POST')) return reply(res, 405, { error: 'method_not_allowed' });
        if (!aviation) throw new PracticeError('多题型学习服务未启用，不能将旧数值服务当成完整能力。', 503);
        if (aviationMethod === 'catalog') return reply(res, 200, aviation.catalog());
      }
      if (!aviationMethod && !['/catalog', '/question', '/grade', '/openapi.json'].includes(route)) return reply(res, 404, { error: 'not_found' });
      const method = aviationMethod || ['/question', '/grade'].includes(route) ? 'POST' : 'GET';
      if (req.method !== method) return reply(res, 405, { error: 'method_not_allowed' });
      if (route === '/openapi.json') return reply(res, 200, openApi(base));
      if (route === '/catalog') return reply(res, 200, { topics, content_origin: 'flyask_original_parameterized_v1', record_saved: false, purpose: '教学自测，不用于考试、积分、机型性能或真实飞行决策。' });
      if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply(res, 415, { error: 'json_required' });
      let bytes = 0, chunks = [];
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > (aviationMethod ? 196608 : 8192)) { reply(res, 413, { error: 'payload_too_large' }); req.resume(); return; }
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new PracticeError('需要合法的JSON对象。'); }
      return reply(res, 200, aviationMethod ? await aviation[aviationMethod](input) : route === '/question' ? practice.question(input) : practice.grade(input));
    } catch (error) {
      if (!res.headersSent) reply(res, error instanceof PracticeError ? error.status : 500,
        { error: error instanceof PracticeError ? 'invalid_practice_request' : 'practice_unavailable',
          message: error instanceof PracticeError ? error.message : '练习服务暂不可用。' });
    }
  });
  server.requestTimeout = 10000; server.headersTimeout = 10000;
  return server;
}
if (process.argv[1] && realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  // Stable server-only key: never include in archives, OpenAPI or logs.
  const keyPath = process.env.PRACTICE_KEY_FILE || (process.env.CREDENTIALS_DIRECTORY && resolve(process.env.CREDENTIALS_DIRECTORY, 'practice-key'));
  if (!keyPath) throw new Error('Private practice key file is not configured');
  const key = Buffer.from(readFileSync(keyPath, 'utf8').trim(), 'hex');
  const base = process.env.PLUGIN_PUBLIC_BASE || 'https://flyaskagent.cn';
  const port = Number(process.env.PLUGIN_PORT || 3472);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
  const aviation = process.env.PRACTICE_STATE_DIRECTORY ? createAviation({ key, stateDirectory: process.env.PRACTICE_STATE_DIRECTORY }) : undefined;
  const server = createServer({ key, base, aviation, allowedOrigins: [base, 'https://120.26.122.250'] });
  server.listen(port, '127.0.0.1', () => process.stderr.write(`Original practice plugin listening on loopback:${port}\n`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { server.close(); server.closeIdleConnections(); });
}
