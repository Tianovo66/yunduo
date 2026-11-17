import { useState, useEffect, useCallback, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/lib/auth-context';
import { learningService } from '@/lib/services';
import { useConfirm } from '@/hooks/useConfirm';
import type { LearningOverview } from '@/lib/types';
import CloudIP from '@/components/CloudIP';

/**
 * 个人中心（「我的」页）——
 * ① 身份区（渐变底）  ② 成长进度条  ③ 核心数据（3 列）
 * ④ 功能列表  ⑤ 退出登录（弱化置底）
 * 2026-10 改版：移除「我的错题 / 我的收藏 / AI 答疑」入口（错题与收藏入口在刷题页，
 * 答疑在底部 Tab），替换为：个人中心 / 我的成长 / 发帖管理 / 留言反馈 / 关于我们 / 设置。
 */
export default function ProfilePage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { confirm } = useConfirm();

  const [data, setData] = useState<LearningOverview | null>(null);

  const loadData = useCallback(async () => {
    try {
      setData(await learningService.overview());
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  const handleLogout = async () => {
    const ok = await confirm({ title: '退出登录', description: '确定要退出登录吗？' });
    if (!ok) return;
    logout();
    navigate('/login');
  };

  const growth = data?.profile.growth;
  const daily = data?.daily;
  const progress = data?.progress;

  return (
    <div className="min-h-screen bg-mist pb-16">
      {/* 无顶部栏：本页是底部 Tab 一级页，不需要返回键与标题（2026-10 按用户要求移除） */}
      <div className="max-w-lg mx-auto p-4 space-y-4">
        {/* ① 身份区（渐变底，非卡片） */}
        <div className="rounded-2xl bg-gradient-to-br from-primary-400 to-primary-200 px-5 py-5 flex items-center gap-4 shadow-soft">
          <div className="w-16 h-16 shrink-0">
            <CloudIP expression="encourage" variant="white" size={64} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-xl font-bold text-white truncate">{user?.username || '同学'}</h2>
              {growth && (
                <span className="shrink-0 text-[11px] px-2 py-0.5 rounded-full bg-white/25 text-white font-medium">
                  Lv.{growth.level} {growth.name}
                </span>
              )}
            </div>
            {growth && (
              <p className="text-[13px] text-white/85 mt-1">
                <b className="font-bold tabular-nums">{growth.points}</b> 积分 · <b className="font-bold tabular-nums">🔥{growth.streak}</b> 连击
              </p>
            )}
          </div>
        </div>

        {/* ② 成长进度条 */}
        {growth && (
          <div className="bg-white rounded-2xl border border-line p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[13px] text-ink/50">
                {growth.isMax ? '已抵达巅峰成长' : '距离下一级'}
              </span>
              {!growth.isMax && (
                <span className="text-[13px] text-ink/50">
                  还差 <b className="text-primary-600 tabular-nums">{growth.toNext}</b> 积分
                </span>
              )}
            </div>
            <div className="h-2.5 rounded-full bg-mist overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-primary-300 to-primary-500 transition-all"
                style={{ width: `${growth.isMax ? 100 : Math.max(2, growth.progress)}%` }}
              />
            </div>
            {!growth.isMax && (
              <p className="text-[11px] text-ink/40 mt-1.5">当前阶段进度 {growth.progress}%</p>
            )}
          </div>
        )}

        {/* ③ 核心数据（3 列扁平，分割线分隔） */}
        <div className="bg-white rounded-2xl border border-line flex divide-x divide-line">
          <DataCell label="今日刷题" value={daily ? `${daily.answered}/${daily.total}` : '0/0'} />
          <DataCell label="连续打卡" value={growth ? `${growth.streak} 天` : '0 天'} />
          <DataCell
            label="今日正确率"
            value={progress?.accuracy != null ? `${Math.round(progress.accuracy)}%` : '—'}
          />
        </div>

        {/* ④ 功能列表（分割线分组） */}
        <div className="bg-white rounded-2xl border border-line divide-y divide-line">
          <MenuRow
            icon={<RowIcon d="M12 12a4 4 0 100-8 4 4 0 000 8zm-7 8a7 7 0 0114 0" stroke="true" />}
            label="个人中心"
            onClick={() => navigate('/profile/account')}
          />
          <MenuRow
            icon={<RowIcon d="M3 20h18M6 16l4-4 3 3 5-7" stroke="true" />}
            label="我的成长"
            onClick={() => navigate('/growth')}
          />
          <MenuRow
            icon={<RowIcon d="M7 4h10a2 2 0 012 2v12a2 2 0 01-2 2H7a2 2 0 01-2-2V6a2 2 0 012-2zm3 4h6M10 12h6M10 16h4" stroke="true" />}
            label="发帖管理"
            onClick={() => navigate('/profile/posts')}
          />
          <MenuRow
            icon={<RowIcon d="M21 12a8 8 0 01-8 8H6l-3 3V12a8 8 0 018-8h2a8 8 0 018 8z" stroke="true" />}
            label="留言反馈"
            onClick={() => navigate('/profile/feedback')}
          />
          <MenuRow
            icon={<RowIcon d="M12 21a9 9 0 100-18 9 9 0 000 18zM12 8h.01M11 12h1v4h1" stroke="true" />}
            label="关于我们"
            onClick={() => navigate('/profile/about')}
          />
          <MenuRow
            icon={<RowIcon d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" stroke="true" />}
            label="设置"
            onClick={() => navigate('/profile/settings')}
          />
        </div>

        {/* ⑤ 退出登录（弱化置底） */}
        <button
          onClick={handleLogout}
          className="w-full h-11 rounded-2xl bg-white border border-line text-red-500 text-sm font-medium active:scale-[0.99] transition-transform"
        >
          退出登录
        </button>
      </div>
    </div>
  );
}

function DataCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex-1 text-center py-4">
      <div className="text-[16px] font-bold text-ink tabular-nums">{value}</div>
      <div className="text-xs text-ink/40 mt-0.5">{label}</div>
    </div>
  );
}

function MenuRow({
  icon,
  label,
  badge,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  badge?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-mist transition-colors text-left active:scale-[0.99]"
    >
      <span className="text-primary-500 shrink-0">{icon}</span>
      <span className="flex-1 text-sm text-ink">{label}</span>
      {badge && (
        <span className="text-xs text-ink/40 bg-mist rounded-full px-2 py-0.5 tabular-nums">{badge}</span>
      )}
      <svg className="w-4 h-4 text-ink/30 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
      </svg>
    </button>
  );
}

function RowIcon({ d }: { d: string; stroke?: string }) {
  return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  );
}
