import { legacyRegistry } from './tools.js';

// Basic synchronous tools use no newer optional capabilities. Retain the legacy
// stdio/SSE revision, while Streamable HTTP negotiates only HTTP-era revisions.
export const httpVersions = ['2025-03-26', '2025-06-18', '2025-11-25'];
const versions = [...httpVersions, '2024-11-05'];
export const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

export function processMessage(message, registry = legacyRegistry, supportedVersions = versions) {
  if (Array.isArray(message)) {
    if (!message.length) return rpcError(null, -32600, 'Invalid Request');
    const replies = message.map(item => Array.isArray(item) ? rpcError(null, -32600, 'Invalid Request') : processMessage(item, registry, supportedVersions)).filter(reply => reply !== null);
    return replies.length ? replies : null;
  }
  const isObject = message !== null && typeof message === 'object';
  const hasId = isObject && Object.hasOwn(message, 'id');
  const idValid = hasId && (typeof message.id === 'string' || (typeof message.id === 'number' && Number.isFinite(message.id)));
  const id = idValid ? message.id : null;
  if (!isObject || message.jsonrpc !== '2.0' || typeof message.method !== 'string' || (hasId && !idValid) ||
      (message.params !== undefined && (!message.params || typeof message.params !== 'object' || Array.isArray(message.params)))) {
    return rpcError(id, -32600, 'Invalid Request');
  }
  // Notifications have no response. This server never initiates client requests.
  if (!hasId) return null;
  const params = message.params || {};
  let result;
  switch (message.method) {
    case 'initialize':
      if (typeof params.protocolVersion !== 'string' || !params.clientInfo ||
          typeof params.clientInfo.name !== 'string' || typeof params.clientInfo.version !== 'string' ||
          typeof params.capabilities !== 'object' || !params.capabilities || Array.isArray(params.capabilities)) {
        return rpcError(id, -32602, 'initialize requires protocolVersion, clientInfo and capabilities');
      }
      result = { protocolVersion: supportedVersions.includes(params.protocolVersion) ? params.protocolVersion : supportedVersions[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: registry.name, version: registry.version },
        instructions: registry.instructions };
      break;
    case 'ping': result = {}; break;
    case 'tools/list':
      if (params.cursor !== undefined) return rpcError(id, -32602, 'No pagination cursor is supported');
      result = { tools: registry.tools }; break;
    case 'tools/call':
      if (typeof params.name !== 'string') return rpcError(id, -32602, 'Tool name is required');
      result = registry.callTool(params.name, params.arguments ?? {});
      if (result.unknownTool) return rpcError(id, -32602, 'Unknown tool');
      break;
    default: return rpcError(id, -32601, 'Method not found');
  }
  return { jsonrpc: '2.0', id, result };
}
