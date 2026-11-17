#!/usr/bin/env node
/**
 * SkyAsk MCP server（HTTP，支持两种传输，供云平台/女娲「MCP」分区接入）
 *
 *  - Legacy SSE  :  GET  /sse   → 打开服务→客户端流，返回 endpoint 事件
 *                   POST /messages?sessionId=xxx → 客户端→服务端 JSON-RPC
 *  - Streamable HTTP: POST /mcp  → 单请求/响应（Accept 含 text/event-stream 时走 SSE 流）
 *                   GET  /mcp   → 可选的服务器→客户端流（保持长连）
 *
 * 业务 layer 完全复用 ./common（= services/agentTools），零逻辑双写。
 *
 * 运行：
 *   node server/mcp/sse-server.js
 * 环境变量：
 *   SKYASK_MCP_PORT       —— 监听端口，默认 3457
 *   SKYASK_SERVICE_TOKEN  —— 共享凭证仅供非个人工具；个人工具必须使用本人JWT
 *   SKYASK_MCP_HOST       —— 默认127.0.0.1；个人工具仅接受本人JWT，不接受共享服务头选择身份
 *
 * 女娲接入：在女娲「MCP」分区填 `https://<你的公网域名>:3457/sse`（或 /mcp），
 * 共享凭证不能选择学生身份；需要个人工具的调用方须转发本人JWT。不要直接公开本地端口。
 */

const http = require('http');
const crypto = require('crypto');
const {StringDecoder}=require('node:string_decoder');
const { processMessage } = require('./common');
const studentAuth = require('../middleware/auth');

const PORT = parseInt(process.env.SKYASK_MCP_PORT, 10) || 3457;
const REQUIRED_TOKEN = process.env.SKYASK_SERVICE_TOKEN || '';
const HOST = process.env.SKYASK_MCP_HOST || '127.0.0.1';

// -------- 鉴权 --------
function serviceAuthenticated(req) {
  if (!REQUIRED_TOKEN) return false;
  const h = req.headers['authorization'] || '';
  const equal = value => typeof value === 'string' && Buffer.byteLength(value) === Buffer.byteLength(REQUIRED_TOKEN)
    && crypto.timingSafeEqual(Buffer.from(value), Buffer.from(REQUIRED_TOKEN));
  if (h.startsWith('Bearer ') && equal(h.slice(7))) return true;
  if (equal(req.headers['x-skyask-service-token'])) return true;
  return false;
}
async function requestContext(req) {
  if (serviceAuthenticated(req)) return { key: 'service' };
  let error;
  const rejected = { status() { return this; }, json() { return this; } };
  await studentAuth(req, rejected, e => { error = e; });
  if (error) throw error;
  return req.user?.id ? { key: `student:${req.user.id}`, userId: req.user.id } : null;
}

// No wildcard origin. Browser access requires an explicitly configured reverse proxy.
const CORS_HEADERS = {
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Skyask-Service-Token,Accept',
};

function sseFrame(obj) {
  return `event: message\ndata: ${JSON.stringify(obj)}\n\n`;
}

// 会话表：sessionId -> SSE 响应对象（仅供 Legacy SSE 的 /messages 回写）
const sessions = new Map();

// -------- 请求体读取 --------
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '',bytes=0,oversized=false;const decoder=new StringDecoder('utf8');
    req.on('data', c => { bytes+=c.length;if(bytes>65536){if(!oversized)reject(new Error('请求体超过限制'));oversized=true;body='';return;}if(!oversized)body+=decoder.write(c); });
    req.on('end', () => {
      if(oversized)return;
      body+=decoder.end();
      if (!body) return resolve(null);
      try {
        resolve(JSON.parse(body));
      } catch (e) {
        reject(new Error('请求体不是合法 JSON'));
      }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  let context;

  // 预检
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    return res.end();
  }

  // 鉴权（除健康检查外）
  if (path !== '/') {
    try { context = await requestContext(req); }
    catch { res.writeHead(503, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'authentication_unavailable' })); }
    if (!context) {
      res.writeHead(401, { 'Content-Type': 'application/json', ...CORS_HEADERS });
      return res.end(JSON.stringify({ error: 'unauthorized' }));
    }
  }

  // 健康检查
  if (req.method === 'GET' && path === '/') {
    res.writeHead(200, { 'Content-Type': 'application/json', ...CORS_HEADERS });
    return res.end(JSON.stringify({ name: 'skyask-mcp', transport: ['sse', 'streamable-http'], status: 'ok' }));
  }

  // ===== Legacy SSE 传输 =====
  if (req.method === 'GET' && path === '/sse') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      ...CORS_HEADERS,
    });
    const sessionId = crypto.randomUUID();
    sessions.set(sessionId, { res, owner: context.key });
    // 告诉客户端把后续 JSON-RPC POST 到哪
    res.write(`event: endpoint\ndata: /messages?sessionId=${sessionId}\n\n`);
    req.on('close', () => sessions.delete(sessionId));
    return;
  }

  if (req.method === 'POST' && path === '/messages') {
    const sessionId = url.searchParams.get('sessionId');
    const sess = sessions.get(sessionId);
    if (!sess || sess.owner !== context.key) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'session_not_owned' }));
    }
    let msg;
    try {
      msg = await readBody(req);
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json', ...CORS_HEADERS });
      return res.end(JSON.stringify({ error: e.message }));
    }
    // 回写走 SSE 流（若存在），否则直接 202。
    // processMessage 异步化后必须 await：回复写入 SSE 流前不能先结束 POST 响应
    await processMessage(msg, (reply) => {
      if (sess) sess.res.write(sseFrame(reply));
    }, context);
    res.writeHead(202, CORS_HEADERS);
    return res.end();
  }

  // ===== Streamable HTTP 传输 =====
  if (req.method === 'POST' && path === '/mcp') {
    let msg;
    try {
      msg = await readBody(req);
    } catch (e) {
      res.writeHead(400, { 'Content-Type': 'application/json', ...CORS_HEADERS });
      return res.end(JSON.stringify({ error: e.message }));
    }
    const wantSse = (req.headers['accept'] || '').includes('text/event-stream');
    // 🔴 迁移修正：processMessage 现在是异步的，"写完即结束"必须等 await 之后再判断，
    //    否则会在回复写入前抢先 res.end()（并对已发送的响应再 writeHead 抛
    //    ERR_HTTP_HEADERS_SENT）。头信息也推迟到真正有回复时再写。
    if (wantSse) {
      const replied = await processMessage(msg, (reply) => {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', ...CORS_HEADERS });
        res.write(sseFrame(reply));
      }, context);
      if (replied) res.end(); // 单条请求只产生一条回复，写完即结束流
      else { res.writeHead(202, CORS_HEADERS); res.end(); } // 通知类，无回复
    } else {
      const replied = await processMessage(msg, (reply) => {
        res.writeHead(200, { 'Content-Type': 'application/json', ...CORS_HEADERS });
        res.end(JSON.stringify(reply));
      }, context);
      if (!replied) { res.writeHead(202, CORS_HEADERS); res.end(); } // 通知类
    }
    return;
  }

  if (req.method === 'GET' && path === '/mcp') {
    // 可选的服务器→客户端流（本服务不主动推送，保持长连以备扩展）
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      ...CORS_HEADERS,
    });
    res.write(': connected\n\n');
    req.on('close', () => {});
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json', ...CORS_HEADERS });
  res.end(JSON.stringify({ error: 'not found' }));
});

server.requestTimeout = 15000;
server.headersTimeout = 15000;
server.listen(PORT, HOST, () => {
  console.log(`[skyask-mcp] HTTP server 已启动：http://${HOST}:${PORT}`);
  console.log(`[skyask-mcp] 传输：GET /sse + POST /messages  (Legacy SSE)`);
  console.log(`[skyask-mcp]       POST /mcp  (Streamable HTTP)`);
  console.log('[skyask-mcp] 个人工具仅接受本人身份；共享服务令牌不能选择学生');
});

module.exports = server;
