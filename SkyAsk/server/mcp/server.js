#!/usr/bin/env node
/**
 * SkyAsk MCP server（stdio，JSON-RPC 2.0）
 *
 * 把 SkyAsk 的「云朵」工具能力以 MCP 协议暴露出来，作为赛后可移植资产：
 *   - 不依赖任何 MCP SDK，纯 Node 实现 JSON-RPC 握手与 tools/list、tools/call
 *   - 业务逻辑全部复用 services/agentTools（与女娲 HTTP 插件同一套实现）
 *   - 可被 Claude Desktop / Cursor / 自研 agent（路线 C）直接挂载，不锁死女娲
 *
 * 运行：
 *   node server/mcp/server.js
 * 配置（在 MCP 客户端配置或环境变量）：
 *   SKYASK_MCP_USER_ID   —— 仅本地受信任单用户模式的固定身份，工具不得覆盖
 *
 * 注意（MySQL 迁移后）：本进程经 RDS MySQL（连接池）读写同一份数据，
 *   与 Web 服务共享库；本地开发需先建好 SSH 隧道（见 docs/迁移_RDS_MySQL.md）。
 */

const { processMessage } = require('./common');
const localUserId = Number(process.env.SKYASK_MCP_USER_ID);
const localContext = Number.isSafeInteger(localUserId) && localUserId > 0 ? { userId: localUserId } : {};

// ------------------------------------------------------------
// JSON-RPC 2.0 over stdio
// ------------------------------------------------------------

const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

// 🔴 串行队列：processMessage 异步化后，逐行处理不能并发发起 ——
//    否则慢的工具调用会被后来者的回复抢先写出，stdout 上的响应顺序与请求顺序错位
//    （旧同步实现天然一一对应）。用 Promise 链强制按序处理、按序回复。
let chain = Promise.resolve();
function handle(raw) {
  let message;
  try {
    message = JSON.parse(raw);
  } catch (e) {
    process.stderr.write('[skyask-mcp] 解析失败: ' + e.message + '\n');
    return;
  }
  chain = chain.then(() => processMessage(message, send, localContext)).catch((e) => {
    process.stderr.write('[skyask-mcp] 处理失败: ' + (e && e.message) + '\n');
  });
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (line) handle(line);
  }
});
process.stdin.on('end', () => process.exit(0));

process.stderr.write('[skyask-mcp] 已启动（stdio）\n');
