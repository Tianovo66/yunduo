const { fail } = require('./selfChecks');
const BASE = 'http://127.0.0.1:3472/plugins/original-practice';
async function call(path, body, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(8000) });
  } catch { throw fail(503, '自测出题服务暂不可用，请稍后重试'); }
  if (!response.ok) throw fail(response.status === 410 ? 410 : 503, response.status === 410 ? '题目已过期，请重新出题' : '自测工具暂不可用，请稍后重试');
  try { return await response.json(); } catch { throw fail(502, '自测工具响应格式异常'); }
}
module.exports = { question: body => call('/question', body), grade: body => call('/grade', body), call };
