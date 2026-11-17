// Isolated UI verification. Requires a local Vite server and Playwright.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const output = path.resolve(__dirname, '../output/agent-input-check');
  fs.mkdirSync(output, { recursive: true });
  const reports = [];
  try {
    for (const width of [375, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 850 }, permissions: ['camera', 'microphone'] });
      await context.addInitScript(() => {
        window.SpeechRecognition = class {
          start() { setTimeout(() => this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: '语音输入隔离测试' } }] }), 50); }
          stop() { this.onend?.(); } abort() { this.onend?.(); }
        };
      });
      const page = await context.newPage();
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      let requests = 0;
      await page.route('**/api/v1/ai/attachments', async route => {
        requests++;
        assert.match(route.request().headers()['content-type'], /multipart\/form-data; boundary=/);
        await route.fulfill({ json: { code: 0, data: { name: '隔离测试题目.txt', text: '已识别题干：37 + 26 = ?\n单位与图表条件待核对。', warning: '隔离测试识别结果' } } });
      });
      await page.goto((process.env.CHAT_CHECK_URL || 'http://127.0.0.1:5184') + '/output/agent-input-check/index.html');
      await page.getByRole('button', { name: '添加照片或文件', exact: true }).click();
      for (const name of ['拍照', '相册', '文件']) assert.equal(await page.getByRole('button', { name, exact: true }).count(), 1);
      await page.screenshot({ path: path.join(output, `menu-${width}.png`) });
      await page.keyboard.press('Escape');
      await page.locator('input[aria-label="选择题目文件"]').setInputFiles({ name: '题目.txt', mimeType: 'text/plain', buffer: Buffer.from('37 + 26 = ?') });
      await page.getByText(/已识别，请核对/).waitFor();
      await page.getByText(/核对／修改识别内容/).click();
      await page.getByRole('textbox', { name: '隔离测试题目.txt的识别内容' }).fill('核对后的题干：37 + 26 = ?');
      await page.screenshot({ path: path.join(output, `attachment-${width}.png`) });
      await page.getByRole('button', { name: '发送', exact: true }).click();
      assert.match(await page.getByTestId('sent').textContent(), /核对后的题干/);
      await page.getByRole('button', { name: '语音输入', exact: true }).click();
      await page.getByRole('textbox', { name: '向云朵提问' }).filter({ hasText: '' }).waitFor();
      await page.waitForFunction(() => document.querySelector('textarea[aria-label="向云朵提问"]').value.includes('语音输入隔离测试'));
      await page.getByRole('button', { name: '停止语音输入', exact: true }).click();
      await page.getByRole('button', { name: '添加照片或文件', exact: true }).click();
      await page.getByRole('button', { name: '拍照', exact: true }).click();
      await page.getByRole('button', { name: '拍照并识别', exact: true }).waitFor();
      await page.waitForFunction(() => !Array.from(document.querySelectorAll('button')).find(b => b.textContent === '拍照并识别')?.disabled);
      await page.getByRole('button', { name: '拍照并识别', exact: true }).click();
      await page.getByText(/已识别，请核对/).waitFor();
      assert.equal(await page.getByRole('img', { name: '隔离测试题目.txt' }).count(), 1);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert.equal(overflow, false); assert.deepEqual(errors, []); assert.equal(requests, 2);
      reports.push({ width, menu: true, uploadAndEdit: true, voiceEventFlow: true, cameraCapture: true, horizontalOverflow: false, browserErrors: errors });
      await context.close();
    }
    fs.writeFileSync(path.join(output, 'ui-check.json'), JSON.stringify({ isolated: true, realMicrophone: false, realCamera: false, reports }, null, 2));
    console.log(JSON.stringify(reports));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
