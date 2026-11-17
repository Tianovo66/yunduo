/**
 * 每日题 · 幽灵作答防护回归测试
 *
 * 【为什么要有这个套件】
 * 2026-08-08 发现真实数据污染：用户在完成当日每日题后点击「问云朵」、
 * 经导航切 Tab 返回，页面误判「今天的题都做完了」，且「下一题」里答案全被改成错。
 * 根因不是导航本身，而是数据层 saveDailyAnswer 对每次提交都无条件 UPDATE，
 * 而「再练一遍」是本地重置 → 重答时以新 client_uuid 再次走 answerDaily，
 * UNIQUE(user_id, question_id, client_uuid) 幂等完全失效，官方答案被练习答案覆盖。
 *
 * 修复：官方答案只认首次提交（firstTime 门控）——
 *   - saveDailyAnswer 仅在 answered_at IS NULL 时落库；
 *   - answerDaily 的答题记录 / 错题本 / 积分全部只对首次作答生效；
 *   - dailySet 对已作答的题回显 correct_answer / explanation（未作答不下发）。
 *
 * 覆盖：
 *  1. 首次作答 first_time=true 且正常计分
 *  2. 幽灵重答（换答案 + 新流水号）first_time=false、gained=0
 *  3. 官方答案不被覆盖（仍是首答）
 *  4. 同题 user_records 只有 1 条（无幽灵重放）
 *  5. 已作答的题回显 correct_answer（「原有正确答案」在导航返回后仍可见）
 *  6. 未作答的题不下发 correct_answer（C 端不泄露答案）
 *
 * 用法：node tests/ghost-answer.test.js  （需后端已在 3456 运行）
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

async function call(path, { method = 'GET', body, token } = {}) {
  const h = { 'Content-Type': 'application/json' };
  if (token) h.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, {
    method,
    headers: h,
    body: body ? JSON.stringify(body) : undefined,
  });
  const raw = await res.text();
  let json = null;
  try { json = JSON.parse(raw); } catch { /* 非 JSON */ }
  return { status: res.status, json, raw };
}

/** 直接读库做断言（测试专用，MySQL 版；表结构与主库一致，数据由 run-all 指向 flyask_test） */
const { withDb } = require('./db-helper');

function genUuid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

(async function main() {
  console.log('════════ 每日题 · 幽灵作答防护回归测试 ════════');

  // ── 0. 准备账号 ────────────────────────────────────────────
  section('0. 准备测试账号');
  const stamp = Date.now();
  const username = `ghost_${stamp}`;
  const password = 'Ghost@123456';

  const reg = await call('/auth/register', { method: 'POST', body: { username, password } });
  ok('注册成功', reg.status === 200 || reg.status === 201, `status=${reg.status} ${reg.raw.slice(0, 120)}`);

  const login = await call('/auth/login', { method: 'POST', body: { username, password } });
  const token = login.json?.data?.token || login.json?.data?.access_token;
  ok('登录拿到 access token', !!token, `status=${login.status} body=${login.raw.slice(0, 160)}`);
  if (!token) {
    console.log('\n无法继续，登录失败。');
    process.exit(1);
  }
  const userId = login.json?.data?.user?.id ?? login.json?.data?.id ??
    (await withDb(({ one }) => one('SELECT id FROM users WHERE username = ?', [username])))?.id;
  ok('取到当前用户 id', !!userId, `login=${login.raw.slice(0, 160)}`);
  if (!userId) {
    console.log('\n无法继续，取不到 user id。');
    process.exit(1);
  }

  // ── 1. 取今日题集首题 ─────────────────────────────────────
  section('1. 取今日题集首题');
  const daily = await call('/learning/daily', { token });
  const q = daily.json?.data?.questions?.[0];
  ok('今日题集非空', !!q, `status=${daily.status} body=${daily.raw.slice(0, 160)}`);
  if (!q) {
    console.log('\n题库为空，无法继续。');
    process.exit(1);
  }
  ok('未作答的题不下发 correct_answer（反作弊）', q.correct_answer === undefined && q.explanation === undefined,
    `correct_answer=${q.correct_answer} explanation=${q.explanation}`);

  // ── 2. 首次作答 ───────────────────────────────────────────
  section('2. 首次作答');
  const ans1 = 'A';
  const r1 = await call('/learning/daily/answer', {
    method: 'POST',
    token,
    body: { question_id: q.question_id, user_answer: ans1, client_uuid: genUuid() },
  });
  ok('首次作答 first_time=true', r1.json?.data?.first_time === true,
    `first_time=${r1.json?.data?.first_time} body=${r1.raw.slice(0, 160)}`);
  ok('首次作答正常计分', (r1.json?.data?.gained_points || 0) > 0,
    `gained=${r1.json?.data?.gained_points}`);

  // ── 3. 幽灵重答（换答案 + 新流水号，模拟「再练一遍」重答）──
  section('3. 幽灵重答（换答案 + 新流水号）');
  const ans2 = ans1 === 'A' ? 'B' : 'A';
  const r2 = await call('/learning/daily/answer', {
    method: 'POST',
    token,
    body: { question_id: q.question_id, user_answer: ans2, client_uuid: genUuid() },
  });
  ok('重答 first_time=false（不再作为首次作答落库）', r2.json?.data?.first_time === false,
    `first_time=${r2.json?.data?.first_time} body=${r2.raw.slice(0, 160)}`);
  ok('重答不重复计分 gained=0', r2.json?.data?.gained_points === 0,
    `gained=${r2.json?.data?.gained_points}`);

  // ── 4. 官方答案不被覆盖 ───────────────────────────────────
  section('4. 官方答案不被覆盖');
  const daily2 = await call('/learning/daily', { token });
  const q2 = daily2.json?.data?.questions?.find((x) => x.question_id === q.question_id);
  ok('官方存储仍是首答', q2 && q2.student_answer === ans1,
    `student_answer=${q2?.student_answer} 期望=${ans1}`);
  ok('已作答的题回显 correct_answer（导航返回后「原有正确答案」可见）',
    q2 && q2.correct_answer !== undefined && q2.explanation !== undefined,
    `correct_answer=${q2?.correct_answer}`);

  // ── 5. 无幽灵重放记录 ─────────────────────────────────────
  section('5. 无幽灵重放记录');
  const recRow = await withDb(({ one }) =>
    one('SELECT COUNT(*) AS c FROM user_records WHERE user_id = ? AND question_id = ?', [userId, q.question_id])
  );
  const recCount = recRow.c;
  ok('同题 user_records 只有 1 条（重答未新增记录）', recCount === 1, `count=${recCount}`);

  // ── 6. 清理 ────────────────────────────────────────────────
  section('6. 清理测试数据');
  const cleaned = await withDb(async ({ run }) => {
    await run('DELETE FROM daily_quiz_items WHERE set_id IN (SELECT id FROM daily_quiz_sets WHERE user_id = ?)', [userId]);
    await run('DELETE FROM daily_quiz_sets WHERE user_id = ?', [userId]);
    await run('DELETE FROM user_learning_profiles WHERE user_id = ?', [userId]);
    await run('DELETE FROM mistake_book WHERE user_id = ?', [userId]);
    const records = (await run('DELETE FROM user_records WHERE user_id = ?', [userId])).changes;
    await run('DELETE FROM ai_conversations WHERE user_id = ?', [userId]);
    await run('DELETE FROM users WHERE id = ?', [userId]);
    return records;
  });
  ok('已清理测试账号与作答记录', true, `records=${cleaned}`);

  // ── 总览 ───────────────────────────────────────────────────
  console.log('\n════════ 总览 ════════');
  console.log(`通过 ${pass} / ${pass + fail}`);
  if (failures.length) {
    console.log('\n失败项：');
    failures.forEach((f) => console.log('  · ' + f));
  }
  process.exit(fail > 0 ? 1 : 0);
})();
