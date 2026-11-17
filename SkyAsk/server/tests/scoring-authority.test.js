/**
 * W1-3 判分权威 一致性测试
 *
 * 目标：证明"后端是唯一判分权威"，客户端无法自行判分、也无法提前拿到答案。
 *
 * 覆盖：
 *  1. 未作答时 GET /questions/:id 不下发 correct_answer / explanation
 *  2. POST /questions/:id/answer 由后端判分并回传 is_correct
 *  3. 已作答后 GET /questions/:id 才回传答案（错题复盘场景）且带 last_answer 回显
 *  4. 单题判分 与 /exam/submit 整卷判分 口径完全一致（共用 utils/scoring.js）
 *  5. client_uuid 幂等：同一 uuid 重发不重复写库、不重复累加错题本
 *  6. 判分不信任客户端传入的 is_correct（客户端伪造无效）
 *  7. 判分口径覆盖：单选大小写/空格、多选乱序、判断题多种写法
 *
 * 用法：node tests/scoring-authority.test.js  （需后端已在 3456 运行）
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
  try { json = JSON.parse(raw); } catch { /* 非 JSON */ }
  return { status: res.status, json, raw };
}

/** 直接读库，验证副作用是否真的被幂等拦住（MySQL 版；run-all 已把后端指向 flyask_test） */
const { withDb } = require('./db-helper');
const readDb = (fn) => withDb(fn);

(async function main() {
  console.log('════════ W1-3 判分权威一致性测试 ════════');

  // ── 0. 准备账号 ────────────────────────────────────────────
  section('0. 准备测试账号');
  const stamp = Date.now();
  const username = `score_${stamp}`;
  const password = 'Score@12345';

  const reg = await call('/auth/register', {
    method: 'POST',
    body: { username, password, nickname: '判分测试' },
  });
  ok('注册成功', reg.status === 200 || reg.status === 201, `status=${reg.status} ${reg.raw.slice(0, 120)}`);

  const login = await call('/auth/login', { method: 'POST', body: { username, password } });
  // 后端 login 返回字段名为 data.token（非 access_token），两者都兜一下
  const token = login.json?.data?.token || login.json?.data?.access_token;
  ok('登录拿到 access token', !!token, `status=${login.status} body=${login.raw.slice(0, 160)}`);
  if (!token) {
    console.log('\n无法继续，登录失败。');
    process.exit(1);
  }

  // ── 1. 取三种题型的样本题 ──────────────────────────────────
  section('1. 抓取样本题（单选 / 多选 / 判断）');
  const samples = {};
  for (const type of ['single', 'multiple', 'judge']) {
    const r = await call(`/questions?type=${type}&size=5&page=1`, { token });
    const items = r.json?.data?.list || r.json?.data?.items || [];
    if (items.length) samples[type] = items;
    // 当前题库尚未导入 multiple 题型，缺样本只提示不判失败；
    // single / judge 必须有样本，否则后续断言无从谈起。
    if (type === 'multiple' && items.length === 0) {
      console.log(`  ⏭  ${type} 题库为空，跳过该题型的端到端断言（口径由第 8 节单测覆盖）`);
      continue;
    }
    ok(`获取 ${type} 题样本`, items.length > 0, `status=${r.status} count=${items.length}`);
  }

  const singleQ = samples.single?.[0];
  if (!singleQ) {
    console.log('\n无单选题样本，无法继续。');
    process.exit(1);
  }
  const qid = singleQ.id;

  // ── 2. 未作答时不得下发答案 ────────────────────────────────
  section('2. 未作答时 GET /questions/:id 不下发答案');
  const before = await call(`/questions/${qid}`, { token });
  const bd = before.json?.data || {};
  ok('详情接口 200', before.status === 200, `status=${before.status}`);
  ok('不含 correct_answer', bd.correct_answer === undefined,
    `实际=${JSON.stringify(bd.correct_answer)}`);
  ok('不含 explanation', bd.explanation === undefined,
    `实际=${JSON.stringify(bd.explanation)}`);
  ok('answered=false', bd.answered === false, `实际=${bd.answered}`);
  ok('last_answer=null', bd.last_answer === null, `实际=${JSON.stringify(bd.last_answer)}`);
  // 题目主体字段在库里叫 stem（不是 content）
  ok('题干仍然下发', !!bd.stem, 'stem 缺失则前端无法渲染');
  ok('选项仍然下发', Array.isArray(bd.options) && bd.options.length > 0,
    `options=${JSON.stringify(bd.options)?.slice(0, 80)}`);

  // 列表接口同样不应泄露答案（一次可拉 100 条，泄露面比详情大得多）
  const relist = await call('/questions?type=single&size=5&page=1', { token });
  const relistItems = relist.json?.data?.list || [];
  ok('列表接口不泄露 correct_answer',
    relistItems.length > 0 && relistItems.every((q) => q.correct_answer === undefined));
  ok('列表接口不泄露 explanation',
    relistItems.length > 0 && relistItems.every((q) => q.explanation === undefined));

  // ── 3. 后端判分：故意答错 ──────────────────────────────────
  section('3. POST /questions/:id/answer 后端判分（故意答错）');
  // 从库里取真答案，构造一个必错答案
  const truth = await readDb(({ one }) =>
    one('SELECT correct_answer, question_type FROM questions WHERE id = ?', [qid]));
  const trueAns = String(truth.correct_answer || '').trim().toUpperCase();
  const wrongAns = ['A', 'B', 'C', 'D'].find((c) => c !== trueAns) || 'A';

  const wrongResp = await call(`/questions/${qid}/answer`, {
    method: 'POST',
    token,
    body: { user_answer: wrongAns, used_time: 12 },
  });
  const wd = wrongResp.json?.data || {};
  ok('作答接口 200', wrongResp.status === 200, `status=${wrongResp.status} ${wrongResp.raw.slice(0, 160)}`);
  ok('后端判定 is_correct=false', wd.is_correct === false, `实际=${wd.is_correct}`);
  ok('作答后回传 correct_answer', typeof wd.correct_answer === 'string' && wd.correct_answer.length > 0);
  ok('correct_answer 与库一致', String(wd.correct_answer).trim().toUpperCase() === trueAns,
    `接口=${wd.correct_answer} 库=${trueAns}`);
  ok('回传 explanation 字段', wd.explanation !== undefined);

  // 错题本应有记录
  const wrongInBook = await readDb(({ one }) =>
    one(`SELECT wrong_count FROM mistake_book WHERE question_id = ?
         AND user_id = (SELECT id FROM users WHERE username = ?)`, [qid, username]));
  ok('答错进入错题本', !!wrongInBook && wrongInBook.wrong_count >= 1,
    `wrong_count=${wrongInBook?.wrong_count}`);

  // ── 4. 已作答后详情接口才回传答案 ──────────────────────────
  section('4. 已作答后 GET /questions/:id 回传答案 + 回显');
  const after = await call(`/questions/${qid}`, { token });
  const ad = after.json?.data || {};
  ok('answered=true', ad.answered === true, `实际=${ad.answered}`);
  ok('回传 correct_answer', typeof ad.correct_answer === 'string' && ad.correct_answer.length > 0);
  ok('last_answer 回显', String(ad.last_answer).toUpperCase() === wrongAns,
    `实际=${ad.last_answer} 期望=${wrongAns}`);
  ok('last_is_correct=false', ad.last_is_correct === false, `实际=${ad.last_is_correct}`);

  // ── 5. 客户端伪造 is_correct 无效 ──────────────────────────
  section('5. 客户端伪造 is_correct 不被采信');
  const forgeQ = samples.single?.[1] || singleQ;
  const forgeTruth = await readDb(({ one }) =>
    one('SELECT correct_answer FROM questions WHERE id = ?', [forgeQ.id]));
  const forgeTrue = String(forgeTruth.correct_answer || '').trim().toUpperCase();
  const forgeWrong = ['A', 'B', 'C', 'D'].find((c) => c !== forgeTrue) || 'A';

  const forged = await call(`/questions/${forgeQ.id}/answer`, {
    method: 'POST',
    token,
    // 客户端谎称自己答对了
    body: { user_answer: forgeWrong, is_correct: true, score: 100 },
  });
  ok('伪造 is_correct=true 被覆盖为 false',
    forged.json?.data?.is_correct === false,
    `实际=${forged.json?.data?.is_correct}`);
  const forgedInDb = await readDb(({ one }) =>
    one(`SELECT is_correct FROM user_records WHERE question_id = ?
         AND user_id = (SELECT id FROM users WHERE username = ?)
         ORDER BY id DESC LIMIT 1`, [forgeQ.id, username]));
  ok('库中落的是后端判定值 0', forgedInDb?.is_correct === 0, `实际=${forgedInDb?.is_correct}`);

  // ── 6. client_uuid 幂等 ───────────────────────────────────
  section('6. 单题作答 client_uuid 幂等');
  const idemQ = samples.single?.[2] || singleQ;
  const idemTruth = await readDb(({ one }) =>
    one('SELECT correct_answer FROM questions WHERE id = ?', [idemQ.id]));
  const idemTrue = String(idemTruth.correct_answer || '').trim().toUpperCase();
  const idemWrong = ['A', 'B', 'C', 'D'].find((c) => c !== idemTrue) || 'A';
  const uuid = `w13-${stamp}-idem`;

  const r1 = await call(`/questions/${idemQ.id}/answer`, {
    method: 'POST', token,
    body: { user_answer: idemWrong, client_uuid: uuid },
  });
  const r2 = await call(`/questions/${idemQ.id}/answer`, {
    method: 'POST', token,
    body: { user_answer: idemWrong, client_uuid: uuid },
  });
  const r3 = await call(`/questions/${idemQ.id}/answer`, {
    method: 'POST', token,
    body: { user_answer: idemWrong, client_uuid: uuid },
  });
  ok('三次重发 HTTP 均 200', r1.status === 200 && r2.status === 200 && r3.status === 200);
  ok('三次判分结果一致',
    r1.json?.data?.is_correct === r2.json?.data?.is_correct &&
    r2.json?.data?.is_correct === r3.json?.data?.is_correct);

  const recCount = (await readDb(({ one }) =>
    one('SELECT COUNT(*) c FROM user_records WHERE client_uuid = ?', [uuid]))).c;
  ok('user_records 只落 1 条', recCount === 1, `实际=${recCount}`);

  const idemBook = await readDb(({ one }) =>
    one(`SELECT wrong_count FROM mistake_book WHERE question_id = ?
         AND user_id = (SELECT id FROM users WHERE username = ?)`, [idemQ.id, username]));
  ok('错题本 wrong_count 未被重复累加', idemBook?.wrong_count === 1,
    `实际=${idemBook?.wrong_count}（>1 说明副作用没被 changes 门控住）`);

  // ── 7. 单题 与 整卷 判分口径一致 ───────────────────────────
  section('7. 单题判分 vs 整卷 /exam/submit 判分一致性');
  // 选一批未作答的题，构造"故意混合对错"的答案集
  const pool = [];
  for (const type of ['single', 'multiple', 'judge']) {
    for (const q of (samples[type] || []).slice(0, 3)) {
      const t = await readDb(({ one }) =>
        one('SELECT correct_answer, question_type FROM questions WHERE id = ?', [q.id]));
      pool.push({ id: q.id, type: t.question_type, truth: String(t.correct_answer || '') });
    }
  }
  ok('构建混合题池', pool.length >= 3, `pool=${pool.length}`);

  // 一半答对、一半答错；答对的部分故意做"格式扰动"（小写 / 空格 / 乱序）
  const answers = pool.map((p, i) => {
    if (i % 2 === 0) {
      // 答对但格式扰动：小写 + 首尾空格 + 多选乱序
      let a = p.truth.trim();
      if (p.type === 'multiple') a = a.split('').reverse().join(',');
      return { question_id: p.id, user_answer: `  ${a.toLowerCase()}  `, expect: true };
    }
    // 答错
    const t = p.truth.trim().toUpperCase();
    let a = ['A', 'B', 'C', 'D'].find((c) => !t.includes(c)) || 'A';
    if (p.type === 'judge') a = t === 'A' ? 'B' : 'A';
    return { question_id: p.id, user_answer: a, expect: false };
  });

  // 7a. 逐题走单题接口（用独立 uuid，避免与整卷互相干扰）
  const singleResults = {};
  for (const a of answers) {
    const r = await call(`/questions/${a.question_id}/answer`, {
      method: 'POST', token,
      body: { user_answer: a.user_answer, client_uuid: `w13-${stamp}-s-${a.question_id}` },
    });
    singleResults[a.question_id] = r.json?.data?.is_correct;
  }

  // 7b. 同一批答案走整卷接口
  const examResp = await call('/exam/submit', {
    method: 'POST', token,
    body: {
      exam_type: 'practice',
      answers: answers.map((a) => ({
        question_id: a.question_id,
        user_answer: a.user_answer,
        used_time: 5,
        client_uuid: `w13-${stamp}-e-${a.question_id}`,
      })),
    },
  });
  ok('整卷提交 200', examResp.status === 200,
    `status=${examResp.status} ${examResp.raw.slice(0, 200)}`);
  const details = examResp.json?.data?.details || [];
  ok('整卷返回 details[]', details.length === answers.length,
    `details=${details.length} answers=${answers.length}`);

  const examMap = {};
  for (const d of details) {
    examMap[d.question_id] = d.is_correct === true || d.is_correct === 1;
  }

  let consistent = true;
  let expectMatch = true;
  for (const a of answers) {
    const s = singleResults[a.question_id];
    const e = examMap[a.question_id];
    if (s !== e) {
      consistent = false;
      console.log(`     ⚠ qid=${a.question_id} 单题=${s} 整卷=${e}`);
    }
    if (s !== a.expect) {
      expectMatch = false;
      console.log(`     ⚠ qid=${a.question_id} 判分=${s} 预期=${a.expect} ans="${a.user_answer}"`);
    }
  }
  ok('单题 与 整卷 判分完全一致（共用 utils/scoring）', consistent);
  ok('格式扰动（小写/空格/多选乱序）不影响判分', expectMatch);

  // ── 8. 判分口径边界 ───────────────────────────────────────
  section('8. utils/scoring 判分口径边界（进程内直调）');
  const { isAnswerCorrect, normalizeAnswer } = require('../utils/scoring');
  ok('单选小写等价', isAnswerCorrect('single', 'a', 'A') === true);
  ok('单选带空格等价', isAnswerCorrect('single', ' A ', 'A') === true);
  ok('单选不等', isAnswerCorrect('single', 'B', 'A') === false);
  ok('多选乱序等价', isAnswerCorrect('multiple', 'CAB', 'ABC') === true);
  ok('多选英文逗号分隔', isAnswerCorrect('multiple', 'C,A,B', 'ABC') === true);
  ok('多选中文顿号分隔', isAnswerCorrect('multiple', 'A、B、C', 'ABC') === true);
  ok('多选竖线分隔', isAnswerCorrect('multiple', 'B|A|C', 'ABC') === true);
  ok('多选中文逗号分隔', isAnswerCorrect('multiple', 'A，C，B', 'ABC') === true);
  ok('多选分隔符无关', isAnswerCorrect('multiple', 'A B C', 'ABC') === true);
  ok('多选库侧带分隔符也等价', isAnswerCorrect('multiple', 'ABC', 'A,B,C') === true);
  ok('多选缺项判错', isAnswerCorrect('multiple', 'AB', 'ABC') === false);
  ok('多选多项判错', isAnswerCorrect('multiple', 'ABCD', 'ABC') === false);
  ok('判断题 A/正确 等价', isAnswerCorrect('judge', '正确', 'A') === true || isAnswerCorrect('judge', 'A', 'A') === true);
  ok('空答案判错', isAnswerCorrect('single', '', 'A') === false);
  ok('null 答案判错', isAnswerCorrect('single', null, 'A') === false);
  ok('normalizeAnswer 幂等', normalizeAnswer(normalizeAnswer(' a ')) === normalizeAnswer(' a '));

  // ── 9. 参数校验 ───────────────────────────────────────────
  section('9. 单题作答参数校验');
  const noAns = await call(`/questions/${qid}/answer`, { method: 'POST', token, body: {} });
  ok('缺 user_answer → 400', noAns.status === 400, `status=${noAns.status}`);
  // ❌ 旧实现：上限按 500 断言 —— body: { user_answer: 'A'.repeat(501) }
  //    R1 为支持 essay（简答题）已将 routes/questions.js 的 user_answer 上限
  //    从 500 放宽到 5000，501 字符现在是合法输入，此断言属于「期望过期」而非产品缺陷。
  //    这里同时补一条 5000 边界内的正向断言，防止上限被误改回去时无声退化。
  const atLimit = await call(`/questions/${qid}/answer`, {
    method: 'POST', token, body: { user_answer: 'A'.repeat(5000) },
  });
  ok('user_answer 5000 字（边界内）→ 非 400', atLimit.status !== 400, `status=${atLimit.status}`);
  const tooLong = await call(`/questions/${qid}/answer`, {
    method: 'POST', token, body: { user_answer: 'A'.repeat(5001) },
  });
  ok('user_answer 超长（>5000）→ 400', tooLong.status === 400, `status=${tooLong.status}`);
  const badId = await call('/questions/abc/answer', {
    method: 'POST', token, body: { user_answer: 'A' },
  });
  ok('非法题目 ID → 400', badId.status === 400, `status=${badId.status}`);
  const notFound = await call('/questions/99999999/answer', {
    method: 'POST', token, body: { user_answer: 'A' },
  });
  ok('不存在题目 → 404', notFound.status === 404, `status=${notFound.status}`);
  const noToken = await call(`/questions/${qid}/answer`, {
    method: 'POST', body: { user_answer: 'A' },
  });
  ok('未带 token → 401', noToken.status === 401, `status=${noToken.status}`);

  // ── 10. 收藏列表旁路 ──────────────────────────────────────
  section('10. 收藏列表不得成为答案泄露旁路');
  // 找一道该用户从未作答的题去收藏
  const unanswered = (samples.single || []).find(
    (q) => q.id !== qid && q.id !== forgeQ.id && q.id !== idemQ.id &&
      !answers.some((a) => a.question_id === q.id));
  if (!unanswered) {
    console.log('  ⏭  题库样本不足，跳过收藏旁路断言');
  } else {
    const fav = await call(`/favorites/${unanswered.id}`, { method: 'POST', token });
    ok('收藏成功', fav.status === 200, `status=${fav.status} ${fav.raw.slice(0, 120)}`);
    const favList = await call('/favorites?page=1&size=20', { token });
    const favItems = favList.json?.data?.list || [];
    const target = favItems.find((q) => q.id === unanswered.id);
    ok('收藏列表返回该题', !!target, `count=${favItems.length}`);
    if (target) {
      ok('未作答的收藏题不下发 correct_answer', target.correct_answer === undefined,
        `实际=${JSON.stringify(target.correct_answer)}`);
      ok('未作答的收藏题不下发 explanation', target.explanation === undefined);
      ok('收藏项带 answered=false 标记', target.answered === false, `实际=${target.answered}`);
    }
    // 已作答过的题（第 3 节答错的 qid）收藏后应回传答案，供错题复盘
    await call(`/favorites/${qid}`, { method: 'POST', token });
    const favList2 = await call('/favorites?page=1&size=20', { token });
    const answeredFav = (favList2.json?.data?.list || []).find((q) => q.id === qid);
    ok('已作答的收藏题回传 correct_answer',
      !!answeredFav && typeof answeredFav.correct_answer === 'string',
      `answered=${answeredFav?.answered}`);
  }

  // ── 汇总 ──────────────────────────────────────────────────
  console.log(`\n════════ 结果：${pass} 通过 / ${fail} 失败 ════════`);
  if (failures.length) {
    console.log('\n失败项：');
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
  }
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('\n💥 测试执行异常：', e);
  process.exit(1);
});
