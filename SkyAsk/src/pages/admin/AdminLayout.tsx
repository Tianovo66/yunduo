/**
 * 管理端外壳 —— 权限探测 + 顶部导航。
 *
 * 🔴 权限判定策略：
 *    不信任本地 user.role（那只是登录接口返回的 UI 提示，可被前端篡改），
 *    进入管理端时实打实地调一次 GET /api/admin/meta：
 *      200 → 放行；403 → 渲染"无权限"页；其它 → 渲染错误页。
 *    真正的闸门在后端 requireAdmin（每次请求回查数据库 users.role）。
 *
 * 首个管理员需要在服务器上手动提权：
 *    node scripts/set-role.js --user <用户名> --role admin
 */
import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { adminService } from '@/lib/services';
import { useAuth } from '@/lib/auth-context';
import CloudIP from '@/components/CloudIP';

type Gate = 'checking' | 'allowed' | 'forbidden' | 'error';

const NAV = [
  { to: '/admin', end: true, label: '概览' },
  { to: '/admin/questions', end: false, label: '题库' },
  { to: '/admin/taxonomy', end: false, label: '分类' },
];

export default function AdminLayout() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [gate, setGate] = useState<Gate>('checking');
  const [errMsg, setErrMsg] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await adminService.meta();
        if (!cancelled) setGate('allowed');
      } catch (err: any) {
        if (cancelled) return;
        const status = err?.status ?? err?.response?.status;
        const msg = String(err?.message || '');
        // api.ts 的拦截器会把后端 message 抛出来，403 文案是"无权限执行此操作"
        if (status === 403 || msg.includes('无权限')) {
          setGate('forbidden');
        } else {
          setErrMsg(msg || '管理端加载失败');
          setGate('error');
        }
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (gate === 'checking') {
    return (
      <div className="min-h-screen bg-mist flex items-center justify-center">
        <CloudIP expression="thinking" size={56} float />
      </div>
    );
  }

  if (gate === 'forbidden') {
    return (
      <div className="min-h-screen bg-mist flex flex-col items-center justify-center px-6 text-center">
        <CloudIP expression="comfort" size={72} />
        <h1 className="mt-4 text-lg font-bold text-ink">没有管理权限</h1>
        <p className="mt-2 text-sm text-ink/50 leading-relaxed max-w-sm">
          当前账号
          {user?.username ? <span className="font-medium text-ink/70">「{user.username}」</span> : null}
          不是管理员。<br />
          需要在服务器上执行提权命令后重新登录：
        </p>
        <code className="mt-3 block text-xs bg-white border border-line rounded-lg px-3 py-2 text-ink/70">
          node scripts/set-role.js --user {user?.username || '<用户名>'} --role admin
        </code>
        <Button variant="outline" className="mt-6" onClick={() => navigate('/')}>返回首页</Button>
      </div>
    );
  }

  if (gate === 'error') {
    return (
      <div className="min-h-screen bg-mist flex flex-col items-center justify-center px-6 text-center">
        <p className="text-red-500 mb-4">{errMsg}</p>
        <Button variant="outline" onClick={() => window.location.reload()}>重试</Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-mist flex flex-col">
      <header className="bg-white border-b border-line sticky top-0 z-20">
        <div className="px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/')} className="p-1 hover:bg-gray-100 rounded" aria-label="返回">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <h1 className="text-lg font-bold">题库管理</h1>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-medium">ADMIN</span>
          </div>
          <span className="text-xs text-ink/40">{user?.username}</span>
        </div>
        <nav className="px-4 flex gap-1 border-t border-line/60">
          {NAV.map(item => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `px-3 py-2 text-sm border-b-2 -mb-px transition-colors ${
                  isActive
                    ? 'border-primary-500 text-primary-600 font-medium'
                    : 'border-transparent text-ink/50 hover:text-ink/80'
                }`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
      </header>

      <div className="flex-1 overflow-y-auto">
        <Outlet />
      </div>
    </div>
  );
}
