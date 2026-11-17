// Explicit offline suite allowlist. Does not invoke run-all.js, production startup or model APIs.
const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'output/learning-verification');
fs.mkdirSync(output, { recursive: true });
const suites = [
  { name: '学习证据、隔离与AI请求单元检查', cwd: path.join(root, 'server'), args: ['--test',
    'tests/self-checks.test.js', 'tests/self-check-storage.test.js', 'tests/ai-chat-session.test.js', 'tests/ai-client.test.js', 'tests/learning-records.test.js'] },
  { name: '前端流式回复恢复检查', cwd: root, args: ['--test', 'scripts/chat-stream.test.cjs'] },
  { name: '原创参数化练习数学与接口检查', cwd: path.resolve(root, '../tools/original-practice-plugin'), args: ['--test'] },
  { name: '飞行原理计算与诊断MCP检查', cwd: path.resolve(root, '../tools/flight-principles-mcp'), args: ['--test'] },
];
const report = { generated_at: new Date().toISOString(), test_scope: 'synthetic/offline',
  production_database_used: false, paid_model_calls: false, learning_effect_established: false, suites: [] };
let preview;
async function ensurePortFree() {
  await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', () => reject(new Error('5178端口已有程序运行，请先停止自己的预览后重试；检查脚本不会关闭其他程序。')));
    probe.listen(5178, '127.0.0.1', () => probe.close(resolve));
  });
}
async function waitForPreview() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch('http://127.0.0.1:5178', { signal: AbortSignal.timeout(500) }); if (r.ok) return; } catch { /* wait for owned process */ }
    if (preview.exitCode !== null) throw new Error('本地预览启动失败，请检查5178端口是否被其他程序占用。');
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('本地预览未就绪。');
}
function run(suite) {
  const start = Date.now();
  const result = spawnSync(process.execPath, suite.args, { cwd: suite.cwd, encoding: 'utf8', timeout: 120000, windowsHide: true });
  const text = `${result.stdout || ''}\n${result.stderr || ''}`;
  const total = text.match(/^# tests (\d+)$/m)?.[1];
  const item = { name: suite.name, passed: result.status === 0 && !result.error, tests: total ? Number(total) : null, elapsed_ms: Date.now() - start };
  report.suites.push(item);
  process.stdout.write(`${item.passed ? '通过' : '失败'}：${item.name}${item.tests === null ? '' : `（${item.tests}项）`}\n`);
  if (!item.passed) process.stderr.write(text + (result.error?.message || '') + '\n');
  return item.passed;
}
(async () => {
  for (const suite of suites) if (!run(suite)) break;
  if (process.argv.includes('--ui') && report.suites.every(s => s.passed)) {
    // Own the preview lifecycle; never kill an unrelated process occupying the port.
    await ensurePortFree();
    preview = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5178', '--strictPort'],
      { cwd: root, stdio: 'ignore', windowsHide: true });
    await waitForPreview();
    for (const file of ['verify-chat-ui.cjs', 'verify-self-checks.cjs']) {
      if (!run({ name: `浏览器流程 ${file}`, cwd: root, args: [path.join('scripts', file)] })) break;
    }
  }
})().catch(error => { report.suites.push({ name: '检查执行', passed: false, message: error.message }); process.stderr.write(error.message + '\n'); })
  .finally(() => {
    if (preview && preview.exitCode === null) preview.kill('SIGTERM');
    report.passed = report.suites.every(s => s.passed) && report.suites.length === suites.length + (process.argv.includes('--ui') ? 2 : 0);
    fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
    process.stdout.write(`报告：${path.join(output, 'report.json')}\n`);
    if (!report.passed) process.exitCode = 1;
  });
