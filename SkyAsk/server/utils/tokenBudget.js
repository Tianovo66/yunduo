function inputUpperBound(messages) {
  return messages.reduce((n,m) => n + Buffer.byteLength(m.content, 'utf8') + 32, 16);
}
function prepareRequest(messages, remaining, maxOutput = 2048, maxInput = 12000) {
  const copy = messages.map(m=>({ ...m }));
  const output = Math.min(maxOutput, Math.floor(remaining / 2));
  if (output < 128) throw Object.assign(new Error('今日剩余额度不足以生成回复，北京时间零点恢复'), { statusCode:429 });
  const inputLimit = Math.min(maxInput, remaining-output);
  let trimmed = false;
  while (inputUpperBound(copy) > inputLimit && copy.length > 2) {
    copy.splice(1,1); trimmed = true;
  }
  while (copy.length > 2 && copy[1].role === 'assistant') { copy.splice(1,1); trimmed = true; }
  if (inputUpperBound(copy) > inputLimit) throw Object.assign(new Error('当前问题或上下文超出剩余免费额度，请缩短问题或明天再试'), { statusCode:429 });
  return { messages:copy, maxTokens:output, reserved:inputUpperBound(copy)+output, contextTrimmed:trimmed };
}
function providerTokens(usage) {
  if (!usage || typeof usage !== 'object') return null;
  const total = usage.total_tokens;
  const input = usage.prompt_tokens ?? usage.input_tokens;
  const output = usage.completion_tokens ?? usage.output_tokens;
  if (Number.isSafeInteger(total) && total > 0 && total <= 10000000) return total;
  if (Number.isSafeInteger(input) && input >= 0 && Number.isSafeInteger(output) && output >= 0 && input+output > 0 && input+output <= 10000000) return input+output;
  return null;
}
module.exports = { inputUpperBound, prepareRequest, providerTokens };
