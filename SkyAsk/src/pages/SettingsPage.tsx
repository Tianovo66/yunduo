import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { learningService } from '@/lib/services';
import type { LearningProfile } from '@/lib/types';
import { Card, CardContent } from '@/components/ui/card';
import CloudIP from '@/components/CloudIP';
import { cn } from '@/lib/utils';

/**
 * 设置 - 我的中心 - 设置。
 * 每日题量由学生自选；今日已开答则新题量次日生效，否则立即生效。
 * 提供"题量可选择"提示文案。
 */
export default function SettingsPage() {
  const navigate = useNavigate();
  const [profile, setProfile] = useState<LearningProfile | null>(null);
  const [selected, setSelected] = useState<number>(20);
  const [shuffle, setShuffle] = useState(() => localStorage.getItem('shuffle_options') !== 'false');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ text: string; ok: boolean } | null>(null);

  const toggleShuffle = () => {
    const next = !shuffle;
    setShuffle(next);
    try { localStorage.setItem('shuffle_options', String(next)); } catch { /* 隐私模式忽略 */ }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const p = await learningService.profile();
      setProfile(p);
      setSelected(p.dailyQuizCount);
    } catch (err: any) {
      setToast({ text: err.message || '加载失败', ok: false });
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const options = profile?.options?.dailyQuizOptions ?? [5, 10, 15, 20, 30, 50];
  const dirty = !!profile && selected !== profile.dailyQuizCount;

  const save = async () => {
    if (!dirty) return;
    setSaving(true);
    try {
      const r = await learningService.setDailyQuizCount(selected);
      setProfile(r as LearningProfile);
      setSelected(r.dailyQuizCount);
      setToast({
        text: r.appliedToday ? '已保存，今日生效 🎉' : '已保存，明日生效（今日题已生成）',
        ok: true,
      });
    } catch (err: any) {
      setToast({ text: err.message || '保存失败', ok: false });
    }
    setSaving(false);
  };

  return (
    <div className="min-h-screen bg-mist pb-16">
      <header className="bg-white border-b border-line px-4 py-3 flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-1 hover:bg-mist rounded">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="text-lg font-bold">设置</h1>
        </div>
      </header>

      <div className="max-w-lg mx-auto p-4 space-y-4">
        {/* 我的中心 概览 */}
        <Card className="rounded-2xl">
          <CardContent className="p-5 flex items-center gap-4">
            <div className="w-14 h-14 shrink-0">
              <CloudIP expression="default" size={56} />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs text-ink/40">我的中心</p>
              <h2 className="text-base font-bold truncate">学习偏好设置</h2>
              <p className="text-xs text-ink/50 mt-0.5">
                当前等级：{profile ? `${profile.growth.name} Lv.${profile.growth.level}` : '—'}
              </p>
            </div>
          </CardContent>
        </Card>

        {/* 每日题量 自选 */}
        <Card className="rounded-2xl">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <svg className="w-5 h-5 text-primary-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
              </svg>
              <span className="text-sm font-bold">每日题量</span>
            </div>

            <div className="rounded-xl bg-primary-50 px-3 py-2.5 flex items-start gap-2">
              <svg className="w-4 h-4 text-primary-500 mt-0.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <p className="text-xs text-primary-700 leading-relaxed">
                题量可选择：每天刷多少题由你自己决定。选好后保存即可——今天还没开始做题会立即生效，已经开始则明天生效。
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {options.map((opt) => {
                const active = selected === opt;
                return (
                  <button
                    key={opt}
                    onClick={() => setSelected(opt)}
                    className={cn(
                      'h-12 rounded-xl text-sm font-semibold border transition-all',
                      active
                        ? 'bg-primary-500 text-white border-primary-500 shadow-soft scale-[1.02]'
                        : 'bg-white text-ink/70 border-line hover:border-primary-300'
                    )}
                  >
                    {opt} 题
                  </button>
                );
              })}
            </div>

            <ButtonRow
              dirty={dirty}
              saving={saving}
              onCancel={() => profile && setSelected(profile.dailyQuizCount)}
              onSave={save}
            />
          </CardContent>
        </Card>

        {/* 打乱题目选项（从「我的」页迁入） */}
        <Card className="rounded-2xl">
          <CardContent className="p-0">
            <div className="flex items-center justify-between px-4 py-4">
              <div className="flex items-center gap-3">
                <svg className="w-5 h-5 text-primary-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                <div>
                  <p className="text-sm font-medium">打乱题目选项</p>
                  <p className="text-xs text-ink/40">开启后题目选项随机排序</p>
                </div>
              </div>
              <button
                className={`w-11 h-6 rounded-full transition-colors relative ${
                  shuffle ? 'bg-primary-500' : 'bg-gray-300'
                }`}
                onClick={toggleShuffle}
              >
                <div className={`w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform ${
                  shuffle ? 'translate-x-[22px]' : 'translate-x-0.5'
                } shadow-sm`} />
              </button>
            </div>
          </CardContent>
        </Card>

        {loading && (
          <div className="h-24 bg-white/70 rounded-2xl animate-pulse" />
        )}
      </div>

      {toast && (
        <div className={cn(
          'fixed left-1/2 -translate-x-1/2 bottom-20 z-40 px-4 py-2 rounded-full text-white text-xs shadow-lg',
          toast.ok ? 'bg-ink/85' : 'bg-red-500'
        )}>
          {toast.text}
        </div>
      )}
    </div>
  );
}

function ButtonRow({
  dirty,
  saving,
  onCancel,
  onSave,
}: {
  dirty: boolean;
  saving: boolean;
  onCancel: () => void;
  onSave: () => void;
}) {
  if (!dirty) {
    return (
      <p className="text-center text-xs text-ink/40 py-1">已是最新选择</p>
    );
  }
  return (
    <div className="flex gap-2 pt-1">
      <button
        onClick={onCancel}
        disabled={saving}
        className="flex-1 h-10 rounded-xl border border-line bg-white text-sm text-ink/70 disabled:opacity-60"
      >
        取消
      </button>
      <button
        onClick={onSave}
        disabled={saving}
        className="flex-1 h-10 rounded-xl bg-primary-500 text-white text-sm font-medium disabled:opacity-60"
      >
        {saving ? '保存中…' : '保存'}
      </button>
    </div>
  );
}
