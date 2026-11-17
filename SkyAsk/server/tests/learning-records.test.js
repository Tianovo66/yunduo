const test = require('node:test');
const assert = require('node:assert/strict');
const { pluginCall, readRecords, reportRecords, recordsIntent } = require('../utils/learningRecords');
const request = token => ({ user: { id: 123 }, headers: { authorization: `Bearer ${token}` } });
test('trusted login is forwarded only to pinned plugin, never model supplied identity', async () => {
  const result = await pluginCall(request('A'), '/summary', undefined, async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:3471/plugins/learning-records/summary');
    assert.equal(options.headers.Authorization, 'Bearer A');
    assert.equal(options.body, undefined); return Response.json({ is_demo: false });
  });
  assert.equal(result.is_demo, false);
  await assert.rejects(pluginCall({ user: { id: 9, service: true }, headers: { authorization: 'Bearer A' } }, '/summary'), e => e.statusCode === 401);
  await assert.rejects(pluginCall({ user: { id: 9 }, headers: {} }, '/summary'), e => e.statusCode === 401);
});
test('two simultaneous callers never share authorization or private results', async () => {
  const fetchImpl = async (_url, options) => Response.json({ caller: options.headers.Authorization });
  const [a, b] = await Promise.all([pluginCall(request('A'), '/summary', undefined, fetchImpl), pluginCall(request('B'), '/summary', undefined, fetchImpl)]);
  assert.equal(a.caller, 'Bearer A'); assert.equal(b.caller, 'Bearer B');
});
test('reports reject demo substitution, report true empty data and do not invent mastery', async () => {
  const common = { data_source: 'flyask_authenticated_api', is_demo: false };
  const fetchImpl = async url => Response.json(url.includes('/summary') ? { ...common, study_seconds: { today: 0, rolling_7_days: 0, all_time: 0 }, today_answer_attempts: 0, active_streak_days: 0 }
    : { ...common, days: 7, trend: [{ total: 0, correct: 0, accuracy_percent: null }] });
  const report = reportRecords(await readRecords(request('A'), 7, fetchImpl));
  assert.match(report, /没有作答记录/); assert.doesNotMatch(report, /正确率为0%/);
  await assert.rejects(readRecords(request('A'), 7, async () => Response.json({ ...common, is_demo: true })), e => e.statusCode === 502);
  await assert.rejects(readRecords(request('A'), 31, fetchImpl), e => e.statusCode === 400);
  assert.equal(recordsIntent('看看我的学习档案'), true);
  assert.equal(recordsIntent('帮我分析学习情况'), true);
  assert.equal(recordsIntent('升力为什么与速度平方有关'), false);
});
