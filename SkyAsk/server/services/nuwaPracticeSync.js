const { fail } = require('./learningEvidence');

function createNuwaPracticeVerifier({
  endpoint = process.env.FLYASK_ORIGINAL_PRACTICE_URL || 'http://127.0.0.1:3472/plugins/original-practice/aviation/status',
  fetchImpl = fetch,
} = {}) {
  let url;
  try { url = new URL(endpoint); } catch { throw new Error('女娲练习核验地址无效'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.pathname !== '/plugins/original-practice/aviation/status'
    || url.username || url.password || url.search || url.hash) throw new Error('女娲练习核验只允许固定本机原创练习服务');
  return {
    async status(exerciseToken) {
      if (typeof exerciseToken !== 'string' || !/^[a-f0-9]{48}\.[A-Za-z0-9_-]{43}$/.test(exerciseToken)) throw fail(400, '练习标识格式无效');
      let response;
      try {
        response = await fetchImpl(url.toString(), { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ exercise_token: exerciseToken }), redirect: 'error', signal: AbortSignal.timeout(10000) });
      } catch { throw fail(503, '女娲练习核验服务暂不可用'); }
      let value;
      try { value = await response.json(); } catch { throw fail(502, '女娲练习核验结果格式异常'); }
      if (!response.ok) throw fail([400, 409, 410, 422].includes(response.status) ? response.status : 503,
        response.status === 410 ? '练习已过期，不能写入个人证据' : '女娲练习未通过服务端核验');
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw fail(502, '女娲练习核验结果缺失');
      return value;
    },
  };
}

module.exports = { createNuwaPracticeVerifier };
