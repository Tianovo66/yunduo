import type { SseEvent } from './types';

/** Consume complete SSE frames and reject a response that ends before completion. */
export async function readChatStream(response: Response, onEvent: (event: SseEvent) => void): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('无法读取响应流');
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;

  function frame(text: string) {
    const data = text.split(/\r?\n/).filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart()).join('\n').trim();
    if (!data || finished) return;
    if (data === '[DONE]') { finished = true; onEvent({ type: 'done' }); return; }
    let json;
    try { json = JSON.parse(data); } catch { return; }
    if (!json || typeof json.type !== 'string') return;
    if (json.type === 'done' || json.type === 'error') finished = true;
    onEvent({ type: json.type, content: json.content, sessionKey: json.session_key,
      stage: json.stage, tool: json.tool,
      state: json.state, detail: json.detail, sources: json.sources, at: json.at,
      fullContent: json.full_content, message: json.message,
      tokens: json.tokens, source: json.source, contextTrimmed: json.context_trimmed });
  }

  try {
    while (!finished) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      let boundary;
      while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
        frame(buffer.slice(0, boundary.index));
        buffer = buffer.slice(boundary.index + boundary[0].length);
      }
      if (done) { if (buffer.trim()) frame(buffer); break; }
    }
    if (!finished) throw new Error('回复连接提前结束，请重试');
  } finally {
    try { await reader.cancel(); } catch { /* The network may already be closed. */ }
    reader.releaseLock();
  }
}
