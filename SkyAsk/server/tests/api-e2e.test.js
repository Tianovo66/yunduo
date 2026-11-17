/**
 * 端到端接口连通性测试
 * ============================================================
 * 前提：后端服务已在 http://localhost:3456 运行（node index.js）
 * 运行：node tests/api-e2e.test.js
 *
 * 覆盖：
 *   1. 健康检查 / 注册 / 登录
 *   2. 题目列表与详情（含答案剥离验证）
 *   3. 五种题型的单题作答判分（含填空部分分、大题人工复核）
 *   4. 整卷提交（加权总分）
 *   5. admin 鉴权（普通用户 403）
 *   6. admin 题目 CRUD 全流程 + 删除影响面确认
 *   7. 边界与非法输入
 */
const BASE = process.env.API_BASE || 'http://localhost:3456';

let pass = 0;
let fail = 0;
const failures = [];

function assert(cond, name, extra) {
  if (cond) {
    pass += 1;
  } else {
    fail += 1;
    failures.push(`${name}${extra ? ' → ' + JSON.stringify(extra) : ''}`);
    console.log(`  ❌ ${name}`, extra === undefined ? '' : extra);
  }
}

function section(t) {
  console.log(`\n── ${t}`);
}

async function req(method, path, { token, body, raw } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* 非 JSON 响应 */
  }
  return raw ? { status: res.status, json } : { status: res.status, ...(json || {}) };
}

/** 生成唯一用户名，避免多次运行冲突 */
function uniq(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

async function main() {
  console.log('端到端接口测试 —— ' + BASE);

  // ============================================================
  section('1. 健康检查与认证');
  // ============================================================
  const health = await req('GET', '/api/health');
  assert(health.code === 0, '健康检查返回 code=0', health);

  const uname = uniq('e2e');
  const reg = await req('POST', '/api/auth/register', {
    body: { username: uname, password: 'Test@12345' },
  });
  assert(reg.code === 0 || reg.status === 200 || reg.status === 201, '普通用户注册成功', reg);

  const login = await req('POST', '/api/auth/login', {
    body: { username: uname, password: 'Test@12345' },
  });
  assert(login.code === 0, '普通用户登录成功', login);
  const userToken = login.data?.token || login.data?.access_token || reg.data?.token;
  assert(!!userToken, '登录返回 token');

  // 管理员登录
  // 前置条件：需存在一个 admin 角色账号。首次运行请执行：
  //   curl -X POST http://localhost:3456/api/auth/register -H "Content-Type: application/json" \
  //        -d '{"username":"e2e_admin","password":"Test@12345"}'
  //   node scripts/set-role.js --user e2e_admin --role admin
  const adminLogin = await req('POST', '/api/auth/login', {
    body: { username: process.env.ADMIN_USER || 'e2e_admin', password: process.env.ADMIN_PASS || 'Test@12345' },
  });
  const adminToken = adminLogin.data?.token || adminLogin.data?.access_token;
  const hasAdmin = !!adminToken;
  if (!hasAdmin) {
    console.log('  ⚠️  管理员登录失败，admin 相关用例将跳过：', adminLogin.message || adminLogin.status);
  } else {
    assert(true, '管理员登录成功');
  }

  const noAuth = await req('GET', '/api/questions');
  assert(noAuth.status === 401, '未带 token 访问受保护接口返回 401', noAuth.status);

  // ============================================================
  section('2. 题目列表与详情');
  // ============================================================
  const list = await req('GET', '/api/questions?page=1&size=50', { token: userToken });
  assert(list.code === 0, '题目列表返回成功', list.message);
  const items = list.data?.list || [];
  assert(items.length > 0, '题目列表非空', items.length);
  assert(
    items.every((q) => q.correct_answer === undefined && q.explanation === undefined),
    '列表接口已剥离答案与解析'
  );
  // 🔴 回归：scoring_rubric 里逐条列着大题得分关键词，等同答案，绝不能下发
  assert(
    items.every((q) => q.scoring_rubric === undefined),
    '列表接口已剥离大题评分标准 scoring_rubric（防泄题）',
    items.filter((q) => q.scoring_rubric !== undefined).map((q) => q.id)
  );

  // 按题型抓取样本
  // ❌ 旧实现：从第一页 items 里按题型挑样本 —— 依赖"第一页恰好覆盖 5 种题型"，
  //    这是数据巧合而非契约：2026-08-07 题库重灌（262 条同秒新题）后第一页全为单选，
  //    断言必然失败（SQLite/MySQL 行为一致，与迁移无关）。
  // 现改为按题型逐类拉取（接口本就支持 type 筛选），断言的是"题库存在该题型样本"，
  // 与分页组成彻底解耦。
  const byType = {};
  for (const t of ['single', 'multiple', 'judge', 'fill', 'essay']) {
    const r = await req('GET', `/api/questions?type=${t}&size=1`, { token: userToken });
    const item = r.data?.list?.[0];
    assert(!!item, `题库中存在 ${t} 类型样本`);
    if (item) byType[t] = item;
  }

  const essayList = await req('GET', '/api/questions?type=essay', { token: userToken });
  assert(essayList.code === 0, 'type=essay 筛选不再被 400 拒绝', essayList.message);

  const badType = await req('GET', '/api/questions?type=notexist', { token: userToken });
  assert(badType.status === 400, '非法题型筛选返回 400', badType.status);

  if (byType.single) {
    const d = await req('GET', `/api/questions/${byType.single.id}`, { token: userToken });
    assert(d.code === 0, '题目详情返回成功', d.message);
    assert(Array.isArray(d.data?.options) && d.data.options.length >= 2, '单选题详情带选项');
    if (d.data?.answered === false) {
      assert(d.data.correct_answer === undefined, '未作答时详情不下发答案');
    }
  }

  const notFound = await req('GET', '/api/questions/99999999', { token: userToken });
  assert(notFound.status === 404, '不存在的题目返回 404', notFound.status);

  // ============================================================
  section('3. 五题型单题作答判分');
  // ============================================================

  // 3.1 单选：正确
  if (byType.single) {
    const q = byType.single;
    const full = await req('GET', `/api/questions/${q.id}`, { token: userToken });
    const labels = (full.data?.options || []).map((o) => o.label);
    const r = await req('POST', `/api/questions/${q.id}/answer`, {
      token: userToken,
      body: { user_answer: labels[0], used_time: 10, client_uuid: uniq('u') },
    });
    assert(r.code === 0, '单选作答提交成功', r.message);
    assert(typeof r.data?.is_correct === 'boolean', '单选返回 is_correct');
    assert(typeof r.data?.score === 'number', '单选返回 score 字段');
    assert(typeof r.data?.max_score === 'number', '单选返回 max_score 字段');
    assert(!!r.data?.correct_answer, '作答后回传标准答案');
  }

  // 3.2 多选：全对 / 半对
  if (byType.multiple) {
    const q = byType.multiple;
    const r1 = await req('POST', `/api/questions/${q.id}/answer`, {
      token: userToken,
      body: { user_answer: 'ABD', client_uuid: uniq('u') },
    });
    assert(r1.code === 0, '多选作答提交成功', r1.message);
    // 顺序无关性
    const r2 = await req('POST', `/api/questions/${q.id}/answer`, {
      token: userToken,
      body: { user_answer: 'DBA', client_uuid: uniq('u') },
    });
    assert(
      r1.data?.is_correct === r2.data?.is_correct,
      '多选判分与选项顺序无关',
      { abd: r1.data?.is_correct, dba: r2.data?.is_correct }
    );
  }

  // 3.3 填空：部分分
  if (byType.fill) {
    // 找多空的那道题
    const fillCandidates = items.filter((q) => q.question_type === 'fill');
    let multiBlank = null;
    for (const c of fillCandidates) {
      if ((c.blank_count || 0) >= 2) { multiBlank = c; break; }
    }
    const target = multiBlank || byType.fill;

    const rWrong = await req('POST', `/api/questions/${target.id}/answer`, {
      token: userToken,
      body: { user_answer: JSON.stringify(['完全不对', '也不对', '还是不对']), client_uuid: uniq('u') },
    });
    assert(rWrong.code === 0, '填空作答提交成功', rWrong.message);
    assert(rWrong.data?.is_correct === false, '填空全错判为不正确');
    assert(rWrong.data?.score === 0, '填空全错得 0 分', rWrong.data?.score);
    assert(Array.isArray(rWrong.data?.detail?.blanks), '填空返回逐空明细');

    if (multiBlank) {
      // 只答对第一空 → 应拿到部分分
      const ansArr = JSON.parse(rWrong.data.correct_answer);
      const firstRight = ansArr.map((b, i) => (i === 0 ? (Array.isArray(b) ? b[0] : b) : 'xxx'));
      const rPart = await req('POST', `/api/questions/${multiBlank.id}/answer`, {
        token: userToken,
        body: { user_answer: JSON.stringify(firstRight), client_uuid: uniq('u') },
      });
      assert(rPart.data?.score > 0, '填空答对部分空可得部分分', rPart.data?.score);
      assert(rPart.data?.score < rPart.data?.max_score, '部分分小于满分', rPart.data);
      assert(rPart.data?.is_correct === false, '未全对时 is_correct 为 false');
    }
  }

  // 3.4 大题：关键词命中 + 无评分标准转人工
  // C 端已剥离 scoring_rubric，因此从 admin 接口取评分标准，
  // 再据此反推一个「必然全命中」的答案 —— 避免测试答案与题目内容错配导致误报。
  const essays = items.filter((q) => q.question_type === 'essay');
  if (essays.length > 0 && hasAdmin) {
    const adminEssays = [];
    for (const e of essays) {
      const full = await req('GET', `/api/admin/questions/${e.id}`, { token: adminToken });
      if (full.code === 0) adminEssays.push(full.data);
    }
    assert(adminEssays.length === essays.length, 'admin 可读取全部大题详情');

    const withRubric = adminEssays.find((q) => q.scoring_rubric);
    if (withRubric) {
      // 从 rubric 里把所有关键词拼成答案，保证 100% 命中
      let rubric = withRubric.scoring_rubric;
      if (typeof rubric === 'string') { try { rubric = JSON.parse(rubric); } catch { rubric = null; } }
      const perfect = (rubric?.keywords || []).map((k) => k.text).join('，');

      const rGood = await req('POST', `/api/questions/${withRubric.id}/answer`, {
        token: userToken,
        body: { user_answer: perfect || '标准答案', client_uuid: uniq('u') },
      });
      assert(rGood.code === 0, '大题作答提交成功（不再被 500 字上限拒绝）', rGood.message);
      assert(typeof rGood.data?.ratio === 'number', '大题返回命中率 ratio');
      assert(rGood.data?.ratio === 1, '关键词全命中时 ratio = 1', rGood.data?.ratio);
      assert(rGood.data?.is_correct === true, '关键词全命中判为正确', rGood.data);

      const rBad = await req('POST', `/api/questions/${withRubric.id}/answer`, {
        token: userToken,
        body: { user_answer: '完全无关的胡乱作答内容', client_uuid: uniq('u') },
      });
      assert(rBad.data?.score < rGood.data?.score, '大题答得越差分数越低', {
        good: rGood.data?.score, bad: rBad.data?.score,
      });
      assert(rBad.data?.score === 0, '零命中大题得 0 分', rBad.data?.score);
    }

    const noRubric = adminEssays.find((q) => !q.scoring_rubric);
    if (noRubric) {
      const rM = await req('POST', `/api/questions/${noRubric.id}/answer`, {
        token: userToken,
        body: { user_answer: '型号合格审定、生产许可审定、适航证颁发。', client_uuid: uniq('u') },
      });
      assert(rM.data?.needs_manual_review === true, '无评分标准的大题标记为待人工复核', rM.data);
    }
  }

  // 3.5 长文本边界
  if (essays.length > 0) {
    const tooLong = await req('POST', `/api/questions/${essays[0].id}/answer`, {
      token: userToken,
      body: { user_answer: 'x'.repeat(5001), client_uuid: uniq('u') },
    });
    assert(tooLong.status === 400, '超过 5000 字的作答被拒绝', tooLong.status);

    const ok4999 = await req('POST', `/api/questions/${essays[0].id}/answer`, {
      token: userToken,
      body: { user_answer: '迎角'.repeat(100), client_uuid: uniq('u') },
    });
    assert(ok4999.code === 0, '长度合法的长文本作答被接受', ok4999.message);
  }

  // 3.6 幂等
  if (byType.single) {
    const uuid = uniq('idem');
    const a = await req('POST', `/api/questions/${byType.single.id}/answer`, {
      token: userToken, body: { user_answer: 'A', client_uuid: uuid },
    });
    const b = await req('POST', `/api/questions/${byType.single.id}/answer`, {
      token: userToken, body: { user_answer: 'A', client_uuid: uuid },
    });
    assert(a.code === 0 && b.code === 0, '相同 client_uuid 重复提交不报错');
  }

  // ============================================================
  section('4. 整卷提交');
  // ============================================================
  const examAnswers = [];
  for (const t of ['single', 'multiple', 'judge', 'fill', 'essay']) {
    const q = byType[t];
    if (!q) continue;
    let ua = 'A';
    if (t === 'multiple') ua = 'ABD';
    if (t === 'fill') ua = JSON.stringify(['1013.25']);
    if (t === 'essay') ua = '迎角超过临界迎角导致气流分离，改出应推杆减小迎角并加油门。';
    examAnswers.push({ question_id: q.id, user_answer: ua, used_time: 20, client_uuid: uniq('ex') });
  }
  const submit = await req('POST', '/api/exam/submit', { token: userToken, body: { answers: examAnswers } });
  assert(submit.code === 0, '整卷提交成功', submit.message);
  assert(typeof submit.data?.got_score === 'number', '整卷返回实得分 got_score');
  assert(typeof submit.data?.full_score === 'number', '整卷返回满分 full_score');
  assert(submit.data?.score >= 0 && submit.data?.score <= 100, '整卷百分制得分在 0-100', submit.data?.score);
  assert(
    Array.isArray(submit.data?.details) && submit.data.details.every((d) => 'max_score' in d),
    '整卷明细每题带 max_score'
  );

  const tooMany = await req('POST', '/api/exam/submit', {
    token: userToken,
    body: { answers: new Array(201).fill({ question_id: 1, user_answer: 'A' }) },
  });
  assert(tooMany.status === 400, '整卷提交超过 200 条被拒绝', tooMany.status);

  // ============================================================
  section('5. admin 鉴权');
  // ============================================================
  const forbidden = await req('GET', '/api/admin/overview', { token: userToken });
  assert(forbidden.status === 403, '普通用户访问 admin 接口返回 403', forbidden.status);

  const adminNoToken = await req('GET', '/api/admin/overview');
  assert(adminNoToken.status === 401, '无 token 访问 admin 接口返回 401', adminNoToken.status);

  if (!hasAdmin) {
    console.log('\n⚠️  跳过 admin CRUD 用例（管理员登录失败）');
    report();
    return;
  }

  // ============================================================
  section('6. admin 题目 CRUD');
  // ============================================================
  const meta = await req('GET', '/api/admin/meta', { token: adminToken });
  assert(meta.code === 0, 'admin meta 返回成功', meta.message);
  assert(
    Array.isArray(meta.data?.types) && meta.data.types.length === 5,
    'meta 返回 5 种题型',
    meta.data?.types?.length
  );

  const overview = await req('GET', '/api/admin/overview', { token: adminToken });
  assert(overview.code === 0, 'admin overview 返回成功', overview.message);
  assert(typeof overview.data?.totals?.questions === 'number', 'overview 返回题目总数', overview.data);
  assert(Array.isArray(overview.data?.byType), 'overview 返回题型分布');
  assert(typeof overview.data?.health?.essayWithoutRubric === 'number', 'overview 返回数据健康检查');

  const adminList = await req('GET', '/api/admin/questions?page=1&size=5', { token: adminToken });
  assert(adminList.code === 0, 'admin 题目列表返回成功', adminList.message);
  assert(
    (adminList.data?.list || []).every((q) => q.correct_answer !== undefined),
    'admin 列表带答案（与 C 端相反）'
  );

  // 6.1 创建单选
  const createSingle = await req('POST', '/api/admin/questions', {
    token: adminToken,
    body: {
      question_type: 'single',
      stem: '[E2E] 测试单选题：1 + 1 = ?',
      difficulty: 1,
      correct_answer: 'B',
      explanation: 'E2E 自动化测试数据',
      score: 1,
      options: [
        { label: 'A', content: '1' },
        { label: 'B', content: '2' },
        { label: 'C', content: '3' },
      ],
    },
  });
  assert(createSingle.status === 201 || createSingle.code === 0, '创建单选题成功', createSingle);
  const newId = createSingle.data?.id;
  assert(!!newId, '创建返回新题目 ID');

  // 6.2 跨字段校验：答案不在选项中
  const badAnswer = await req('POST', '/api/admin/questions', {
    token: adminToken,
    body: {
      question_type: 'single',
      stem: '[E2E] 非法答案',
      correct_answer: 'Z',
      options: [{ label: 'A', content: '1' }, { label: 'B', content: '2' }],
    },
  });
  assert(badAnswer.status === 400, '答案不在选项标签中被拒绝', badAnswer.status);

  // 6.3 单选给了两个答案
  const multiOnSingle = await req('POST', '/api/admin/questions', {
    token: adminToken,
    body: {
      question_type: 'single',
      stem: '[E2E] 单选给两个答案',
      correct_answer: 'AB',
      options: [{ label: 'A', content: '1' }, { label: 'B', content: '2' }],
    },
  });
  assert(multiOnSingle.status === 400, '单选题给多个答案被拒绝', multiOnSingle.status);

  // 6.4 多选只给一个答案
  const singleOnMulti = await req('POST', '/api/admin/questions', {
    token: adminToken,
    body: {
      question_type: 'multiple',
      stem: '[E2E] 多选只给一个答案',
      correct_answer: 'A',
      options: [{ label: 'A', content: '1' }, { label: 'B', content: '2' }],
    },
  });
  assert(singleOnMulti.status === 400, '多选题只给 1 个答案被拒绝', singleOnMulti.status);

  // 6.5 填空题：答案数与 blank_count 不符
  const fillMismatch = await req('POST', '/api/admin/questions', {
    token: adminToken,
    body: {
      question_type: 'fill',
      stem: '[E2E] 填空 ______ ______',
      correct_answer: JSON.stringify(['只有一个']),
      blank_count: 2,
    },
  });
  assert(fillMismatch.status === 400, '填空题答案数与空数不符被拒绝', fillMismatch.status);

  // 6.6 创建填空题（合法）
  const createFill = await req('POST', '/api/admin/questions', {
    token: adminToken,
    body: {
      question_type: 'fill',
      stem: '[E2E] 填空：ISA 海平面温度 ______ ℃，气压 ______ hPa',
      correct_answer: JSON.stringify([['15'], ['1013.25', '1013']]),
      score: 2,
    },
  });
  assert(createFill.status === 201 || createFill.code === 0, '创建填空题成功', createFill);
  const fillId = createFill.data?.id;
  assert(createFill.data?.blank_count === 2, '填空题 blank_count 自动推导为 2', createFill.data?.blank_count);

  // 6.7 创建大题
  const createEssay = await req('POST', '/api/admin/questions', {
    token: adminToken,
    body: {
      question_type: 'essay',
      stem: '[E2E] 大题：简述升力产生原理',
      correct_answer: '伯努利定律与牛顿第三定律共同解释升力。',
      score: 5,
      scoring_rubric: {
        keywords: [
          { text: '伯努利', aliases: ['Bernoulli'], weight: 2 },
          { text: '压差', aliases: ['压强差'], weight: 1 },
        ],
        passRatio: 0.6,
      },
    },
  });
  assert(createEssay.status === 201 || createEssay.code === 0, '创建大题成功', createEssay);
  const essayId = createEssay.data?.id;

  // 6.8 大题 rubric 非法
  const badRubric = await req('POST', '/api/admin/questions', {
    token: adminToken,
    body: {
      question_type: 'essay',
      stem: '[E2E] 非法 rubric',
      correct_answer: 'x',
      scoring_rubric: { keywords: [], passRatio: 5 },
    },
  });
  assert(badRubric.status === 400, '大题非法评分标准被拒绝', badRubric.status);

  // 6.9 判分预览
  const preview = await req('POST', '/api/admin/questions/preview-grade', {
    token: adminToken,
    body: {
      question_type: 'essay',
      correct_answer: '参考答案',
      score: 5,
      scoring_rubric: { keywords: [{ text: '伯努利', weight: 1 }], passRatio: 0.6 },
      user_answer: '根据伯努利定律，上下翼面产生压差。',
    },
  });
  assert(preview.code === 0, '草稿判分预览（未入库）返回成功', preview.message);
  assert(typeof preview.data?.score === 'number', '草稿判分预览返回得分', preview.data);
  assert(preview.data?.ratio === 1, '草稿预览关键词全命中 ratio=1', preview.data?.ratio);

  // 已入库题目的预览模式
  if (essayId) {
    const previewById = await req('POST', `/api/admin/questions/${essayId}/preview-grade`, {
      token: adminToken,
      body: { user_answer: '伯努利定律造成上下翼面压差' },
    });
    assert(previewById.code === 0, '已入库题目判分预览返回成功', previewById.message);
    assert(previewById.data?.question_id === essayId, '预览返回对应题目 ID', previewById.data?.question_id);
  }

  const previewBadType = await req('POST', '/api/admin/questions/preview-grade', {
    token: adminToken,
    body: { question_type: 'notexist', correct_answer: 'x', user_answer: 'y' },
  });
  assert(previewBadType.status === 400, '草稿预览非法题型被拒绝', previewBadType.status);

  // 6.10 更新
  const upd = await req('PUT', `/api/admin/questions/${newId}`, {
    token: adminToken,
    body: { difficulty: 3, explanation: 'E2E 已更新' },
  });
  assert(upd.code === 0, '局部更新题目成功', upd.message);
  assert(upd.data?.difficulty === 3, '难度已更新为 3', upd.data?.difficulty);
  assert(upd.data?.stem?.includes('[E2E]'), '局部更新未丢失题干');

  // 6.11 删除需二次确认
  const delNoConfirm = await req('DELETE', `/api/admin/questions/${newId}`, { token: adminToken });
  assert(delNoConfirm.status === 409, '删除不带 confirm 返回 409 影响面', delNoConfirm.status);
  assert(delNoConfirm.data?.impact !== undefined || delNoConfirm.message, '409 返回影响面信息');

  for (const id of [newId, fillId, essayId]) {
    if (!id) continue;
    const del = await req('DELETE', `/api/admin/questions/${id}?confirm=true`, { token: adminToken });
    assert(del.code === 0, `删除题目 ${id} 成功`, del.message);
  }
  const gone = await req('GET', `/api/admin/questions/${newId}`, { token: adminToken });
  assert(gone.status === 404, '删除后再查返回 404', gone.status);

  // 6.12 批量导入（全成功）
  const bulkOk = await req('POST', '/api/admin/questions/bulk', {
    token: adminToken,
    body: {
      items: [
        {
          question_type: 'judge', stem: '[E2E-BULK] 判断题 1', correct_answer: 'A',
          options: [{ label: 'A', content: '正确' }, { label: 'B', content: '错误' }],
        },
        {
          question_type: 'judge', stem: '[E2E-BULK] 判断题 2', correct_answer: 'B',
          options: [{ label: 'A', content: '正确' }, { label: 'B', content: '错误' }],
        },
      ],
    },
  });
  assert(bulkOk.code === 0, '批量导入成功', bulkOk.message);
  const bulkIds = bulkOk.data?.ids || [];
  assert(bulkIds.length === 2, '批量导入返回 2 个 ID', bulkIds);

  // 6.13 批量导入（有一条非法 → 全部回滚）
  const beforeCount = (await req('GET', '/api/admin/overview', { token: adminToken })).data?.totals?.questions;
  const bulkBad = await req('POST', '/api/admin/questions/bulk', {
    token: adminToken,
    body: {
      items: [
        {
          question_type: 'judge', stem: '[E2E-BULK] 合法的', correct_answer: 'A',
          options: [{ label: 'A', content: '正确' }, { label: 'B', content: '错误' }],
        },
        { question_type: 'single', stem: '[E2E-BULK] 非法的', correct_answer: 'Z', options: [] },
      ],
    },
  });
  assert(bulkBad.status === 400, '批量导入含非法条目返回 400', bulkBad.status);
  const afterCount = (await req('GET', '/api/admin/overview', { token: adminToken })).data?.totals?.questions;
  assert(beforeCount === afterCount, '批量导入失败后题库总数未变（已回滚）', { beforeCount, afterCount });

  // 清理批量导入数据
  for (const id of bulkIds) {
    await req('DELETE', `/api/admin/questions/${id}?confirm=true`, { token: adminToken });
  }

  // ============================================================
  section('7. admin 分类树 CRUD');
  // ============================================================
  const subj = await req('POST', '/api/admin/subjects', {
    token: adminToken, body: { name: '[E2E] 测试科目' },
  });
  assert(subj.code === 0 || subj.status === 201, '创建科目成功', subj);
  const subjId = subj.data?.id;

  const chap = await req('POST', '/api/admin/chapters', {
    token: adminToken, body: { name: '[E2E] 测试章节', subject_id: subjId },
  });
  assert(chap.code === 0 || chap.status === 201, '创建章节成功', chap);
  const chapId = chap.data?.id;

  const kp = await req('POST', '/api/admin/knowledge-points', {
    token: adminToken, body: { name: '[E2E] 测试知识点', chapter_id: chapId },
  });
  assert(kp.code === 0 || kp.status === 201, '创建知识点成功', kp);
  const kpId = kp.data?.id;

  const selfParent = await req('PUT', `/api/admin/chapters/${chapId}`, {
    token: adminToken, body: { parent_id: chapId },
  });
  assert(selfParent.status >= 400, '章节父节点指向自身被拒绝', selfParent.status);

  if (kpId) await req('DELETE', `/api/admin/knowledge-points/${kpId}`, { token: adminToken });
  if (chapId) await req('DELETE', `/api/admin/chapters/${chapId}`, { token: adminToken });
  if (subjId) {
    const dsub = await req('DELETE', `/api/admin/subjects/${subjId}`, { token: adminToken });
    assert(dsub.code === 0, '删除测试科目成功', dsub.message);
  }

  // ============================================================
  section('8. 非法输入边界');
  // ============================================================
  const badPage = await req('GET', '/api/admin/questions?size=999', { token: adminToken });
  assert(badPage.status === 400, 'size 超过 100 被拒绝', badPage.status);

  const badId = await req('GET', '/api/admin/questions/abc', { token: adminToken });
  assert(badId.status === 400, '非数字题目 ID 被拒绝', badId.status);

  const emptyStem = await req('POST', '/api/admin/questions', {
    token: adminToken,
    body: { question_type: 'single', stem: '   ', correct_answer: 'A', options: [{ label: 'A', content: '1' }, { label: 'B', content: '2' }] },
  });
  assert(emptyStem.status === 400, '空白题干被拒绝', emptyStem.status);

  const dupLabel = await req('POST', '/api/admin/questions', {
    token: adminToken,
    body: {
      question_type: 'single', stem: '[E2E] 重复标签', correct_answer: 'A',
      options: [{ label: 'A', content: '1' }, { label: 'A', content: '2' }],
    },
  });
  assert(dupLabel.status === 400, '重复选项标签被拒绝', dupLabel.status);

  report();
}

function report() {
  console.log(`\n${'='.repeat(50)}`);
  console.log(`通过 ${pass}，失败 ${fail}`);
  if (fail > 0) {
    console.log('\n失败用例：');
    failures.forEach((f, i) => console.log(`  ${i + 1}. ${f}`));
  }
  console.log('='.repeat(50));
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
  console.error('\n💥 测试执行异常:', e.message);
  console.error(e.stack);
  process.exit(1);
});
