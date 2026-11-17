/**
 * Web 端会话流程集成测试（模拟浏览器 Cookie jar，不依赖真实浏览器）
 *
 * 复现前端 api.ts 改造后的关键路径：
 *   登录 → access token 仅内存持有 + refresh 落 httpOnly Cookie
 *   刷新页面（内存 token 丢失）→ bootstrapSession() 用 Cookie 静默换发
 *   access token 过期 → 401 拦截器自动续期并重放原请求
 *   登出 → 服务端吊销 + Cookie 清除，后续无法再恢复
 *
 * 用法：node tests/web-session-flow.test.js   （需后端已在 3456 运行）
 */
const BASE = process.env.TEST_BASE || 'http://localhost:3456/api';

let pass = 0, fail = 0;
const failures = [];
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; failures.push(name + (detail ? ' — ' + detail : '')); console.log(`  ❌ ${name}${detail ? ' — ' + detail : ''}`); }
};
const section = (t) => console.log(`\n── ${t} ──`);

/** 极简 Cookie jar：模拟浏览器对 httpOnly Cookie 的自动存取 */
class CookieJar {
  constructor() { this.jar = new Map(); }
  absorb(setCookieArr = []) {
    for (const c of setCookieArr) {
      const [pair, ...attrs] = c.split(';');
      const idx = pair.indexOf('=');
      const name = pair.slice(0, idx).trim();
      const val = pair.slice(idx + 1).trim();
      const expired = attrs.some((a) => /Max-Age=0/i.test(a) || /Expires=Thu,\s*01\s*Jan\s*1970/i.test(a));
      if (expired || val === '') this.jar.delete(name);
      else this.jar.set(name, val);
    }
  }
  header() {
    if (this.jar.size === 0) return undefined;
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }
  has(name) { return this.jar.has(name); }
}

/**
 * 模拟前端 ApiClient：access token 只在实例字段里（等价于内存持有）
 */
class BrowserClient {
  constructor(jar = new CookieJar()) {
    this.jar = jar;
    this.accessToken = null; // 内存持有，刷新页面即丢失
  }
  async raw(path, { method = 'GET', body, useAuth = true } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (useAuth && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    const ck = this.jar.header();
    if (ck) headers.Cookie = ck;
    const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    this.jar.absorb(res.headers.getSetCookie ? res.headers.getSetCookie() : []);
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* ignore */ }
    return { status: res.status, json, raw: text };
  }
  /** 对应 refreshAccessToken()：不带任何 body，凭证完全由 Cookie 承载 */
  async refresh() {
    const r = await this.raw('/auth/refresh', { method: 'POST', body: {}, useAuth: false });
    const t = r.json?.data?.token;
    if (t) { this.accessToken = t; return t; }
    return null;
  }
  /** 对应 bootstrapSession() */
  async bootstrap() {
    if (this.accessToken) return true;
    return (await this.refresh()) !== null;
  }
  /** 对应带 401 自动续期拦截器的请求 */
  async request(path, opts = {}) {
    let r = await this.raw(path, opts);
    if (r.status === 401 && !opts.__retried) {
      const t = await this.refresh();
      if (t) r = await this.raw(path, { ...opts, __retried: true });
    }
    return r;
  }
  /** 对应 apiClient.logout() */
  async logout() {
    const r = await this.raw('/auth/logout', { method: 'POST', body: {} });
    this.accessToken = null;
    return r;
  }
}

(async function main() {
  console.log('════════ Web 会话流程集成测试 ════════');
  const uname = 'webflow_' + Date.now().toString(36);
  const pwd = 'Test@123456';

  const jar = new CookieJar();
  const client = new BrowserClient(jar);

  section('1. 登录');
  {
    await client.raw('/auth/register', { method: 'POST', body: { username: uname, password: pwd }, useAuth: false });
    const login = await client.raw('/auth/login', { method: 'POST', body: { username: uname, password: pwd }, useAuth: false });
    ok('登录成功', login.status === 200, `status=${login.status}`);
    client.accessToken = login.json?.data?.token;
    ok('access token 进入内存', !!client.accessToken);
    ok('httpOnly Cookie 已被 jar 接收', jar.has('sky_refresh'));
  }

  section('2. 携带内存 token 访问受保护接口');
  {
    const r = await client.request('/stats/mine');
    ok('访问成功', r.status === 200, `status=${r.status} body=${r.raw.slice(0, 120)}`);
  }

  section('3. 模拟刷新页面（内存 token 丢失，Cookie 仍在）');
  let reloaded;
  {
    reloaded = new BrowserClient(jar); // 新实例 = 新的一次页面加载，accessToken 为 null
    ok('刷新后内存中无 access token', reloaded.accessToken === null);

    const before = await reloaded.raw('/stats/mine');
    ok('未 bootstrap 时访问被拒 401', before.status === 401, `status=${before.status}`);

    const restored = await reloaded.bootstrap();
    ok('bootstrapSession() 成功恢复会话', restored === true);
    ok('恢复后拿到新 access token', !!reloaded.accessToken);

    const after = await reloaded.request('/stats/mine');
    ok('恢复后可正常访问', after.status === 200, `status=${after.status}`);
  }

  section('4. access token 失效时自动续期并重放');
  if (!reloaded.accessToken) {
    ok('前置步骤未拿到 token，跳过本节', false, '上游失败');
  } else {
    const stale = reloaded.accessToken;
    reloaded.accessToken = stale.slice(0, -3) + 'xxx'; // 伪造成签名无效的 token
    const r = await reloaded.request('/stats/mine');
    ok('401 后自动刷新并重试成功', r.status === 200, `status=${r.status}`);
    ok('内存 token 已被替换为新值', reloaded.accessToken !== stale && !!reloaded.accessToken);
  }

  section('5. 登出后不可再恢复');
  {
    const lo = await reloaded.logout();
    ok('登出返回 200', lo.status === 200, `status=${lo.status}`);
    ok('Cookie 已从 jar 中清除', !jar.has('sky_refresh'));

    const relogin = new BrowserClient(jar);
    const restored = await relogin.bootstrap();
    ok('登出后 bootstrap 失败（无法恢复会话）', restored === false);
  }

  console.log('\n════════ 结果 ════════');
  console.log(`通过 ${pass} / 失败 ${fail}`);
  if (failures.length) { console.log('\n失败项：'); failures.forEach((f) => console.log('  - ' + f)); }
  process.exit(fail > 0 ? 1 : 0);
})().catch((e) => { console.error('测试脚本异常:', e); process.exit(2); });
