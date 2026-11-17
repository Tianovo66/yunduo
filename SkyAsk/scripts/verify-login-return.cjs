// Isolated HTTP/agent fixtures only; no real credentials or accounts.
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
(async () => {
  const root = path.resolve('output/nuwa-login-fix/web-dist');
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
    const target = file === root ? path.join(root, 'index.html') : file;
    if (!target.startsWith(root + path.sep) || !fs.existsSync(target)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', target.endsWith('.js') ? 'application/javascript' : target.endsWith('.css') ? 'text/css' : 'text/html');
    res.end(fs.readFileSync(target));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext();
    let logins = 0;
    await context.route('**/api/**', route => {
      if (route.request().url().endsWith('/auth/login')) {
        logins++;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ code: 0, data: { token: 'isolated-browser-test-only', user: { id: 999999, username: 'isolated' } } }) });
      }
      return route.fulfill({ status: 401, contentType: 'application/json', body: '{"code":401}' });
    });
    await context.route('https://agent.nuwax.com/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Isolated platform page; no agent invocation</p>' }));
    const page = await context.newPage();
    await page.goto(base + '/#/profile/about'); await page.waitForURL('**/#/login');
    await page.getByPlaceholder('请输入用户名').fill('isolated');
    await page.getByPlaceholder('请输入密码', { exact: true }).fill('isolated-test-password');
    await page.getByRole('button', { name: '登 录', exact: true }).click();
    await page.waitForURL('**/#/profile/about');
    await page.getByRole('heading', { name: '关于我们' }).waitFor();
    assert.equal(logins, 1);
    await page.goto(base + '/#/agent');
    const standalone = page.getByRole('link', { name: '独立登录并对话' });
    assert.equal(await standalone.getAttribute('href'), 'https://agent.nuwax.com/app/33295753');
    assert.equal(await standalone.getAttribute('target'), '_blank');
    await page.getByRole('button', { name: '快速版', exact: true }).click();
    assert.equal(await standalone.getAttribute('href'), 'https://agent.nuwax.com/app/33301418');
    await page.setViewportSize({ width: 375, height: 900 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    fs.mkdirSync('output/nuwa-login-fix/checks', { recursive: true });
    await page.screenshot({ path: 'output/nuwa-login-fix/checks/mobile.png', fullPage: true });
    console.log('PASS: FlyAsk login returns to requested protected page; standalone Nuwa links follow both modes; mobile layout fits.');
  } finally {
    await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
