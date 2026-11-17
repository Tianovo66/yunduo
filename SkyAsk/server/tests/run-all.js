/**
 * 测试执行器：按依赖顺序跑完所有套件。
 *
 * ⚠️ 顺序约束：
 *   week1-regression 的最后一节会故意触发登录失败锁定（express-rate-limit 内存计数，
 *   15 分钟窗口），锁定后同一 IP 无法再登录/注册。因此所有需要登录的套件
 *   必须排在它之前，否则会被 429 打挂。
 *
 * ✅ 本执行器自行托管后端进程（启动 → 跑套件 → 关闭），
 *    因此每次运行都是全新的 express-rate-limit 内存计数器，不会被上一轮残留污染。
 *
 * 🔴 前置条件（MySQL 迁移后）：
 *   1) 本机到 RDS 的 SSH 隧道已建立（否则后端启动阶段就会报连库失败，输出会被打印出来）；
 *   2) DB_* 环境变量 / server/.env 指向 RDS（普通账号即可）；
 *   3) flyask_test 库已创建并授权，且已用 `node db/import-sqlite.js --reset`
 *      （DB_NAME=flyask_test）灌入测试数据 —— 被测服务会被注入 DB_NAME=flyask_test，
 *      不会碰生产库。
 *
 * 用法：
 *   node tests/run-all.js                # 自动重启后端（推荐，结果确定）
 *   node tests/run-all.js --no-restart   # 复用已在跑的后端（快，但可能撞限流）
 */
const { spawnSync, spawn } = require('child_process');
const path = require('path');

const BASE = 'http://localhost:3456';
const NO_RESTART = process.argv.includes('--no-restart');

const SUITES = [
  // 纯单元测试（不依赖服务）排最前，失败可立即定位到逻辑层
  { name: 'AI 护栏单元测试', file: 'ai-guardrail.test.js', needsServer: false },
  { name: '判分题型覆盖单元测试（5 题型）', file: 'scoring-types.test.js', needsServer: false },
  // 集成测试
  { name: 'Web 会话流程集成测试', file: 'web-session-flow.test.js', needsServer: true },
  { name: 'W1-3 判分权威一致性测试', file: 'scoring-authority.test.js', needsServer: true },
  { name: '端到端接口测试（含 admin CRUD）', file: 'api-e2e.test.js', needsServer: true },
  // 弱点专练 due 分支曾有 100% 必现的 500（controller 对 undefined 取 length），
  // 因测试库从无"到期错题"数据而长期潜伏；本套件用时间旅行强制命中该分支。
  { name: '弱点专练 due 路径回归（含反作弊 / blank_count）', file: 'weakness-due.test.js', needsServer: true },
  // 每日题「幽灵作答」防护：saveDailyAnswer 曾对每次提交无条件覆盖官方答案，
  // 「再练一遍」重答以新 client_uuid 再次落库导致幂等失效、全部判错。
  // 本套件验证 firstTime 门控：重答不覆盖首答、不新增记录、不刷积分。
  { name: '每日题幽灵作答防护回归', file: 'ghost-answer.test.js', needsServer: true },
  { name: 'Week 1 回归测试（含限流锁定，必须最后跑）', file: 'week1-regression.js', needsServer: true },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ping() {
  try {
    const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * 🔴 踩过的坑（已废弃的旧方案，保留说明供后人参考）：
 *    旧版本用「登录一个不存在的账号，看是否 429」来预检限流锁定。
 *    这个探针本身会返回 401，而 loginLimiter 配置了 skipSuccessfulRequests:true —
 *    也就是失败请求照常计数。于是探针自己把计数器从 9 顶到 10，
 *    紧接着的 scoring-authority 就被 429 打挂，报错却显示"注册成功 ❌"，
 *    完全指不到真正原因，极易误判成判分逻辑回归。
 *
 *    现方案：直接由执行器重启后端，内存计数器随进程销毁归零，
 *    从根上消灭这一类不确定性，无需任何探针。
 */
// ❌ 旧实现：探针自身会消耗限流额度，反而制造假失败
// async function isLoginLocked() {
//   const r = await fetch(`${BASE}/api/auth/login`, {
//     method: 'POST',
//     headers: { 'Content-Type': 'application/json' },
//     body: JSON.stringify({ username: '__preflight_probe__', password: 'x' }),
//   });
//   return r.status === 429;
// }

/** 杀掉占用 3456 端口的进程（跨平台） */
function killPort(port) {
  if (process.platform === 'win32') {
    // netstat + taskkill：找到 LISTENING 状态的 PID 并强杀
    spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ` +
          `Select-Object -ExpandProperty OwningProcess -Unique | ` +
          `ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }`,
      ],
      { stdio: 'ignore' }
    );
  } else {
    spawnSync('bash', ['-c', `lsof -ti tcp:${port} | xargs -r kill -9`], { stdio: 'ignore' });
  }
}

/** 启动后端并等待健康检查通过 */
async function startServer() {
  const serverRoot = path.join(__dirname, '..');
  // 🔴 显式注入 PORT / DB_NAME，且捕获子进程输出：
  //   1) dotenv 不覆盖已存在的环境变量 —— .env 里 PORT=8080（cpolar 隧道用），
  //      而测试 BASE 写死 3456，不注入 PORT 会导致"后端启动超时"的假故障；
  //   2) DB_NAME=flyask_test 把被测服务指向测试库（数据由 import-sqlite.js 预灌）；
  //   3) 子进程 stdout/stderr 收集起来，启动失败（如 RDS 隧道未建）时原样打印，
  //      否则只剩一句"启动超时"完全指不到根因。
  const child = spawn(process.execPath, ['index.js'], {
    cwd: serverRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: false,
    env: {
      ...process.env,
      PORT: String(new URL(BASE).port || 80),
      DB_NAME: process.env.TEST_DB_NAME || 'flyask_test',
      LOG_LEVEL: process.env.LOG_LEVEL || 'error',
    },
  });
  child.unref?.();

  let childOutput = '';
  child.stdout?.on('data', (c) => { childOutput += c.toString(); });
  child.stderr?.on('data', (c) => { childOutput += c.toString(); });

  for (let i = 0; i < 40; i++) {
    await sleep(250);
    if (await ping()) return child;
  }
  throw new Error(
    '后端启动超时（10s 内 /api/health 未就绪）。子进程输出：\n' +
    (childOutput.trim() || '（无输出）')
  );
}

(async function main() {
  let owned = null; // 由本执行器启动的后端进程，结束时负责回收

  if (NO_RESTART) {
    if (!(await ping())) {
      console.error('❌ --no-restart 模式下后端未在 http://localhost:3456 运行，请先启动：node index.js');
      process.exit(2);
    }
    console.log('ℹ️  --no-restart：复用现有后端。注意限流计数器可能有残留，需登录的套件存在 429 风险。');
  } else {
    console.log('🔄 重启后端以重置限流计数器…');
    killPort(3456);
    await sleep(600);
    try {
      owned = await startServer();
      console.log('✅ 后端已就绪（本轮独占）\n');
    } catch (e) {
      console.error(`❌ ${e.message}`);
      process.exit(2);
    }
  }

  const results = [];
  for (const s of SUITES) {
    console.log(`\n\n██████ ${s.name} ██████`);
    const r = spawnSync(process.execPath, [path.join(__dirname, s.file)], {
      stdio: 'inherit',
      cwd: path.join(__dirname, '..'),
      // 🔴 测试进程自身的直连库断言（tests/db-helper）同样必须指向测试库，
      //    否则「服务写 flyask_test、断言读 flyask」会造成大量假阴/假阳。
      env: { ...process.env, DB_NAME: process.env.TEST_DB_NAME || 'flyask_test' },
    });
    results.push({ name: s.name, code: r.status });
  }

  console.log('\n\n════════ 总览 ════════');
  let failed = 0;
  for (const r of results) {
    console.log(`${r.code === 0 ? '✅ PASS' : '❌ FAIL'}  ${r.name}`);
    if (r.code !== 0) failed++;
  }
  console.log(`\n套件通过 ${results.length - failed} / ${results.length}`);

  if (owned) {
    // 回收自己拉起的后端；week1-regression 已把 IP 锁死，留着也无用
    try { owned.kill('SIGTERM'); } catch { /* ignore */ }
    await sleep(400);
    killPort(3456);
    console.log('🧹 已关闭本轮独占后端（限流计数器随进程销毁）');
    console.log('   如需继续手工联调，请重新执行：cd server && node index.js');
  }

  process.exit(failed > 0 ? 1 : 0);
})();
