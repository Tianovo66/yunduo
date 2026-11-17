import { useState, useEffect, useCallback, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { learningService, mistakeService, favoriteService } from '@/lib/services';
import type { LearningOverview, WeatherData } from '@/lib/types';
import CloudIP from '@/components/CloudIP';
import WeatherChip from '@/components/WeatherChip';
import CheckinCalendar from '@/components/CheckinCalendar';
import LearningCoachPanel from '@/components/LearningCoachPanel';

/**
 * 首页（刷题 Tab）—— 2026-10 重排：
 *   顶部：欢迎语 + 真实天气(WeatherChip) + 打卡日历(右上角) + 云朵（随真实天气变形）
 *   → 学习专项 hero（纯展示，不跳转）
 *   → 学习进度卡（纯展示，不跳转）
 *   → 开始今日练习
 *   → 错题本 / 收藏（并排数据卡）
 * 已删除：快速开始 chips（继续刷题/错题/模拟考试/我的收藏）、页尾打卡卡、
 *         模拟考试前端入口（功能整体下线，详见 router 与 services 注释）。
 * 严格约束：首页不出现任何「答疑 / 对话」模块，答疑唯一入口在底部「问答」Tab。
 */
export default function HomePage() {
  const navigate = useNavigate();
  const [data, setData] = useState<LearningOverview | null>(null);
  const [mistakeTotal, setMistakeTotal] = useState<number | null>(null);
  const [favoriteTotal, setFavoriteTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [weather, setWeather] = useState<WeatherData | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ov, mis, fav] = await Promise.all([
        learningService.overview(),
        mistakeService.list({ size: 1 }).catch(() => null),
        favoriteService.list({ page: 1, size: 1 }).catch(() => null),
      ]);
      setData(ov);
      if (mis) setMistakeTotal(mis.total);
      if (fav) setFavoriteTotal(fav.total);
    } catch (err: any) {
      setError(err.message || '加载失败');
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  /** 日历里打卡成功后：页面提示 + 刷新 overview（让 streak/积分/今日题量即时同步） */
  const handleCheckedIn = useCallback((message: string) => {
    setToast(message);
    void load();
  }, [load]);

  const growth = data?.profile.growth;
  const daily = data?.daily;
  const progress = data?.progress;

  return (
    <div className="min-h-screen bg-mist flex flex-col">
      {/* 顶部栏：欢迎语 + 真实天气 + 打卡日历（右上角） + 云朵（随天气形态） */}
      <header className="px-5 pt-5 pb-3 flex items-center gap-2 bg-gradient-to-b from-primary-100 to-mist">
        <div className="flex-1 min-w-0">
          <p className="text-[13px] text-ink/50 leading-tight">嗨，同学 👋</p>
          <h1 className="text-[19px] font-bold text-ink leading-tight truncate">今天也要起飞哦</h1>
        </div>
        <WeatherChip onWeather={setWeather} />
        <button
          onClick={() => setCalendarOpen(true)}
          className="relative p-2 rounded-full bg-white/85 text-ink/70 border border-line shadow-sm active:scale-95 transition-transform shrink-0"
          title="打卡日历"
          aria-label="打卡日历"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <rect x="4" y="5" width="16" height="16" rx="3" />
            <path strokeLinecap="round" d="M4 10h16M8 3v4M16 3v4" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M9 15l2 2 4-4" />
          </svg>
          {!!growth?.streak && (
            <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-warm text-ink text-[10px] font-bold flex items-center justify-center tabular-nums">
              🔥{growth.streak}
            </span>
          )}
        </button>
        <CloudIP expression="default" weather={weather?.category ?? 'sun'} size={42} className="shrink-0" />
      </header>

      <div className="flex-1 overflow-y-auto px-5 pb-24">
        {loading && !data ? (
          <div className="space-y-4 pt-2">
            <div className="h-28 bg-white/70 rounded-[20px] animate-pulse" />
            <div className="h-24 bg-white/70 rounded-[20px] animate-pulse" />
            <div className="h-16 bg-white/70 rounded-[20px] animate-pulse" />
          </div>
        ) : error ? (
          <div className="text-center py-16">
            <CloudIP expression="comfort" size={64} className="mx-auto mb-3" />
            <p className="text-red-500 mb-4 text-sm">{error}</p>
            <button
              onClick={load}
              className="h-9 px-5 rounded-xl border border-line bg-white text-sm text-ink"
            >
              重试
            </button>
          </div>
        ) : (
          <>
            {/* 学习专项（纯展示，不做跳转） */}
            <div className="relative overflow-hidden rounded-[20px] bg-gradient-to-br from-primary-400 to-primary-200 text-white px-5 py-5 shadow-soft mb-4">
              <div>
                <h3 className="text-[18px] font-bold">{progress?.currentChapter?.name || '今日学习专项'}</h3>
                <p className="text-[13px] opacity-90 mt-1">
                  云朵为你精选了 {daily?.total || 20} 道高频考点，预计 {Math.max(1, Math.round((daily?.total || 20) * 0.75))} 分钟搞定
                </p>
              </div>
              <div className="absolute -right-2 -bottom-4 opacity-90 pointer-events-none">
                <CloudIP expression="encourage" variant="white" size={110} />
              </div>
            </div>

            {/* 学习进度（纯展示，不做跳转；原为 button，点击态一并去除） */}
            <div className="w-full bg-white rounded-[20px] shadow-sm border border-line p-4 mb-4 flex items-center gap-3.5">
              <ProgressRing percent={progress?.overall ?? 0} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-ink/40">学习进度</span>
                  {progress && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary-50 text-primary-600 font-medium">
                      {progress.stage}
                    </span>
                  )}
                </div>
                <div className="text-[16px] font-bold text-ink mt-0.5">
                  今日已完成 {daily?.answered ?? 0} / {daily?.total ?? 20} 题
                </div>
                <div className="h-2 mt-2 rounded-full bg-mist overflow-hidden">
                  <div
                    className="h-full rounded-full bg-primary-400 transition-all"
                    style={{
                      width: `${daily?.total ? Math.round(((daily?.answered ?? 0) / daily.total) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            </div>

            {/* 开始今日练习（主入口） */}
            <EntryCard title="开始今日练习" onClick={() => navigate('/practice')} />
            <LearningCoachPanel />

            {/* 错题本 / 收藏（并排数据卡） */}
            <div className="grid grid-cols-2 gap-3">
              <MiniEntryCard
                label="错题本"
                value={mistakeTotal != null ? `${mistakeTotal} 道待巩固` : '逐个击破'}
                icon={
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 4.5v15m0 0l-4.5-4.5m4.5 4.5l4.5-4.5M5.5 8.5l4-3 4 3" />
                  </svg>
                }
                onClick={() => navigate('/mistakes')}
              />
              <MiniEntryCard
                label="我的收藏"
                value={favoriteTotal != null ? `${favoriteTotal} 道已收藏` : '常看常练'}
                icon={
                  <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <path d="M4.3 6.3a4.5 4.5 0 016.4 0L12 7.6l1.3-1.3a4.5 4.5 0 116.4 6.4L12 20.4l-7.7-7.7z" />
                  </svg>
                }
                onClick={() => navigate('/favorites')}
              />
            </div>

            {/* 检查理解：连接刷题与学习证据流程 */}
            <button
              type="button"
              onClick={() => navigate('/chat/self-checks')}
              className="mt-3 w-full rounded-[18px] border border-primary-100 bg-primary-50 px-4 py-3.5 text-left transition-transform active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500"
              aria-label="检查理解，记录答案与依据并进行变式和间隔复查"
            >
              <span className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-primary-500">
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                    <path d="M8 3h8v4H8z" />
                    <path d="m14 14 2 2 5-5" />
                    <path d="M8 12h3M8 16h3" />
                  </svg>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold text-ink">检查理解</span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-ink/60">记录答案与依据，做变式和间隔复查</span>
                </span>
                <svg className="h-5 w-5 shrink-0 text-primary-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="m9 6 6 6-6 6" />
                </svg>
              </span>
            </button>
          </>
        )}
      </div>

      <CheckinCalendar
        open={calendarOpen}
        onClose={() => setCalendarOpen(false)}
        onCheckedIn={handleCheckedIn}
      />

      {toast && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-40 px-4 py-2 rounded-full bg-ink/85 text-white text-xs shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

/** 进度环（SVG） */
function ProgressRing({ percent, size = 54 }: { percent: number; size?: number }) {
  const r = (size - 8) / 2;
  const c = 2 * Math.PI * r;
  const p = Math.max(0, Math.min(100, percent));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#EAF6FC" strokeWidth="7" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="#87CEEB"
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={`${(p / 100) * c} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="52%" dominantBaseline="middle" textAnchor="middle" fill="#2B3A4A" className="text-[15px] font-bold">
        {Math.round(p)}%
      </text>
    </svg>
  );
}

/** 首页主入口卡片（箭头向右；subtitle 可选——"开始今日练习"已按要求去掉小字备注） */
function EntryCard({
  title,
  subtitle,
  onClick,
}: {
  title: string;
  subtitle?: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full bg-white rounded-[20px] shadow-sm border border-line px-5 py-4 flex items-center justify-between text-left active:scale-[0.99] transition-transform mb-4"
    >
      <div>
        <div className="text-[16px] font-bold text-ink">{title}</div>
        {subtitle && <div className="text-[13px] text-ink/40 mt-0.5">{subtitle}</div>}
      </div>
      <svg className="w-5 h-5 text-primary-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M9 6l6 6-6 6" />
      </svg>
    </button>
  );
}

/** 并排小入口卡（错题本 / 收藏） */
function MiniEntryCard({
  label,
  value,
  icon,
  onClick,
}: {
  label: string;
  value: string;
  icon: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="bg-white rounded-[20px] shadow-sm border border-line px-4 py-4 text-left active:scale-[0.98] transition-transform"
    >
      <span className="text-primary-500 inline-flex">{icon}</span>
      <div className="text-[15px] font-bold text-ink mt-2">{label}</div>
      <div className="text-[12px] text-ink/40 mt-0.5 truncate">{value}</div>
    </button>
  );
}
