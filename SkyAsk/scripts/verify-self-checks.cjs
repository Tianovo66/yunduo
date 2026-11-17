// Runs real self-check routes + rules using a synthetic in-memory account. Never imports DB/config.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const express = require('../server/node_modules/express');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { timestamp } = require('../server/utils/selfChecks');
const output = path.resolve(__dirname, '../output/self-checks');
fs.mkdirSync(output, { recursive: true });
const mock = (name, exports) => { const id = require.resolve(name); require.cache[id] = { id, filename: id, loaded: true, exports }; };

(async () => {
  let now = Date.now(); const rows = new Map();
  const { createPractice } = await import('../../tools/original-practice-plugin/src/practice.js');
  const practice = createPractice({ key: randomBytes(32), now: () => now });
  // The route's clock is normally Date.now; use a test-only controlled clock for the 24h scenario.
  const real = require('../server/utils/selfChecks');
  mock('../server/utils/selfChecks', { ...real, createSelfCheckService: deps => real.createSelfCheckService({ ...deps, now: () => now }) });
  const repo = {
    get: async (userId, id) => rows.get(id)?.user_id === userId ? structuredClone(rows.get(id)) : null,
    create: async row => { rows.set(row.id, structuredClone(row)); return row; },
    lock: async (userId, id, fn) => { assert.equal(rows.get(id).user_id, userId); return fn(structuredClone(rows.get(id))); },
    saveHint: async row => { rows.get(row.id).hint_used = true; },
    saveResult: async (row, result) => { Object.assign(rows.get(row.id), { result_json: result, graded_at: result.graded_at, review_due_at: result.review_due_at }); },
    list: async userId => {
      const recent = [...rows.values()].filter(r => r.user_id === userId).reverse(); const counts = {};
      for (const r of recent) if (r.result_json) counts[r.result_json.evidence_code] = (counts[r.result_json.evidence_code] ?? 0) + 1;
      return { recent, counts };
    },
    latestGraded: async userId => { const latest = new Map(); for (const r of rows.values()) if (r.user_id === userId && r.result_json) latest.set(r.topic, r); return [...latest.values()]; },
  };
  mock('../server/db/selfChecks', repo); mock('../server/utils/selfCheckPractice', practice);
  const app = express(); app.use(express.json());
  app.use((req, res, next) => { req.user = { id: 9001, ...(req.headers['x-test-service'] ? { service: true } : {}) }; next(); });
  app.use('/api/v1/learning/self-checks', require('../server/routes/selfChecks'));
  app.use((err, req, res, _next) => res.status(500).json({ code: 500, message: err.message }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const backend = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    const forbidden = await fetch(backend + '/api/v1/learning/self-checks', { headers: { 'x-test-service': '1' } });
    assert.equal(forbidden.status, 403);
    browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
    const context = await browser.newContext();
    await context.addInitScript(() => localStorage.setItem('auth_user', JSON.stringify({ id: 9001, username: 'synthetic-check' })));
    const chatBodies = [];
    let failNextStart = true, failNextAnswer = true;
    await context.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.includes('/learning/self-checks')) {
        if (route.request().method() === 'POST' && url.pathname.endsWith('/self-checks') && failNextStart) {
          failNextStart = false; return route.fulfill({ status: 503, json: { code: 503, message: '合成故障：出题暂不可用，请重试。' } });
        }
        if (url.pathname.endsWith('/answer') && failNextAnswer) {
          failNextAnswer = false; return route.fulfill({ status: 503, json: { code: 503, message: '合成故障：提交暂不可用，请重试。' } });
        }
        const response = await route.fetch({ url: backend + url.pathname }); return route.fulfill({ response });
      }
      if (url.pathname.endsWith('/auth/refresh')) return route.fulfill({ json: { code: 0, data: { token: 'synthetic-token' } } });
      if (url.pathname.endsWith('/ai/chat')) {
        chatBodies.push(route.request().postDataJSON());
        return route.fulfill({ contentType: 'text/event-stream', body: 'data: {"type":"chunk","content":"请先核对你列式中的单位。"}\n\ndata: {"type":"done"}\n\n' });
      }
      return route.fulfill({ json: { code: 0, data: {} } });
    });
    const page = await context.newPage(); const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.setViewportSize({ width: 344, height: 740 });
    await page.goto('http://127.0.0.1:5178/#/chat');
    await page.getByRole('link', { name: '检查理解 · 飞行原理三类自测' }).click();
    await page.getByRole('button', { name: '开始一道自测', exact: true }).click();
    await page.getByRole('button', { name: '重新出题', exact: true }).click();
    const pending = () => [...rows.values()].at(-1);
    const expected = () => practice.grade({ question_token: pending().question_token, answer: 0 }).expected_answer;
    await page.getByLabel('你的答案', { exact: false }).fill(String(expected()));
    await page.getByLabel('列式或判断依据', { exact: true }).fill('先统一速度单位，再用V/a求马赫数。');
    await page.getByRole('radio', { name: '还不确定', exact: true }).check();
    await page.getByRole('button', { name: '提交首次作答', exact: true }).click();
    await page.getByRole('button', { name: '重试提交首次作答', exact: true }).waitFor();
    assert.equal(await page.getByLabel('列式或判断依据', { exact: true }).inputValue(), '先统一速度单位，再用V/a求马赫数。');
    await page.screenshot({ path: path.join(output, 'retry-phone.png'), fullPage: true });
    await page.getByRole('button', { name: '重试提交首次作答', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '答对，但自述仍不确定' }).waitFor();
    assert.equal(pending().result_json.evidence_code, 'uncertain_correct');
    const originalId = pending().id;
    await page.getByRole('button', { name: '换一道变式检查理解' }).click();
    await page.getByRole('heading', { name: /同知识点变式/ }).waitFor();
    await page.getByRole('button', { name: '看一个提示（会记录使用情况）' }).click();
    await page.getByRole('status').filter({ hasText: '提示已计入' }).waitFor();
    await page.getByLabel('你的答案', { exact: false }).fill(String(expected()));
    await page.getByLabel('列式或判断依据', { exact: true }).fill('先用M乘以声速，再换算km/h。');
    await page.getByRole('radio', { name: '有把握', exact: true }).check();
    await page.getByRole('button', { name: '提交首次作答', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '使用站内提示后答对' }).waitFor();
    assert.equal(pending().result_json.evidence_code, 'supported_correct');
    assert.equal(pending().parent_id, originalId);
    const linkedId = pending().id;
    await page.getByRole('link', { name: '带着这次作答问云朵' }).click();
    await page.getByText('来自学习自测 · 提问时带入题目、首次作答与文字依据').waitFor();
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await page.getByText('请先核对你列式中的单位。', { exact: true }).waitFor();
    assert.equal(chatBodies.at(-1).self_check_id, linkedId);
    now += 86400000;
    await page.goto('http://127.0.0.1:5178/#/chat/self-checks');
    await page.getByRole('button', { name: '复查：马赫数与真空速', exact: true }).click();
    await page.getByRole('heading', { name: /间隔复查/ }).waitFor();
    await page.getByLabel('你的答案', { exact: false }).fill(String(expected()));
    await page.getByLabel('列式或判断依据', { exact: true }).fill('我先核对单位，再根据马赫数关系计算。');
    await page.getByRole('radio', { name: '有把握', exact: true }).check();
    await page.getByRole('button', { name: '提交首次作答', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '间隔复查答对，未用站内提示' }).waitFor();
    assert.equal(pending().result_json.evidence_code, 'review_correct');
    const counts = page.getByRole('region', { name: '学习证据记录' });
    for (const label of ['答对但仍不确定', '提示后答对', '间隔复查答对']) {
      const row = counts.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) });
      await row.getByText('1 次', { exact: true }).waitFor();
    }
    for (const [name, width, height] of [['phone', 344, 740], ['desktop', 1280, 900]]) {
      await page.setViewportSize({ width, height });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
    }
    const expiryPage = await context.newPage();
    await expiryPage.setViewportSize({ width: 344, height: 740 });
    await expiryPage.clock.install({ time: new Date(now) });
    await expiryPage.goto('http://127.0.0.1:5178/#/chat/self-checks');
    await expiryPage.getByRole('button', { name: '开始一道自测', exact: true }).click();
    await expiryPage.getByLabel('列式或判断依据', { exact: true }).fill('到期前写下的依据，应继续保留。');
    await expiryPage.clock.fastForward(1800001);
    await expiryPage.getByText('本题已过期，原作答保留在页面，未计入记录。', { exact: true }).waitFor();
    assert.ok(await expiryPage.getByRole('button', { name: '提交首次作答', exact: true }).isDisabled());
    assert.equal(await expiryPage.getByLabel('列式或判断依据', { exact: true }).inputValue(), '到期前写下的依据，应继续保留。');
    await expiryPage.screenshot({ path: path.join(output, 'expired-phone.png'), fullPage: true });
    now += 1800001;
    await expiryPage.getByRole('button', { name: '重新出一道自测', exact: true }).click();
    await expiryPage.getByLabel('你的答案', { exact: false }).waitFor();
    assert.equal(await expiryPage.getByText('本题已过期，原作答保留在页面，未计入记录。', { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    const report = { passed: true, synthetic_account: true, real_rules_and_routes: true, live_database_used: false,
      controlled_24h_clock: true, checks: ['account service access blocked', 'start/answer outage recovery', 'answer/reason retained on retry', 'uncertainty retained', 'hint evidence retained', 'first answer saved', 'variation linked', 'cloud context linked', '24h review linked', 'evidence counts rendered correctly', 'live expiry disables submission', 'expired question can regenerate', '344/1280px no overflow'], record_count: rows.size };
    fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify(report, null, 2));
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(e => { process.stderr.write(String(e.stack) + '\n'); process.exitCode = 1; });
