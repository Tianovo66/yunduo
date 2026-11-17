import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { learningService, statsService, mistakeService } from '@/lib/services';
import type { LearningProfile, GrowthSnapshot, MistakeItem } from '@/lib/types';
import { Card, CardContent } from '@/components/ui/card';
import CloudIP from '@/components/CloudIP';
import { cn } from '@/lib/utils';

export default function GrowthPage() {
  const navigate = useNavigate();
  const [profile, setProfile] = useState<LearningProfile | null>(null);
  const [trend, setTrend] = useState<Array<{ date: string; correct: number; total: number; rate: number }> | null>(null);
  const [mistakes, setMistakes] = useState<MistakeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkinLoading, setCheckinLoading] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, t, m] = await Promise.all([
        learningService.profile(),
        statsService.trend(7).catch(() => null),
        mistakeService.list({ size: 100 }).catch(() => null),
      ]);
      setProfile(p);
      setTrend(t as any);
      if (m) setMistakes(m.list);
    } catch (err: any) {
      setToast(err.message || '加载失败');
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  const handleCheckin = async () => {
    setCheckinLoading(true);
    try {
      const r = await learningService.checkin();
      setToast(r.message);
      await load();
    } catch (err: any) {
      setToast(err.message || '打卡失败');
    }
    setCheckinLoading(false);
  };

  const g = profile?.growth;
  const levels = profile ? buildLadder(g!) : [];

  // 薄弱知识点（从「我的」页迁入：统计各知识点错题次数，取前 5）
  const kpCount: Record<string, number> = {};
  for (const m of mistakes) {
    const name = m.question?.knowledgePointName || '未知';
    kpCount[name] = (kpCount[name] || 0) + (m.wrongCount || 1);
  }
  const sortedKps = Object.entries(kpCount).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxCount = sortedKps.length > 0 ? sortedKps[0][1] : 1;

  return (
    <div className="min-h-screen bg-mist pb-16">
      <header className="bg-white border-b border-line px-4 py-3 flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate(-1)} className="p-1 hover:bg-mist rounded">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="text-lg font-bold">我的成长</h1>
        </div>
      </header>

      <div className="max-w-lg mx-auto p-4 space-y-4">
        {/* 当前等级卡 */}
        {g && (
          <Card className="rounded-2xl overflow-hidden">
            <CardContent className="p-5 flex items-center gap-4">
              <div className="w-20 h-20 shrink-0 rounded-2xl bg-primary-50 flex items-center justify-center">
                <CloudIP level={g.level as 1 | 2 | 3 | 4} size={68} float />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-2">
                  <h2 className="text-xl font-bold">{g.name}</h2>
                  <span className="text-xs px-2 py-0.5 rounded-full bg-primary-50 text-primary-600 font-medium">
                    Lv.{g.level}
                  </span>
                </div>
                <p className="text-xs text-ink/50 mb-2">{g.desc}</p>
                <div className="flex items-center gap-4 text-sm">
                  <span>
                    <b className="text-primary-600 font-bold tabular-nums">{g.points}</b>
                    <span className="text-ink/40"> 积分</span>
                  </span>
                  <span>
                    <b className="text-warm font-bold tabular-nums">🔥{g.streak}</b>
                    <span className="text-ink/40"> 连击</span>
                  </span>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* 打卡 */}
        {g && (
          <Card className="rounded-2xl">
            <CardContent className="p-4 flex items-center justify-between">
              <div>
                <p className="text-sm font-bold">每日打卡</p>
                <p className="text-xs text-ink/45 mt-0.5">连续打卡攒连击，积分涨更快</p>
              </div>
              <button
                onClick={handleCheckin}
                disabled={checkinLoading || g.checkedInToday}
                className={cn(
                  'h-9 px-4 rounded-full text-sm font-bold transition-colors',
                  g.checkedInToday
                    ? 'bg-mist text-ink/40'
                    : 'bg-warm text-ink disabled:opacity-60'
                )}
              >
                {g.checkedInToday ? '今日已打卡' : checkinLoading ? '打卡中…' : '打卡 +10'}
              </button>
            </CardContent>
          </Card>
        )}

        {/* 四阶云阶梯 */}
        <Card className="rounded-2xl">
          <CardContent className="p-4">
            <p className="text-sm font-bold mb-3">成长阶梯</p>
            <div className="space-y-2.5">
              {levels.map((lv, i) => (
                <div
                  key={lv.key}
                  className={cn(
                    'flex items-center gap-3 rounded-xl px-3 py-2.5 border transition-colors',
                    lv.isCurrent
                      ? 'bg-primary-50 border-primary-300'
                      : lv.done
                      ? 'bg-white border-line'
                      : 'bg-white/60 border-line opacity-70'
                  )}
                >
                  <div className={cn(
                    'w-12 h-12 shrink-0 rounded-full flex items-center justify-center',
                    lv.done || lv.isCurrent ? 'bg-primary-50' : 'bg-mist'
                  )}>
                    <CloudIP level={lv.level as 1 | 2 | 3 | 4} size={42} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold">{lv.name}</span>
                      <span className="text-[10px] text-ink/40">Lv.{lv.level}</span>
                      {lv.isCurrent && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary-500 text-white">当前</span>
                      )}
                      {lv.done && !lv.isCurrent && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-green-100 text-green-600">已达成</span>
                      )}
                    </div>
                    <p className="text-[11px] text-ink/45">{lv.desc}</p>
                  </div>
                  {!lv.isCurrent && !lv.done && (
                    <span className="text-[11px] text-ink/40 shrink-0">{lv.min}分</span>
                  )}
                  {i < levels.length - 1 && !lv.done && (
                    <span className="text-[11px] text-ink/40 shrink-0">→</span>
                  )}
                </div>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* 正确率趋势（从「我的」页迁入） */}
        <Card className="rounded-2xl">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <svg className="w-5 h-5 text-primary-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
              </svg>
              <span className="text-sm font-bold">正确率趋势</span>
            </div>
            {trend && trend.some((t) => t.total > 0) ? (
              <div className="h-44 flex items-end justify-between gap-1 px-2">
                {trend.map((t) => (
                  <div key={t.date} className="flex-1 flex flex-col items-center gap-1" title={`${t.date}：${t.rate}%`}>
                    <span className="text-xs text-ink/40">{t.rate}%</span>
                    <div
                      className="w-full bg-primary-400 rounded-t-sm transition-all"
                      style={{ height: `${Math.max(t.rate, 2)}%`, maxHeight: '110px', minHeight: t.total > 0 ? '4px' : '0' }}
                    />
                    <span className="text-[10px] text-ink/40 whitespace-nowrap">{t.date.slice(5)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-ink/40 text-center py-10">暂无答题数据，开始刷题后展示正确率趋势</p>
            )}
          </CardContent>
        </Card>

        {/* 薄弱知识点（从「我的」页迁入） */}
        <Card className="rounded-2xl">
          <CardContent className="p-4">
            <div className="flex items-center gap-2 mb-3">
              <svg className="w-5 h-5 text-orange-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span className="text-sm font-bold">薄弱知识点</span>
            </div>
            {sortedKps.length === 0 ? (
              <div className="flex items-center gap-2 text-sm text-green-600">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                暂无薄弱知识点，继续保持！
              </div>
            ) : (
              <div className="space-y-3">
                {sortedKps.map(([name, count]) => (
                  <div key={name}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="truncate">{name}</span>
                      <span className="text-red-500">{count}次</span>
                    </div>
                    <div className="h-2 bg-line rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          count / maxCount > 0.7 ? 'bg-red-500' : count / maxCount > 0.4 ? 'bg-orange-500' : 'bg-amber-500'
                        }`}
                        style={{ width: `${(count / maxCount) * 100}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* 距下一阶进度 */}
        {g && !g.isMax && (
          <Card className="rounded-2xl">
            <CardContent className="p-4">
              <div className="flex items-center justify-between mb-2">
                <p className="text-sm font-bold">距离「{nextName(levels, g.key)}」</p>
                <span className="text-xs text-ink/45">还差 <b className="text-primary-600">{g.toNext}</b> 积分</span>
              </div>
              <div className="h-2.5 rounded-full bg-mist overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-primary-300 to-primary-500"
                  style={{ width: `${Math.max(2, g.progress)}%` }}
                />
              </div>
              <p className="text-[11px] text-ink/40 mt-1.5">
                当前阶段进度 {g.progress}%（{g.points - g.currentMin}/{g.nextMin! - g.currentMin}）
              </p>
            </CardContent>
          </Card>
        )}

        {g?.isMax && (
          <Card className="rounded-2xl">
            <CardContent className="p-4 text-center">
              <CloudIP expression="celebrate" size={56} className="mx-auto mb-2" />
              <p className="text-sm font-bold text-primary-600">已抵达彩虹云 · 巅峰成长！</p>
              <p className="text-xs text-ink/45 mt-1">你已是民航知识小专家，继续保持 🌈</p>
            </CardContent>
          </Card>
        )}

        {loading && <div className="h-24 bg-white/70 rounded-2xl animate-pulse" />}
      </div>

      {toast && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-20 z-40 px-4 py-2 rounded-full bg-ink/85 text-white text-xs shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

/** 根据成长快照构造四阶展示序列 */
function buildLadder(g: GrowthSnapshot) {
  const ORDER = [
    { key: 'xiaoyun', name: '小云', level: 1, desc: '入门', min: 0 },
    { key: 'jiyun', name: '积云', level: 2, desc: '在阶', min: 200 },
    { key: 'juanyun', name: '卷云', level: 3, desc: '进阶', min: 600 },
    { key: 'caihongyun', name: '彩虹云', level: 4, desc: '巅峰', min: 1200 },
  ];
  return ORDER.map((lv) => ({
    ...lv,
    done: g.level > lv.level,
    isCurrent: g.key === lv.key,
  }));
}

function nextName(levels: Array<{ key: string; name: string }>, curKey: string) {
  const idx = levels.findIndex((l) => l.key === curKey);
  return idx >= 0 && idx < levels.length - 1 ? levels[idx + 1].name : '满级';
}
