import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { realpathSync } from 'node:fs';
import { createGrants } from './grants.js';

const prefix = '/plugins/learning-records';
const demo = { data_source: 'synthetic_demo', is_demo: true, timezone: 'Asia/Shanghai',
  study_seconds: { today: 600, rolling_7_days: 1800, all_time: 3600 },
  today_answer_attempts: 5, active_streak_days: 2,
  limitations: ['明确标注的合成演示，未读取任何学生账号。'] };

export { openApi } from './schema.js';
import { openApi } from './schema.js';

function reply(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(payload));
}
function count(value) {
  const n = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n < 0) throw new Error('Invalid upstream metric');
  return n;
}

export function createServer({ upstream = 'http://127.0.0.1:8080', fetchImpl = fetch,
  publicBase = 'https://flyaskagent.cn', allowedOrigins = [], now = Date.now } = {}) {
  const grants = createGrants({ now });
  const origin = new URL(upstream);
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) {
    throw new Error('Upstream must be the fixed loopback FlyAsk backend');
  }
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.headers.origin && !allowedOrigins.includes(req.headers.origin)) return reply(res, 403, { error: 'origin_not_allowed' });
      if (url.pathname === '/health' && req.method === 'GET') return reply(res, 200, { status: 'ok', name: 'flyask-learning-records-plugin', version: '2.0.0' });
      const route = url.pathname.slice(prefix.length);
      const postRoutes = ['/grant', '/revoke', '/granted-summary', '/granted-trend'];
      if (!url.pathname.startsWith(prefix + '/') || !['/summary', '/trend', '/demo', '/openapi.json', '/openapi-demo.json', '/openapi-nuwa.json', ...postRoutes].includes(route)) return reply(res, 404, { error: 'not_found' });
      if (req.method !== (postRoutes.includes(route) ? 'POST' : 'GET')) return reply(res, 405, { error: 'method_not_allowed' });
      const allowed = route === '/trend' ? ['days'] : [];
      if ([...url.searchParams.keys()].some(key => !allowed.includes(key)) || url.searchParams.getAll('days').length > 1 || req.headers['x-skyask-service-token']) {
        return reply(res, 400, { error: 'unsupported_parameter', message: '不能传入userId、服务凭据或其他身份选择参数。' });
      }
      if (route.startsWith('/openapi')) return reply(res, 200, openApi(publicBase, route === '/openapi-demo.json' ? 'demo' : route === '/openapi-nuwa.json' ? 'nuwa' : 'full'));
      if (route === '/demo') return reply(res, 200, demo);
      let body = {};
      if (postRoutes.includes(route)) {
        if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return reply(res, 415, { error: 'json_required' });
        const chunks = []; let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 4096) { reply(res, 413, { error: 'payload_too_large' }); req.resume(); return; }
          chunks.push(chunk);
        }
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reply(res, 400, { error: 'invalid_json' }); }
        const keys = route === '/grant' ? ['consent'] : route === '/granted-trend' ? ['learning_code', 'days'] : ['learning_code'];
        if (!body || Array.isArray(body) || typeof body !== 'object' || Object.keys(body).some(key => !keys.includes(key))) return reply(res, 400, { error: 'unsupported_parameter' });
      }
      if (route === '/revoke') { grants.revoke(body.learning_code); return reply(res, 200, { revoked: true }); }
      const daysText = String(route === '/granted-trend' ? body.days ?? 7 : url.searchParams.get('days') ?? '7');
      if (!/^\d{1,2}$/.test(daysText) || Number(daysText) < 1 || Number(daysText) > 30) return reply(res, 400, { error: 'invalid_days' });
      const delegated = route === '/granted-summary' || route === '/granted-trend';
      const authorization = delegated ? grants.resolve(body.learning_code) : req.headers.authorization;
      if (delegated && !authorization) return reply(res, 401, { error: 'learning_authorization_required', message: '请在飞问登录后，通过云朵页面的女娲授权入口获取新的只读授权码。' });
      if (route === '/grant' && body.consent !== true) return reply(res, 400, { error: 'explicit_consent_required' });
      // Only forward a bearer header; never a userId or the legacy service credential.
      if (typeof authorization !== 'string' || !/^Bearer [A-Za-z0-9_.-]{1,8192}$/.test(authorization)) return reply(res, 401, { error: 'login_required' });
      const summaryRoute = ['/summary', '/grant', '/granted-summary'].includes(route);
      const target = summaryRoute ? '/api/v1/stats/mine' : `/api/v1/stats/trend?days=${Number(daysText)}`;
      let response;
      try {
        response = await fetchImpl(origin.origin + target, { headers: { Authorization: authorization, Accept: 'application/json' },
          redirect: 'error', signal: AbortSignal.timeout(8000) });
      } catch { return reply(res, 503, { error: 'learning_service_unavailable' }); }
      if ([401, 403].includes(response.status)) { if (delegated) grants.revoke(body.learning_code); return reply(res, response.status, { error: 'login_required' }); }
      if (!response.ok) return reply(res, 503, { error: 'learning_service_unavailable' });
      const envelope = await response.json();
      if (envelope.code !== 0 || !envelope.data) throw new Error('Invalid upstream envelope');
      const data = envelope.data;
      const common = { data_source: 'flyask_authenticated_api', is_demo: false, timezone: 'Asia/Shanghai' };
      if (route === '/grant') {
        for (const metric of ['today', 'week', 'total', 'todayCount', 'streak']) count(data[metric]);
        const grant = grants.issue(authorization);
        return grant ? reply(res, 200, grant) : reply(res, 503, { error: 'authorization_capacity_reached' });
      }
      if (summaryRoute) return reply(res, 200, { ...common,
        study_seconds: { today: count(data.today), rolling_7_days: count(data.week), all_time: count(data.total) },
        today_answer_attempts: count(data.todayCount), active_streak_days: count(data.streak),
        limitations: ['时长来自作答上报用时，不表示完整在线时长；连续活跃按答题日期统计。', '只统计作答次数，可能含重做，不能转换为首次作答知识点诊断样本。'] });
      if (!Array.isArray(data) || data.length > 30) throw new Error('Invalid upstream trend');
      return reply(res, 200, { ...common, days: Number(daysText), counting_basis: 'answer_attempts_including_retries',
        trend: data.map(row => {
          if (typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) throw new Error('Invalid date');
          const total = count(row.total), correct = count(row.correct);
          if (correct > total) throw new Error('Invalid correct count');
          return { date: row.date, total, correct, accuracy_percent: total ? Math.round(correct / total * 100) : null };
        }), limitations: ['无作答日期的正确率为null，不当成0分或薄弱证据；重做可能计入统计。'] });
    } catch { if (!res.headersSent) reply(res, 502, { error: 'invalid_learning_response' }); else res.end(); }
  });
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PLUGIN_PORT || 3471);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PLUGIN_PORT');
  const server = createServer({ publicBase: process.env.PLUGIN_PUBLIC_BASE || 'https://flyaskagent.cn',
    allowedOrigins: (process.env.PLUGIN_ALLOWED_ORIGINS || 'https://flyaskagent.cn').split(',').filter(Boolean) });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  server.listen(port, '127.0.0.1', () => process.stderr.write(`FlyAsk learning records plugin listening on loopback:${port}\n`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { server.close(); server.closeIdleConnections(); });
}
