import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { authService } from '@/lib/services';
import { apiClient } from '@/lib/api';
import { useConfirm } from '@/hooks/useConfirm';
import { useAuth } from '@/lib/auth-context';

/**
 * 个人中心（/profile/account）——
 *   ① 绑定手机号 / 微信号 / QQ号：UI 壳（依赖短信通道 / 微信开放平台 / QQ 互联资质，
 *      接入前点击提示「敬请期待」，不做假绑定）；
 *   ② 修改密码：前后端做实（旧密码校验 → 后端全量吊销旧会话 + 换发新 token）；
 *   ③ 注销账户：前后端做实（密码二次确认 → 级联清空全部数据，不可逆）。
 */
export default function AccountPage() {
  const navigate = useNavigate();
  const { confirm, alert } = useConfirm();
  const { user, logout } = useAuth();

  const [pwdOpen, setPwdOpen] = useState(false);
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [newPwd2, setNewPwd2] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [tip, setTip] = useState<string | null>(null);

  const [delOpen, setDelOpen] = useState(false);
  const [delPwd, setDelPwd] = useState('');
  const [deleting, setDeleting] = useState(false);

  const notReady = () => alert('该功能需要接入对应平台资质，正在开发中，敬请期待。', '敬请期待');

  const submitPassword = async () => {
    if (!oldPwd || !newPwd) return setTip('请填写完整');
    if (newPwd !== newPwd2) return setTip('两次输入的新密码不一致');
    setSubmitting(true);
    try {
      const data = await authService.changePassword(oldPwd, newPwd);
      // 后端已换发新 token（旧会话全部失效）：把本机内存 token 换成新的，避免自己被踢下线
      apiClient.saveAuth({ token: data.token });
      setPwdOpen(false);
      setOldPwd(''); setNewPwd(''); setNewPwd2('');
      await alert('其他设备已下线，本机无需重新登录。', '密码已更新');
    } catch (e: any) {
      setTip(e.message || '修改失败');
    }
    setSubmitting(false);
  };

  const submitDelete = async () => {
    if (!delPwd) return setTip('请输入密码以确认注销');
    setDeleting(true);
    try {
      await authService.deleteAccount(delPwd);
      apiClient.clearAuth();
      logout();
      navigate('/login');
    } catch (e: any) {
      setTip(e.message || '注销失败');
      setDeleting(false);
    }
  };

  const openDeleteConfirm = async () => {
    const ok = await confirm({
      title: '注销账户',
      description:
        '注销后将永久删除你的全部数据（作答记录、错题本、收藏、打卡与成长记录、社区帖子），' +
        '且你帖子下的评论与点赞也会一并清除。该操作不可恢复，确定继续吗？',
    });
    if (ok) setDelOpen(true);
  };

  return (
    <div className="min-h-screen bg-mist pb-16">
      <header className="bg-white border-b border-line px-4 py-3 flex items-center gap-3 sticky top-0 z-10">
        <button onClick={() => navigate(-1)} className="p-1 hover:bg-mist rounded" aria-label="返回">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h1 className="text-lg font-bold">个人中心</h1>
      </header>

      <div className="max-w-lg mx-auto p-4 space-y-4">
        {/* 账号信息 */}
        <div className="bg-white rounded-2xl border border-line divide-y divide-line">
          <Row label="用户名" value={user?.username || '—'} />
          {/* 绑定三件套：UI 壳（资质未接入） */}
          {[
            { label: '绑定手机号', desc: '用于找回密码与登录提醒' },
            { label: '绑定微信号', desc: '支持微信快捷登录' },
            { label: '绑定 QQ 号', desc: '支持 QQ 快捷登录' },
          ].map((it) => (
            <button
              key={it.label}
              onClick={notReady}
              className="w-full flex items-center justify-between px-4 py-3.5 hover:bg-mist transition-colors text-left"
            >
              <span>
                <span className="text-sm text-ink block">{it.label}</span>
                <span className="text-[11px] text-ink/40">{it.desc}</span>
              </span>
              <span className="text-[12px] text-ink/35">未绑定 ›</span>
            </button>
          ))}
        </div>

        {/* 安全 */}
        <div className="bg-white rounded-2xl border border-line divide-y divide-line">
          <button
            onClick={() => setPwdOpen(true)}
            className="w-full flex items-center justify-between px-4 py-3.5 hover:bg-mist transition-colors text-left"
          >
            <span className="text-sm text-ink">修改密码</span>
            <svg className="w-4 h-4 text-ink/30" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>

        {/* 危险区：注销 */}
        <button
          onClick={openDeleteConfirm}
          className="w-full h-11 rounded-2xl bg-white border border-line text-red-500 text-sm font-medium active:scale-[0.99] transition-transform"
        >
          注销账户
        </button>
        <p className="text-[11px] text-ink/35 leading-relaxed px-1">
          注销不可恢复，全部学习数据将被永久删除。
        </p>
      </div>

      {/* 修改密码弹层 */}
      {pwdOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 px-6" onClick={() => setPwdOpen(false)}>
          <div className="w-full max-w-sm bg-white rounded-2xl p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[16px] font-bold text-ink mb-4">修改密码</h3>
            <input
              type="password" value={oldPwd} onChange={(e) => setOldPwd(e.target.value)}
              placeholder="当前密码" autoComplete="current-password"
              className="w-full h-11 px-3.5 rounded-xl border border-line bg-mist text-sm mb-3 outline-none focus:border-primary-400"
            />
            <input
              type="password" value={newPwd} onChange={(e) => setNewPwd(e.target.value)}
              placeholder="新密码（15-64个字符，可使用长口令）" autoComplete="new-password" maxLength={64}
              className="w-full h-11 px-3.5 rounded-xl border border-line bg-mist text-sm mb-3 outline-none focus:border-primary-400"
            />
            <input
              type="password" value={newPwd2} onChange={(e) => setNewPwd2(e.target.value)}
              placeholder="确认新密码" autoComplete="new-password"
              className="w-full h-11 px-3.5 rounded-xl border border-line bg-mist text-sm mb-4 outline-none focus:border-primary-400"
            />
            <div className="flex gap-3">
              <button onClick={() => setPwdOpen(false)} className="flex-1 h-10 rounded-xl border border-line text-sm text-ink/60">
                取消
              </button>
              <button
                onClick={submitPassword}
                disabled={submitting}
                className="flex-1 h-10 rounded-xl bg-primary-500 text-white text-sm font-bold disabled:opacity-60"
              >
                {submitting ? '提交中…' : '确认修改'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 注销二次确认弹层（密码） */}
      {delOpen && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-ink/40 px-6" onClick={() => setDelOpen(false)}>
          <div className="w-full max-w-sm bg-white rounded-2xl p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-[16px] font-bold text-red-500 mb-2">确认注销账户</h3>
            <p className="text-[12px] text-ink/50 leading-relaxed mb-4">
              此操作立即生效且不可恢复，请输入密码以确认。
            </p>
            <input
              type="password" value={delPwd} onChange={(e) => setDelPwd(e.target.value)}
              placeholder="输入密码" autoComplete="current-password"
              className="w-full h-11 px-3.5 rounded-xl border border-line bg-mist text-sm mb-4 outline-none focus:border-red-400"
            />
            <div className="flex gap-3">
              <button onClick={() => setDelOpen(false)} className="flex-1 h-10 rounded-xl border border-line text-sm text-ink/60">
                我再想想
              </button>
              <button
                onClick={submitDelete}
                disabled={deleting}
                className="flex-1 h-10 rounded-xl bg-red-500 text-white text-sm font-bold disabled:opacity-60"
              >
                {deleting ? '注销中…' : '确认注销'}
              </button>
            </div>
          </div>
        </div>
      )}

      {tip && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-50 px-4 py-2 rounded-full bg-ink/85 text-white text-xs shadow-lg">
          {tip}
        </div>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between px-4 py-3.5">
      <span className="text-sm text-ink">{label}</span>
      <span className="text-sm text-ink/50">{value}</span>
    </div>
  );
}
