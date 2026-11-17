/**
 * Week 1 回归测试：红线安全 + 判分权威
 *
 * 覆盖：
 *  1. JWT_SECRET / CORS 白名单
 *  2. access token + jti、httpOnly Cookie 下发
 *  3. /refresh 轮换（Cookie 与 body 两条路径）
 *  4. /logout 吊销 → 旧 refresh 失效、旧 access 失效
 *  5. AI message 2000 字上限
 *  6. 登录失败限流锁定
 *  7. /exam/submit client_uuid 幂等去重
 *  8. 判分权威：后端 details[].is_correct 为唯一判定源
 *
 * 用法：node tests/week1-regression.js  （需后端已在 3456 运行）
 */
const BASE = process.env.TEST_BASE || 'http://localhost:3456/api';

let pass = 0;
let fail = 0;
const failures = [];

function ok(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    failures.push(`${name}${detail ? ' — ' + detail : ''}`);
    console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function section(t) {
  console.log(`\n── ${t} ──`);
}

/** 极简 fetch 封装，保留 set-cookie 原文 */
async function call(path, { method = 'GET', body, token, cookie, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (cookie) h.Cookie = cookie;
  const res = await fetch(BASE + path, {
    method,
    headers: h,
    body: body ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  let json = null;
  try { json = JSON.parse(raw); } catch { /* 非 JSON（如 SSE） */ }
  return {
    status: res.status,
    json,
    raw,
    headers: res.headers,
    setCookie: res.headers.getSetCookie ? res.headers.getSetCookie() : [],
  };
}

function cookieValue(setCookieArr, name) {
  for (const c of setCookieArr) {
    const m = c.match(new RegExp('^' + name + '=([^;]*)'));
    if (m) return m[1];
  }
  return null;
}

/**
 * 直接读库校验幂等副作用（MySQL 版）。
 * HTTP 层返回一致只能说明响应稳定，无法证明底层没有重复写入 /
 * 错题本没有被重复累加，因此必须落到 DB 断言。
 */
const { withDb } = require('./db-helper');

async function verifyIdempotencyInDb(clientUuid, expectedCount) {
  return withDb(async ({ one, q }) => {
    const rec = await one('SELECT COUNT(*) c FROM user_records WHERE client_uuid = ?', [clientUuid]);
    const qids = await q('SELECT DISTINCT question_id, user_id FROM user_records WHERE client_uuid = ?', [clientUuid]);
    let maxWrongCount = 0;
    for (const r of qids) {
      const mb = await one('SELECT wrong_count FROM mistake_book WHERE user_id = ? AND question_id = ?', [r.user_id, r.question_id]);
      if (mb && mb.wrong_count > maxWrongCount) maxWrongCount = mb.wrong_count;
    }
    return { records: rec.c, maxWrongCount, expectedCount };
  });
}

function decodeJwt(t) {
  try {
    return JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString('utf8'));
  } catch { return null; }
}

(async function main() {
  console.log('════════ Week 1 回归测试 ════════');
  const uname = 'w1test_' + Date.now().toString(36);
  const pwd = 'Test@123456';

  // ────────────────────────────────────────
  section('1. CORS 白名单');
  {
    const evil = await call('/health', { headers: { Origin: 'http://evil.example.com' } });
    const acao = evil.headers.get('access-control-allow-origin');
    ok('非白名单 Origin 不回 ACAO 头', !acao || acao !== 'http://evil.example.com',
      `实际=${acao}`);

    const good = await call('/health', { headers: { Origin: 'http://localhost:5173' } });
    const acao2 = good.headers.get('access-control-allow-origin');
    ok('白名单 Origin 正常放行', acao2 === 'http://localhost:5173', `实际=${acao2}`);
  }

  // ────────────────────────────────────────
  section('2. 注册 / 登录：jti + httpOnly Cookie');
  let accessToken = null;
  let refreshToken = null;
  let refreshCookie = null;
  {
    const reg = await call('/auth/register', { method: 'POST', body: { username: uname, password: pwd } });
    ok('注册成功', (reg.status === 200 || reg.status === 201) && reg.json?.code === 0,
      `status=${reg.status} body=${reg.raw.slice(0, 160)}`);

    const login = await call('/auth/login', { method: 'POST', body: { username: uname, password: pwd } });
    ok('登录成功', login.status === 200 && login.json?.code === 0, `status=${login.status} body=${login.raw.slice(0, 160)}`);

    const d = login.json?.data || {};
    accessToken = d.token || d.access_token;
    refreshToken = d.refresh_token;
    ok('返回 access token', !!accessToken);
    ok('返回 refresh token（供 Flutter 使用）', !!refreshToken);

    const sc = login.setCookie;
    const rawCookie = sc.find((c) => c.startsWith('sky_refresh='));
    ok('下发 sky_refresh Cookie', !!rawCookie, `set-cookie=${JSON.stringify(sc)}`);
    ok('Cookie 带 HttpOnly', !!rawCookie && /HttpOnly/i.test(rawCookie), rawCookie);
    ok('Cookie 带 SameSite=Lax', !!rawCookie && /SameSite=Lax/i.test(rawCookie), rawCookie);
    ok('Cookie 带 Path=/', !!rawCookie && /Path=\//i.test(rawCookie), rawCookie);

    const val = cookieValue(sc, 'sky_refresh');
    if (val) refreshCookie = `sky_refresh=${val}`;

    const ap = decodeJwt(accessToken);
    ok('access token 含 jti', !!ap?.jti, JSON.stringify(ap));
    const rp = decodeJwt(refreshToken);
    ok('refresh token 含 jti', !!rp?.jti, JSON.stringify(rp));
    ok("refresh token type='refresh'", rp?.type === 'refresh', JSON.stringify(rp));
    ok('access / refresh 的 jti 不同（可独立吊销）', ap?.jti !== rp?.jti);
  }

  // ────────────────────────────────────────
  section('3. 受保护接口鉴权');
  {
    const noTok = await call('/stats/mine');
    ok('无 token 访问被拒 401', noTok.status === 401, `status=${noTok.status}`);

    const withTok = await call('/stats/mine', { token: accessToken });
    ok('带 token 访问放行', withTok.status === 200, `status=${withTok.status} body=${withTok.raw.slice(0, 160)}`);
  }

  // ────────────────────────────────────────
  section('4. /refresh 轮换（Cookie 路径）');
  let rotatedAccess = null;
  let rotatedCookie = null;
  {
    const r = await call('/auth/refresh', { method: 'POST', body: {}, cookie: refreshCookie });
    ok('Cookie 路径可刷新（无需 body）', r.status === 200 && r.json?.code === 0,
      `status=${r.status} body=${r.raw.slice(0, 200)}`);
    rotatedAccess = r.json?.data?.token || r.json?.data?.access_token;
    ok('返回新 access token', !!rotatedAccess);
    ok('新 access token 与旧的不同', rotatedAccess && rotatedAccess !== accessToken);

    const nv = cookieValue(r.setCookie, 'sky_refresh');
    ok('Cookie 已轮换', !!nv, `set-cookie=${JSON.stringify(r.setCookie)}`);
    if (nv) rotatedCookie = `sky_refresh=${nv}`;

    // 旧 refresh 应已被吊销（一次性使用）
    const reuse = await call('/auth/refresh', { method: 'POST', body: {}, cookie: refreshCookie });
    ok('旧 refresh 重放被拒（jti 已吊销）', reuse.status === 401,
      `status=${reuse.status} body=${reuse.raw.slice(0, 160)}`);
  }

  // ────────────────────────────────────────
  section('5. /refresh 轮换（body 路径 · Flutter）');
  {
    const l2 = await call('/auth/login', { method: 'POST', body: { username: uname, password: pwd } });
    const rt2 = l2.json?.data?.refresh_token;
    const r2 = await call('/auth/refresh', { method: 'POST', body: { refresh_token: rt2 } });
    ok('body 路径可刷新', r2.status === 200 && r2.json?.code === 0,
      `status=${r2.status} body=${r2.raw.slice(0, 200)}`);

    const empty = await call('/auth/refresh', { method: 'POST', body: {} });
    ok('无 Cookie 且无 body 时返回 400', empty.status === 400, `status=${empty.status}`);
  }

  // ────────────────────────────────────────
  section('6. /logout 吊销');
  {
    const lo = await call('/auth/logout', { method: 'POST', body: {}, cookie: rotatedCookie, token: rotatedAccess });
    ok('登出返回 200', lo.status === 200, `status=${lo.status} body=${lo.raw.slice(0, 160)}`);

    const cleared = lo.setCookie.find((c) => c.startsWith('sky_refresh='));
    ok('登出清除 Cookie', !!cleared && /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(cleared), cleared);

    const afterLogout = await call('/auth/refresh', { method: 'POST', body: {}, cookie: rotatedCookie });
    ok('登出后 refresh 失效', afterLogout.status === 401, `status=${afterLogout.status}`);

    const accessAfter = await call('/stats/mine', { token: rotatedAccess });
    ok('登出后 access token 一并失效', accessAfter.status === 401, `status=${accessAfter.status}`);
  }

  // ────────────────────────────────────────
  section('7. AI 输入长度上限 2000');
  let freshToken = null;
  {
    const l3 = await call('/auth/login', { method: 'POST', body: { username: uname, password: pwd } });
    freshToken = l3.json?.data?.token || l3.json?.data?.access_token;

    const tooLong = await call('/ai/chat', {
      method: 'POST', token: freshToken,
      body: { message: 'A'.repeat(2001), session_key: 'w1' },
    });
    ok('2001 字被拒 400', tooLong.status === 400, `status=${tooLong.status} body=${tooLong.raw.slice(0, 160)}`);

    const empty = await call('/ai/chat', {
      method: 'POST', token: freshToken, body: { message: '', session_key: 'w1' },
    });
    ok('空消息被拒 400', empty.status === 400, `status=${empty.status}`);
  }

  // ────────────────────────────────────────
  section('8. 判分权威 + client_uuid 幂等');
  {
    const gen = await call('/exam/generate', {
      method: 'POST', token: freshToken, body: { subject_id: 1, question_count: 3 },
    });
    if (gen.status !== 200 || !gen.json?.data?.questions?.length) {
      ok('生成试卷', false, `status=${gen.status} body=${gen.raw.slice(0, 200)}`);
    } else {
      const qs = gen.json.data.questions;
      ok('生成试卷成功', true);
      ok('题目载荷不含 correct_answer（防前端窥答案）',
        qs.every((q) => q.correct_answer === undefined && q.correctAnswer === undefined),
        JSON.stringify(Object.keys(qs[0])));

      const uuid = 'uuid-' + Date.now().toString(36);
      const answers = qs.map((q) => ({ question_id: q.id, user_answer: 'A', used_time: 5, client_uuid: uuid }));

      const s1 = await call('/exam/submit', { method: 'POST', token: freshToken, body: { answers } });
      ok('提交成功', s1.status === 200 && s1.json?.code === 0, `status=${s1.status} body=${s1.raw.slice(0, 200)}`);

      const det = s1.json?.data?.details;
      ok('返回 details 数组', Array.isArray(det) && det.length === qs.length);
      ok('每条 detail 含后端判定 is_correct',
        Array.isArray(det) && det.every((d) => typeof d.is_correct === 'boolean' || d.is_correct === 0 || d.is_correct === 1),
        JSON.stringify(det?.[0]));
      ok('返回 correct_count 与 details 一致',
        Array.isArray(det) &&
        s1.json.data.correct_count === det.filter((d) => d.is_correct === true || d.is_correct === 1).length,
        `correct_count=${s1.json?.data?.correct_count}`);

      // 同一 client_uuid 重复提交 → 幂等
      const s2 = await call('/exam/submit', { method: 'POST', token: freshToken, body: { answers } });
      ok('重复提交仍返回 200（幂等而非报错）', s2.status === 200, `status=${s2.status}`);
      ok('重复提交判分结果一致',
        JSON.stringify(s2.json?.data?.details) === JSON.stringify(det),
        '两次 details 不一致');

      // DB 层校验：HTTP 返回一致不等于没有重复写入，必须直接查库
      const dbCheck = await verifyIdempotencyInDb(uuid, qs.length);
      ok(`user_records 未重复落库（期望 ${qs.length} 条，实得 ${dbCheck.records}）`,
        dbCheck.records === qs.length);
      ok(`mistake_book.wrong_count 未被重复累加（最大值=${dbCheck.maxWrongCount}）`,
        dbCheck.maxWrongCount <= 1, '副作用幂等失败：错题本被重复计数');
    }
  }

  // ────────────────────────────────────────
  section('9. 登录失败限流锁定');
  {
    let locked = false;
    let attempts = 0;
    for (let i = 0; i < 14; i++) {
      attempts++;
      const r = await call('/auth/login', { method: 'POST', body: { username: uname, password: 'wrong-password' } });
      if (r.status === 429) { locked = true; break; }
    }
    ok(`连续失败后触发 429 锁定（第 ${attempts} 次）`, locked);

    // 锁定状态下即使密码正确也应被挡（防撞库）
    const correct = await call('/auth/login', { method: 'POST', body: { username: uname, password: pwd } });
    ok('锁定期内正确密码同样被拦截', correct.status === 429, `status=${correct.status}`);
  }

  // ────────────────────────────────────────
  console.log('\n════════ 结果 ════════');
  console.log(`通过 ${pass} / 失败 ${fail}`);
  if (failures.length) {
    console.log('\n失败项：');
    failures.forEach((f) => console.log('  - ' + f));
  }
  process.exit(fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error('测试脚本异常:', e);
  process.exit(2);
});
