// Only trusted request authentication reaches this adapter. Never a model supplied identity.
const PLUGIN = 'http://127.0.0.1:3471/plugins/learning-records';
function error(status, message) { return Object.assign(new Error(message), { statusCode: status }); }
function authorization(req) {
  const value = req.headers.authorization;
  if (req.user?.service || req.authMode === 'service' || req.headers['x-skyask-service-token'] || !/^Bearer [A-Za-z0-9_.-]{1,8192}$/.test(value || '')) {
    throw error(401, '请使用当前飞问学生登录身份读取学习档案');
  }
  return value;
}
async function pluginCall(req, path, body, fetchImpl = fetch) {
  const token = authorization(req);
  let response;
  try {
    response = await fetchImpl(PLUGIN + path, { method: body ? 'POST' : 'GET', headers: { Authorization: token, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(10000) });
  } catch { throw error(503, '学习档案暂时无法读取，请稍后重试'); }
  if ([401, 403].includes(response.status)) throw error(401, '登录或档案授权已失效，请重新登录');
  if (!response.ok) throw error(response.status === 400 ? 400 : 503, '学习档案请求失败，请检查参数或稍后重试');
  let result;
  try { result = await response.json(); } catch { throw error(502, '学习档案数据格式异常'); }
  return result;
}
async function readRecords(req, days = 7, fetchImpl = fetch) {
  if (!Number.isInteger(days) || days < 1 || days > 30) throw error(400, '统计天数必须为1至30的整数');
  const [summary, trend] = await Promise.all([pluginCall(req, '/summary', undefined, fetchImpl), pluginCall(req, `/trend?days=${days}`, undefined, fetchImpl)]);
  if (summary.is_demo !== false || trend.is_demo !== false || summary.data_source !== 'flyask_authenticated_api' || trend.data_source !== 'flyask_authenticated_api') throw error(502, '未读取到真实学习档案，不能用演示数据代替');
  return { summary, trend };
}
function recordsIntent(message) {
  const text = String(message || '').replace(/\s+/g, '');
  if (/学习档案|学习记录|学习报告|学习概览|学习情况|学习进度|答题记录|答题趋势|正确率趋势|我的正确率|学了多久|学习时长/.test(text)) return true;
  return /我/.test(text) && /今天|最近|这周|本周/.test(text) && /做了几|答了几|刷了几|多少题|正确率/.test(text);
}
function reportRecords({ summary, trend }) {
  const seconds = value => `${value}秒`;
  const attempts = trend.trend.reduce((sum, day) => sum + day.total, 0), correct = trend.trend.reduce((sum, day) => sum + day.correct, 0);
  const lines = ['这是你当前飞问账号的真实学习档案：', `今日作答用时：${seconds(summary.study_seconds.today)}`, `近7日作答用时：${seconds(summary.study_seconds.rolling_7_days)}`, `累计作答用时：${seconds(summary.study_seconds.all_time)}`,
    `今日作答：${summary.today_answer_attempts}次；连续答题：${summary.active_streak_days}天。`, `近${trend.days}日：作答${attempts}次，答对${correct}次。`];
  if (attempts) lines.push(`这段时间按作答次数计算的正确率为${Math.round(correct / attempts * 100)}%。`);
  else lines.push('这段时间还没有作答记录，不能据此判断你的掌握程度或薄弱点。');
  lines.push('', '这些用时是作答上报用时，不是完整在线时长；作答次数可能包含重做。少量题目或整体正确率不能直接判断知识点掌握程度。', '来源：飞问当前登录账号的学习档案插件；未使用演示数据。');
  return lines.join('\n');
}
module.exports = { pluginCall, readRecords, recordsIntent, reportRecords };
