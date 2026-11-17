/**
 * 配置网关的 Chat Completions 客户端（沿用nuwaClient名称保持兼容）
 *
 * 支持 SSE 流式请求；实际目标由配置决定，不代表已绑定女娲发布Agent。
 * 基于 Node.js 原生 fetch（Node 18+），无需额外依赖。
 */

const config = require('../config/env');
const logger = require('../config/logger');
const { chatCompletionsUrl } = require('./aiConnection');

/**
 * 向女娲平台发送流式对话请求
 *
 * @param {object} options
 * @param {Array<{role: string, content: string}>} options.messages - 对话消息数组
 * @param {string}  [options.model]     - 模型名称（默认由女娲平台决定）
 * @param {number}  [options.temperature=0.7] - 生成温度
 * @param {number}  [options.maxTokens=2048]  - 最大生成 token 数
 * @param {function} options.onChunk    - 每收到一个文本块时的回调 (chunk: string) => void
 * @param {function} options.onDone     - 流结束时回调 (fullText: string) => void
 * @param {function} options.onError    - 出错时回调 (err: Error) => void
 * @param {AbortSignal} [options.signal] - 用于取消请求的 AbortSignal
 * @returns {Promise<string>} 完整的回复文本
 *
 * @example
 * const text = await nuwaStreamChat({
 *   messages: [{ role: 'user', content: '你好' }],
 *   onChunk: (chunk) => res.write(chunk),
 * });
 */
async function nuwaStreamChat(options) {
  const {
    messages,
    model = 'default',
    temperature = 0.7,
    maxTokens = 2048,
    onChunk,
    onDone,
    onError,
    onUsage,
    onActivity,
    signal,
  } = options;

  // 参数校验
  if (!config.nuwa.endpoint) {
    const err = new Error('NUWA_API_ENDPOINT 未配置');
    onError?.(err);
    throw err;
  }
  if (!config.nuwa.apiKey) {
    const err = new Error('NUWA_API_KEY 未配置');
    onError?.(err);
    throw err;
  }
  if (!messages || !Array.isArray(messages) || messages.length === 0) {
    const err = new Error('messages 不能为空');
    onError?.(err);
    throw err;
  }

  const url = chatCompletionsUrl(config.nuwa.endpoint);

  const body = JSON.stringify({
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: true,
    stream_options: { include_usage: true },
  });

  let reader;
  const timeout = AbortSignal.timeout(5 * 60 * 1000);
  const abort = new AbortController();
  const cancel = () => abort.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, { once:true });
  timeout.addEventListener('abort', cancel, { once:true });
  try {
    // 🔴 等待上限兜底：此前 signal 永远无人传入 → 女娲挂起则连接永久占用。
    //    现默认 5 分钟总超时（产品拍板 2026-08-08，由 15 分钟收紧）；调用方显式传 signal 时以调用方为准。
    const effectiveSignal = abort.signal;
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.nuwa.apiKey}`,
        Accept: 'text/event-stream',
      },
      body,
      signal: effectiveSignal,
    });

    if (!response.ok) {
      // Do not log upstream bodies: gateways can echo credentials or request content.
      await response.body?.cancel().catch(() => {});
      const msg = `AI API 请求失败 [HTTP ${response.status}]`;
      logger.error({ status: response.status }, msg);
      throw new Error(msg);
    }

    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let fullText = '';
    let finished = false;
    let activitySent = false;
    function event(data) {
      let parsed;
      try { parsed = JSON.parse(data); } catch { return; }
      if (parsed.usage) onUsage?.(parsed.usage);
      // Signal actual provider activity without exposing hidden chain-of-thought.
      if (!activitySent && parsed.choices?.[0]?.delta?.reasoning_content) {
        activitySent = true; onActivity?.();
      }
      if (parsed.choices?.[0]?.finish_reason === 'length') throw new Error('AI输出达到长度限制，请缩小输入范围');
      const delta = parsed.choices?.[0]?.delta?.content || parsed.choices?.[0]?.text || '';
      if (typeof delta !== 'string' || fullText.length + delta.length > 32000) throw new Error('AI回复超过长度限制或格式异常');
      if (delta) { fullText += delta; onChunk?.(delta); }
    }

    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      if (buffer.length + value.length > 1024 * 1024 || fullText.length > 32000) {
        await reader.cancel();
        throw new Error('AI回复超过长度限制');
      }

      // 解码并按行分割
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || ''; // 保留不完整行

      for (const line of lines) {
        const trimmed = line.trim();

        // 跳过空行和注释
        if (!trimmed || trimmed.startsWith(':')) continue;

        // SSE data 行
        if (trimmed.startsWith('data:')) {
          const data = trimmed.slice(5).trim();

          // 结束标记
          if (data === '[DONE]') { finished = true; break; }

          event(data);
        }
      }
    }

    // 处理 buffer 中残留的数据
    if (!finished && buffer.trim().startsWith('data:')) {
      const data = buffer.trim().slice(5).trim();
      if (data && data !== '[DONE]') {
        event(data);
      }
    }

    if (!fullText.trim()) {
      throw new Error('AI API 未返回有效文本，请核对模型名称及接口协议');
    }

    // 🔴 必须 await：onDone 里要异步落库（MySQL 迁移后 saveAiMessage 是 Promise）。
    //    不 await 会出现「done 事件已发给前端、助手消息还没写库」的竞态，
    //    前端立刻拉历史会丢最后一条 assistant 消息。
    await onDone?.(fullText);
    return fullText;
  } catch (err) {
    if (err.name === 'AbortError') {
      const abortErr = new Error('请求已取消');
      onError?.(abortErr);
      throw abortErr;
    }
    onError?.(err);
    throw err;
  } finally {
    signal?.removeEventListener('abort', cancel);
    timeout.removeEventListener('abort', cancel);
    try { await reader?.cancel(); } catch { /* already closed or aborted */ }
    reader?.releaseLock();
  }
}

module.exports = { nuwaStreamChat };
