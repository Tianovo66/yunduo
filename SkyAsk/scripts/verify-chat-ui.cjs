// Local browser regression. All API responses are synthetic; no backend is contacted.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const output = path.resolve(__dirname, '../output/chat-fixes');
fs.mkdirSync(output, { recursive: true });
const origin = 'http://127.0.0.1:5178';
const sample = '### 先看关键条件\n\n**先统一单位，再确定关系。**\n\n- 第一步：确认已知量。\n- 第二步：说明你的判断依据。\n\n你认为需要先检查哪个条件？\n\n[资料链接](https://example.test/' + 'long-path-'.repeat(25) + ')\n\n| 条件 | 状态 |\n| --- | --- |\n| 单位 | 待确认 |\n\n<script>window.chatXss = true</script>\n\n[危险链接](javascript:alert(1))';

(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  try {
    const context = await browser.newContext();
    await context.addInitScript(({ sample }) => {
      localStorage.setItem('auth_user', JSON.stringify({ id: 9001, username: 'synthetic-review' }));
      if (!localStorage.getItem('flyask_chat_threads_v2_9001')) {
        localStorage.setItem('flyask_chat_threads_v2_9001', JSON.stringify([{
          id: 'synthetic-thread', title: '教学对话排版检查', createdAt: Date.now(), updatedAt: Date.now(),
          messages: [{ role: 'user', content: '这一步我不确定，能给我一个提示吗？' },
            { role: 'assistant', content: sample, mode: 'guide' }],
        }]));
      }
    }, { sample });
    const requests = [];
    let truncateNext = false;
    await context.route('**/api/**', async route => {
      const url = route.request().url();
      if (url.endsWith('/auth/refresh')) return route.fulfill({ json: { code: 0, data: { token: 'synthetic-token' } } });
      if (url.endsWith('/ai/chat')) {
        requests.push(route.request().postDataJSON());
        if (truncateNext) {
          truncateNext = false;
          return route.fulfill({ contentType: 'text/event-stream', body: 'data: {"type":"chunk","content":"中断的回复"}\n\n' });
        }
        const content = '**测试回复**\n\n你会先检查哪个条件？';
        return route.fulfill({ contentType: 'text/event-stream', body:
          `data: ${JSON.stringify({ type: 'chunk', content })}\n\ndata: ${JSON.stringify({ type: 'done', full_content: content })}` });
      }
      return route.fulfill({ json: { code: 0, data: {} } });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    for (const [name, width, height] of [['phone', 344, 740], ['desktop', 1280, 900]]) {
      await page.setViewportSize({ width, height });
      await page.goto(origin + '/#/chat');
      await page.locator('.chat-markdown strong').first().waitFor();
      assert.equal(await page.locator('.chat-markdown h3').count(), 1);
      assert.equal(await page.locator('.chat-markdown table').count(), 1);
      assert.equal(await page.locator('.chat-markdown script').count(), 0);
      assert.equal(await page.locator('.chat-markdown a[href^="javascript:"]').count(), 0);
      assert.equal(await page.evaluate(() => window.chatXss), undefined);
      const sizes = await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth,
        input: document.querySelector('input[aria-label="向云朵提问"]').getBoundingClientRect().right }));
      assert.ok(sizes.document <= sizes.width, `${name}: document overflows ${JSON.stringify(sizes)}`);
      assert.ok(sizes.input <= sizes.width, `${name}: input is clipped`);
      const scroll = page.locator('.overscroll-contain');
      await scroll.evaluate(el => { el.scrollTop = 0; });
      await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 344, height: 740 });
    await page.getByRole('button', { name: '历史对话' }).click();
    await page.getByRole('button', { name: '+ 新对话', exact: true }).click();
    await page.getByRole('button', { name: '学习模式', exact: true }).click();
    const input = page.getByRole('textbox', { name: '向云朵提问' });
    await input.fill('请给我一个提示');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await page.getByText('测试回复', { exact: true }).waitFor();
    assert.equal(requests[0].mode, 'guide');
    assert.ok(requests[0].thread_id);
    assert.equal(await page.locator('.chat-markdown strong').count(), 1, 'chunks must not duplicate under StrictMode');
    const firstThread = requests[0].thread_id;
    await page.getByRole('button', { name: '历史对话' }).click();
    await page.getByRole('button', { name: '+ 新对话', exact: true }).click();
    truncateNext = true;
    await input.fill('测试重试');
    await page.getByRole('button', { name: '发送', exact: true }).click();
    await page.getByRole('button', { name: '重试', exact: true }).click();
    await page.getByText('测试回复', { exact: true }).waitFor();
    assert.notEqual(requests[1].thread_id, firstThread);
    assert.equal(requests[1].thread_id, requests[2].thread_id);
    const messages = await page.evaluate(() => JSON.parse(localStorage.getItem('flyask_chat_threads_v2_9001'))[0].messages);
    assert.equal(messages.filter(m => m.role === 'user').length, 1, 'retry must not duplicate user messages');
    assert.equal(messages.filter(m => m.role === 'assistant').length, 1);
    assert.equal(messages[1].isStreaming, false, 'EOF must not leave composer stuck');
    await page.goto(origin + '/#/chat?from=practice&questionId=12');
    await page.getByText('来自刷题 · 题目 #12', { exact: false }).waitFor();
    assert.equal(await input.inputValue(), '帮我理解这道题的思路。');
    assert.equal(errors.length, 0, errors.join('\n'));
    const report = { passed: true, syntheticOnly: true, checks: ['344px phone and desktop layout', 'Markdown structure and unsafe-link handling',
      'mode and thread payload', 'StrictMode chunk rendering', 'truncated-response recovery and retry', 'bound-question neutral wording'], screenshots: ['phone.png', 'desktop.png'] };
    fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
