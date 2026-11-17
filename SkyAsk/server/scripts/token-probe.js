// Explicit one-shot live request, authorized by the user. No DB or student data.
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config/env');
const { chatCompletionsUrl } = require('../utils/aiConnection');
async function main() {
  const mode = config.nuwa.defaultMode;
  const question = '请简要解释马赫数是什么，以及为什么不能直接用地速计算马赫数。';
  const endpoint = new URL(config.nuwa.endpoint);
  if (endpoint.protocol !== 'https:' || endpoint.hostname !== 'zhenze-huhehaote.cmecloud.cn') throw new Error('测试目的地与已核对接口不一致');
  // This payload contains only the public, self-authored question. Never load or
  // send local system prompts, history, database records, or learning materials.
  const messages = [{ role: 'user', content: question }];
  const started = Date.now();
  const response = await fetch(chatCompletionsUrl(config.nuwa.endpoint), {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.nuwa.apiKey}` },
    body: JSON.stringify({ model: mode === 'guide' ? config.nuwa.agentGuideId : config.nuwa.agentSpeedId,
      messages, stream: true, stream_options: { include_usage: true }, max_tokens: 2048, temperature: .3 }),
    signal: AbortSignal.timeout(90000),
  });
  if (!response.ok) { await response.body?.cancel(); throw new Error(`上游HTTP ${response.status}，未输出响应体`); }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '', reply = '', usage = null;
  function parse(line) {
    if (!line.startsWith('data:')) return;
    const text = line.slice(5).trim();
    if (!text || text === '[DONE]') return;
    let data; try { data = JSON.parse(text); } catch { return; }
    const delta = data.choices?.[0]?.delta?.content || data.choices?.[0]?.text;
    if (typeof delta === 'string') reply += delta;
    if (data.usage && typeof data.usage === 'object') {
      const u = data.usage;
      usage = Object.fromEntries(['prompt_tokens','completion_tokens','total_tokens','input_tokens','output_tokens'].filter(k => Number.isFinite(u[k])).map(k=>[k,u[k]]));
    }
  }
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    buffer += decoder.decode(part.value, { stream: true });
    if (buffer.length + reply.length > 100000) { await reader.cancel(); throw new Error('回复过长'); }
    const lines = buffer.split('\n'); buffer = lines.pop(); lines.forEach(parse);
  }
  parse(buffer);
  if (!reply.trim()) throw new Error('没有返回有效文本');
  const result = { tested_at: new Date().toISOString(), scope: '一次无历史普通教学问题，不含学生数据', mode,
    question, excluded: ['本地系统提示词','项目资料','学生记录','历史会话'], input_characters: messages.reduce((n,m)=>n+m.content.length,0), reply_characters: reply.length,
    usage, usage_source: usage && Object.keys(usage).length ? 'provider_response' : 'not_returned',
    elapsed_ms: Date.now()-started, reply };
  const output = path.resolve(__dirname, '../../output/security/token-probe.json');
  fs.mkdirSync(path.dirname(output), { recursive:true }); fs.writeFileSync(output, JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
}
main().catch(e=> { console.error(e.cause?.code || e.code || e.message); process.exitCode=1; });
