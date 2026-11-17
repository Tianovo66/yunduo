/**
 * 弱点专练 · 到期复习（due）路径回归测试
 *
 * 【为什么要有这个套件】
 * 此前 examController.weakness 的 due 分支存在 100% 必现的 500 崩溃：
 *   数据层 getDueMistakes 返回 { list, total }，
 *   而 controller 读的是 due.questions.length → 对 undefined 取 length 直接抛 TypeError。
 * 该缺陷长期潜伏的唯一原因是：测试库里从来没有"到期错题"数据
 * （错题入库时 next_review_at = now + 1 day，当天永远不到期），
 * 于是 weakness 总是走 404/weakness 分支，due 分支从未被真正执行过。
 *
 * 本套件用"时间旅行"（把 next_review_at 提前）强制命中 due 分支，
 * 把这条链路钉死在回归网里。
 *
 * 覆盖：
 *  1. 存在到期错题时 /exam/weakness 返回 200 且 type=due（P0 崩溃回归点）
 *  2. due 试卷不下发 correct_answer / explanation（反作弊）
 *  3. due 试卷中的填空题带 blank_count（多空渲染契约，APP 端依赖）
 *  4. due 题目带 mistake_id（复习回写链路完整）
 *  5. 选项不泄露 is_correct
 *  6. 无到期错题且无薄弱知识点时返回 404（不得 500）
 *
 * 用法：node tests/weakness-due.test.js  （需后端已在 3456 运行）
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

/** 直接写库做"时间旅行"：把错题的下次复习时间提前，模拟隔天再来复习（MySQL 版） */
const { withDb } = require('./db-helper');

(async function main() {
  console.log('════════ 弱点专练 · 到期复习（due）路径回归测试 ════════');

  // ── 0. 准备账号 ────────────────────────────────────────────
  section('0. 准备测试账号');
  const stamp = Date.now();
  const username = `due_${stamp}`;
  const password = 'Due@123456';

  const reg = await call('/auth/register', {
    method: 'POST',
    body: { username, password, nickname: '到期复习测试' },
  });
  ok('注册成功', reg.status === 200 || reg.status === 201, `status=${reg.status} ${reg.raw.slice(0, 120)}`);

  const login = await call('/auth/login', { method: 'POST', body: { username, password } });
  const token = login.json?.data?.token || login.json?.data?.access_token;
  ok('登录拿到 access token', !!token, `status=${login.status} body=${login.raw.slice(0, 160)}`);
  if (!token) {
    console.log('\n无法继续，登录失败。');
    process.exit(1);
  }

  // 后端未提供 /auth/me，登录响应里也不一定带 id，直接按用户名回库取（测试专用）
  const userId =
    login.json?.data?.user?.id ??
    login.json?.data?.id ??
    (await withDb(({ one }) => one('SELECT id FROM users WHERE username = ?', [username])))?.id;
  ok('取到当前用户 id', !!userId, `login=${login.raw.slice(0, 160)}`);
  if (!userId) {
    console.log('\n无法继续，取不到 user id。');
    process.exit(1);
  }

  // ── 1. 无错题时 weakness 不得 500 ──────────────────────────
  section('1. 无到期错题时 weakness 不得 500');
  const empty = await call('/exam/weakness', { method: 'POST', body: { question_count: 10 }, token });
  ok('新用户调 weakness 返回 404（无薄弱点）而非 500',
    empty.status === 404 || (empty.status === 200 && empty.json?.data?.type === 'weakness'),
    `status=${empty.status} body=${empty.raw.slice(0, 160)}`);

  // ── 2. 通过真实业务流程制造错题 ────────────────────────────
  section('2. 真实流程造错题（生成试卷 → 全部答错 → 提交）');
  const subs = await call('/subjects', { token });
  const subjectId = (subs.json?.data || subs.json?.data?.list || [])[0]?.id;
  ok('取到科目', !!subjectId, `body=${subs.raw.slice(0, 160)}`);
  if (!subjectId) {
    console.log('\n题库无科目，无法继续。');
    process.exit(1);
  }

  const ex = await call('/exam/generate', {
    method: 'POST',
    body: { subject_id: subjectId, question_count: 20 },
    token,
  });
  const questions = ex.json?.data?.questions || [];
  ok('生成试卷成功', questions.length > 0, `status=${ex.status} count=${questions.length}`);

  // 故意提交必错答案（essay 会走人工复核、不入错题本，这里一并提交不影响断言）
  const answers = questions.map((q) => ({
    question_id: q.id,
    user_answer: '__DEFINITELY_WRONG__',
    used_time: 3,
  }));
  const sub = await call('/exam/submit', { method: 'POST', body: { answers }, token });
  ok('整卷提交成功', sub.status === 200, `status=${sub.status} body=${sub.raw.slice(0, 160)}`);

  const mistakeCount = (await withDb(({ one }) =>
    one('SELECT COUNT(*) AS c FROM mistake_book WHERE user_id = ?', [userId]))).c;
  ok('错题已入错题本', mistakeCount > 0, `mistake_book count=${mistakeCount}`);
  if (mistakeCount === 0) {
    console.log('\n错题本为空，无法验证 due 分支。');
    process.exit(1);
  }

  // ── 2.5 weakness 分支（错题未到期时走薄弱知识点）────────────
  // 此刻错题 next_review_at = now + 1 day 尚未到期，due 为空，
  // 因此这一次调用会落到 getWeaknessQuestions 分支 —— 与 due 同属
  // "无数据就永远跑不到"的高风险分支，一并钉进回归网。
  section('2.5 weakness 分支（薄弱知识点）');
  const wk = await call('/exam/weakness', { method: 'POST', body: { question_count: 10 }, token });
  ok('weakness 分支不得 500', wk.status !== 500, `status=${wk.status} body=${wk.raw.slice(0, 200)}`);
  if (wk.status === 200) {
    ok('命中 weakness 分支', wk.json?.data?.type === 'weakness', `type=${wk.json?.data?.type}`);
    const wqs = wk.json?.data?.questions || [];
    ok('weakness 题目数组可用', Array.isArray(wqs), `typeof=${typeof wqs}`);
    ok('weakness actual_count 与题目数一致', wk.json?.data?.actual_count === wqs.length,
      `actual_count=${wk.json?.data?.actual_count} len=${wqs.length}`);
    const wLeak = wqs.find((q) => q.correct_answer !== undefined || q.explanation !== undefined);
    ok('weakness 试卷不下发答案', !wLeak, wLeak ? JSON.stringify(wLeak).slice(0, 160) : '');
  } else {
    console.log(`  ⏭  本轮无薄弱知识点（status=${wk.status}），weakness 分支断言跳过`);
  }

  // ── 3. 时间旅行：把 next_review_at 提前，强制到期 ──────────
  section('3. 时间旅行：把 next_review_at 提前 2 天');
  const moved = await withDb(({ run }) =>
    run(
      // SQLite datetime('now','-2 day') → MySQL DATE_ADD(UTC_TIMESTAMP(), INTERVAL -2 DAY)
      "UPDATE mistake_book SET next_review_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL -2 DAY) WHERE user_id = ?",
      [userId]
    ).then((r) => r.changes)
  );
  ok('已将错题置为到期', moved > 0, `updated=${moved}`);

  // ── 4. P0 回归点：due 分支不得 500 ─────────────────────────
  section('4. due 分支回归（历史 P0：undefined.length → 500）');
  const due = await call('/exam/weakness', { method: 'POST', body: { question_count: 20 }, token });
  ok('weakness 返回 200（不再 500）', due.status === 200,
    `status=${due.status} body=${due.raw.slice(0, 200)}`);
  ok('命中 due 分支', due.json?.data?.type === 'due', `type=${due.json?.data?.type}`);

  const dueQs = due.json?.data?.questions || [];
  ok('due 返回题目非空', dueQs.length > 0, `count=${dueQs.length}`);
  ok('actual_count 与题目数一致', due.json?.data?.actual_count === dueQs.length,
    `actual_count=${due.json?.data?.actual_count} len=${dueQs.length}`);

  // ── 5. 反作弊：due 试卷不得含答案 ──────────────────────────
  section('5. 反作弊：due 试卷不得下发答案');
  const leak = dueQs.find((q) => q.correct_answer !== undefined || q.explanation !== undefined);
  ok('全部题目不含 correct_answer / explanation', !leak,
    leak ? JSON.stringify(leak).slice(0, 160) : '');

  const optLeak = dueQs.flatMap((q) => q.options || []).find((o) => o.is_correct !== undefined);
  ok('选项不含 is_correct', !optLeak, optLeak ? JSON.stringify(optLeak) : '');

  // ── 6. 契约：填空题必须带 blank_count ──────────────────────
  section('6. 多空填空契约：blank_count 必须下发');
  const fills = dueQs.filter((q) => q.question_type === 'fill');
  if (fills.length === 0) {
    console.log('  ⏭  本轮 due 中无填空题，跳过（契约由 exam/generate 路径同步覆盖）');
  } else {
    const withBc = fills.filter((q) => q.blank_count != null);
    ok(`填空题均带 blank_count（${fills.length} 道）`, withBc.length === fills.length,
      `${withBc.length}/${fills.length}`);
  }

  // ── 7. 复习回写链路：mistake_id 必须存在 ───────────────────
  section('7. 复习回写链路');
  ok('全部 due 题目带 mistake_id', dueQs.every((q) => q.mistake_id != null),
    JSON.stringify(dueQs.map((q) => q.mistake_id)).slice(0, 120));

  // ── 8. 清理 ────────────────────────────────────────────────
  section('8. 清理测试数据');
  const cleaned = await withDb(async ({ run }) => {
    const a = (await run('DELETE FROM mistake_book WHERE user_id = ?', [userId])).changes;
    const b = (await run('DELETE FROM user_records WHERE user_id = ?', [userId])).changes;
    return { a, b };
  });
  ok('已清理错题本与作答记录', true, `mistake=${cleaned.a} records=${cleaned.b}`);

  // ── 总览 ───────────────────────────────────────────────────
  console.log('\n════════ 总览 ════════');
  console.log(`通过 ${pass} / ${pass + fail}`);
  if (failures.length) {
    console.log('\n失败项：');
    failures.forEach((f) => console.log('  · ' + f));
  }
  process.exit(fail > 0 ? 1 : 0);
})();
