// Integration checks use an isolated mock frame, not a fabricated agent reply.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.EMBED_TEST_BASE || 'http://127.0.0.1:5188';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const out = path.resolve('output/nuwa-embed/checks'); fs.mkdirSync(out, { recursive: true });
  const results = [];
  try {
    for (const width of [375, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      await context.route('**/api/**', route => route.fulfill({ status: 401, contentType: 'application/json', body: '{"code":401,"message":"unauthorized"}' }));
      let loads = 0;
      await context.route('https://agent.nuwax.com/app/*', route => {
        loads++;
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><p>隔离测试页面：不调用智能体</p>' });
      });
      const page = await context.newPage();
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.goto(base + '/#/');
      await page.getByRole('heading', { name: '飞问 · 云朵' }).waitFor();
      assert.match(page.url(), /#\/agent/);
      const guide = page.locator('iframe[title*="学习版"]');
      await guide.waitFor(); assert.equal(await guide.getAttribute('src'), 'https://agent.nuwax.com/app/33295753');
      await page.getByRole('button', { name: '快速版', exact: true }).click();
      const speed = page.locator('iframe[title*="快速版"]'); await speed.waitFor();
      assert.equal(await speed.getAttribute('src'), 'https://agent.nuwax.com/app/33301418');
      await page.getByRole('button', { name: '学习版', exact: true }).click();
      assert.equal(await page.locator('iframe').count(), 2);
      assert.equal(loads, 2, 'mode switching must preserve mounted frames');
      assert.equal(await page.getByRole('link', { name: '新窗口打开' }).getAttribute('href'), 'https://agent.nuwax.com/app/33295753');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      assert.equal(overflow, false);
      await page.screenshot({ path: path.join(out, `public-${width}.png`), fullPage: true });
      await page.getByRole('button', { name: '重新载入云朵学习版' }).click();
      await page.waitForFunction(() => document.querySelector('iframe[title*="学习版"]') !== null);
      await page.getByRole('link', { name: '进入飞问刷题' }).click();
      await page.waitForURL('**/#/login');
      assert.equal(errors.length, 0, errors.join('\n'));
      results.push({ width, publicWithoutFlyaskLogin: true, correctAgentIds: true, preservesFrames: true, protectedQuizStillRequiresLogin: true, noHorizontalOverflow: true });
      await context.close();
    }
    fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ isolatedFrame: true, results }, null, 2));
    console.log(JSON.stringify(results));
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
