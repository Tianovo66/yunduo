import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { processMessage, rpcError } from './protocol.js';
import { createHttpServer } from './http.js';
import { legacyRegistry } from './tools.js';

export function startStdio({ registry = legacyRegistry } = {}) {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  lines.on('line', line => {
    if (!line.trim()) return;
    let output;
    try {
      if (Buffer.byteLength(line) > 64 * 1024) output = rpcError(null, -32600, 'Message too large');
      else output = processMessage(JSON.parse(line), registry);
    } catch (error) {
      output = rpcError(null, error instanceof SyntaxError ? -32700 : -32603,
        error instanceof SyntaxError ? 'Parse error' : 'Internal error');
    }
    if (output !== null) process.stdout.write(`${JSON.stringify(output)}\n`);
  });
  process.stderr.write(`${registry.title} v${registry.version}，stdio 已就绪。\n`);
}

export function startHttp({ registry = legacyRegistry, defaultPort = 3460 } = {}) {
  const host = process.env.MCP_HOST || '127.0.0.1';
  const port = Number(process.env.MCP_PORT || defaultPort);
  const token = process.env.MCP_TOKEN || '';
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('MCP_PORT 必须为1—65535的整数。');
  if (!['127.0.0.1', '::1', 'localhost'].includes(host) && token.length < 32) {
    throw new Error('非本机监听必须配置至少32字符的 MCP_TOKEN，并通过HTTPS反向代理提供公网服务。');
  }
  const allowedOrigins = (process.env.MCP_ALLOWED_ORIGINS || '').split(',').map(value => value.trim()).filter(Boolean);
  const server = createHttpServer({ token, allowedOrigins, registry });
  server.on('error', error => { process.stderr.write(`服务启动失败：${error.message}\n`); process.exitCode = 1; });
  server.listen(port, host, () => process.stderr.write(`${registry.title}已启动 http://${host}:${port}；MCP /mcp；兼容SSE /sse；插件 /openapi.json\n`));
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => { server.closeStreams(); server.close(); server.closeIdleConnections(); });
  }
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.includes('--http')) startHttp();
    else startStdio();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
