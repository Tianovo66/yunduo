import http from 'node:http';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { processMessage, rpcError, httpVersions } from './protocol.js';
import { legacyRegistry } from './tools.js';

const MAX_BODY = 64 * 1024;
export function openApi(registry = legacyRegistry) {
  return { openapi: '3.1.0', info: { title: registry.title, version: registry.version },
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
    security: [{ bearerAuth: [] }],
    paths: Object.fromEntries(registry.tools.map(tool => [`/api/tools/${tool.name}`, { post: {
      operationId: tool.name, summary: tool.description,
      requestBody: { required: true, content: { 'application/json': { schema: tool.inputSchema } } },
      responses: { 200: { description: '计算结果、公式、单位与假设' },
        422: { description: '参数缺失或不适用，应向用户询问' }, 401: { description: '凭据无效' } },
    } }])) };
}

function reply(res, status, value, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', ...extraHeaders });
  res.end(value === undefined ? undefined : JSON.stringify(value));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let tooLarge = false;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) {
        tooLarge = true;
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
    });
    req.on('error', reject);
    req.on('aborted', () => reject(new Error('Request aborted')));
  });
}

function equalToken(actual, expected) {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createHttpServer({ token = '', allowedOrigins = [], registry = legacyRegistry } = {}) {
  const sessions = new Map();
  const server = http.createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      const origin = req.headers.origin;
      if (origin && !allowedOrigins.includes(origin)) return reply(res, 403, { error: 'Origin not allowed' });
      if (origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
      }
      if (req.method === 'OPTIONS') {
        return reply(res, 204, undefined, { 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, X-Skyask-Service-Token, MCP-Protocol-Version' });
      }
      if (req.method === 'GET' && path === '/health') {
        return reply(res, 200, { status: 'ok', name: registry.name, version: registry.version, tools: registry.tools.length });
      }
      const supplied = req.headers.authorization?.startsWith('Bearer ')
        ? req.headers.authorization.slice(7) : req.headers['x-skyask-service-token'] || '';
      if (token && !equalToken(supplied, token)) return reply(res, 401, { error: 'Unauthorized' });
      if (req.method === 'GET' && path === '/openapi.json') return reply(res, 200, openApi(registry));
      if (req.method === 'GET' && path === '/sse') {
        if (sessions.size >= 100) return reply(res, 503, { error: 'Too many SSE connections' });
        const id = randomUUID();
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive' });
        sessions.set(id, res);
        res.write(`event: endpoint\ndata: /messages?sessionId=${id}\n\n`);
        const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);
        heartbeat.unref();
        res.on('close', () => { clearInterval(heartbeat); sessions.delete(id); });
        return;
      }
      if (path === '/mcp' && req.method !== 'POST') return reply(res, 405, { error: 'Only POST is supported; no server-initiated stream' }, { Allow: 'POST' });
      const pluginName = path.startsWith('/api/tools/') ? path.slice('/api/tools/'.length) : null;
      if (req.method !== 'POST' || (!pluginName && path !== '/mcp' && path !== '/messages')) return reply(res, 404, { error: 'Not found' });
      if (!req.headers['content-type']?.toLowerCase().startsWith('application/json')) return reply(res, 415, { error: 'Content-Type must be application/json' });
      if (path === '/mcp') {
        const accept = req.headers.accept || '';
        if (!accept.includes('application/json') || !accept.includes('text/event-stream')) {
          return reply(res, 406, { error: 'Accept must include application/json and text/event-stream' });
        }
      }
      let destination;
      if (path === '/messages') {
        const id = new URL(req.url, 'http://localhost').searchParams.get('sessionId');
        destination = sessions.get(id);
        if (!destination || destination.destroyed) return reply(res, 404, { error: 'SSE session not found; reconnect /sse' });
      }
      let body;
      try { body = await readBody(req); }
      catch (error) { return reply(res, error.status || 400,
        pluginName ? { error: error.message } : rpcError(null, error.status === 413 ? -32600 : -32700, error.message)); }
      if(path === '/mcp') {
        const version=req.headers['mcp-protocol-version'];
        // The initialize body negotiates the version. A client may send its
        // preferred header on that first request; do not reject it prematurely.
        if(body?.method!=='initialize' && version && !httpVersions.includes(version))return reply(res,400,{error:'Unsupported HTTP protocol version; negotiate with initialize',supported_versions:httpVersions});
        const newerBatch=Array.isArray(body) && (['2025-06-18','2025-11-25'].includes(version) || body.some(v=>v?.method==='initialize' && ['2025-06-18','2025-11-25'].includes(v.params?.protocolVersion)));
        if(newerBatch)return reply(res,400,rpcError(null,-32600,'Batch requests are not supported by this protocol revision'));
      }
      if (pluginName) {
        const output = registry.callTool(pluginName, body);
        if (output.unknownTool) return reply(res, 404, { error: 'Unknown tool' });
        return reply(res, output.isError ? 422 : 200, JSON.parse(output.content[0].text));
      }
      const output = processMessage(body, registry, path === '/mcp' ? httpVersions : undefined);
      if (destination) {
        if (output !== null) destination.write(`event: message\ndata: ${JSON.stringify(output)}\n\n`);
        return reply(res, 202);
      }
      return reply(res, output === null ? 202 : 200, output === null ? undefined : output);
    } catch {
      if (!res.headersSent) reply(res, 500, { error: 'Internal error' });
      else res.end();
    }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  server.on('close', () => { for (const response of sessions.values()) response.end(); sessions.clear(); });
  server.closeStreams = () => { for (const response of sessions.values()) response.end(); sessions.clear(); };
  return server;
}
