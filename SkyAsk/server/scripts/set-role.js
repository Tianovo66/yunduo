/**
 * 用户角色管理 CLI（运维脚本）—— MySQL 版（2026-10 自 SQLite 迁移）
 * ============================================================
 *
 * 【为什么需要它】
 *   /api/admin/* 全部要求 users.role = 'admin'，
 *   但系统里没有任何接口能把第一个用户提升为 admin —— 这是个鸡生蛋问题。
 *   角色提升属于高危操作，不应暴露成 HTTP 接口（哪怕带鉴权），
 *   因此只提供需要服务器本机文件系统访问权限的命令行入口。
 *
 * 【用法】
 *   列出所有用户及角色：
 *     node scripts/set-role.js --list
 *
 *   提升为管理员：
 *     node scripts/set-role.js --user PmrALQ --role admin
 *     node scripts/set-role.js --id 2 --role admin
 *
 *   降回普通用户：
 *     node scripts/set-role.js --user PmrALQ --role user
 *
 * 【合法角色】user | admin
 *
 * 说明：脚本经连接池访问 RDS（读 .env 的 DB_*）；本地开发需先建好 SSH 隧道。
 */
const { q, one, run, ping, close } = require('../db/pool');

const VALID_ROLES = ['user', 'admin'];

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--list') out.list = true;
    else if (a === '--user') out.username = argv[++i];
    else if (a === '--id') out.id = Number(argv[++i]);
    else if (a === '--role') out.role = argv[++i];
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

function usage() {
  console.log(`
用户角色管理

  node scripts/set-role.js --list
  node scripts/set-role.js --user <用户名> --role <user|admin>
  node scripts/set-role.js --id <用户ID> --role <user|admin>
`);
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help || (!args.list && !args.username && !args.id)) {
    usage();
    process.exit(args.help ? 0 : 1);
  }

  // 连通性探针：失败时给出带隧道提示的明确报错（而不是裸驱动错误）
  await ping();

  if (args.list) {
    const rows = await q('SELECT id, username, role, created_at FROM users ORDER BY id');
    if (rows.length === 0) {
      console.log('（暂无用户）');
      return;
    }
    console.log('\nID   角色     用户名');
    console.log('---- -------- --------------------');
    for (const r of rows) {
      console.log(
        String(r.id).padEnd(4),
        String(r.role || 'user').padEnd(8),
        r.username
      );
    }
    console.log(`\n共 ${rows.length} 个用户，其中管理员 ${rows.filter((r) => r.role === 'admin').length} 人\n`);
    return;
  }

  if (!args.role || !VALID_ROLES.includes(args.role)) {
    console.error(`❌ --role 必须是 ${VALID_ROLES.join(' 或 ')}`);
    process.exit(1);
  }

  const user = args.id
    ? await one('SELECT id, username, role FROM users WHERE id = ?', [args.id])
    : await one('SELECT id, username, role FROM users WHERE username = ?', [args.username]);

  if (!user) {
    console.error(`❌ 用户不存在: ${args.id ? `id=${args.id}` : args.username}`);
    process.exit(1);
  }

  if (user.role === args.role) {
    console.log(`ℹ️  用户 ${user.username}(id=${user.id}) 已是 ${args.role}，无需变更`);
    return;
  }

  // 防止把最后一个管理员降级，否则后台将彻底无人可管
  if (user.role === 'admin' && args.role !== 'admin') {
    const adminCount = (await one("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'")).c;
    if (adminCount <= 1) {
      console.error('❌ 拒绝操作：这是系统中最后一个管理员，降级后将无人可管理后台');
      process.exit(1);
    }
  }

  await run('UPDATE users SET role = ? WHERE id = ?', [args.role, user.id]);
  console.log(`✅ ${user.username}(id=${user.id}) 角色已由 ${user.role} 变更为 ${args.role}`);
}

if (require.main === module) {
  // 🔴 迁移修正：原实现 main() 后立刻 process.exit(0) —— 改为异步后
  //    exit 会抢在 UPDATE 发出之前执行（写库丢失）。必须先 await main、再关连接池、最后退出。
  main()
    .catch((e) => {
      console.error('❌ 执行失败:', e.message);
      process.exitCode = 1;
    })
    .finally(async () => {
      await close().catch(() => { /* 池已关或未建，忽略 */ });
      process.exit(process.exitCode || 0);
    });
}
