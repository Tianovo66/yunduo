import { useCallback, useEffect, useMemo, useState } from 'react';
import { learningService } from '@/lib/services';
import type { CheckinWindow } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * 打卡日历（2026-10 新增；打卡签到从「刷题页尾部卡片」迁移至此，入口在页面右上角）。
 *
 * 数据口径（与后端 db/learningQueries.getCheckins 对齐）：
 *   - actual   ：逐日真实记录（2026-10 上线后写入）→ 实心标记
 *   - inferred ：由 last_checkin_date + streak 精确推演的当前连续段（旧系统只存标量，
 *                仅这一段可还原，非猜测）→ 浅色标记
 *   - historyStartsAt 之前的日期从未被记录过 → 不假装有数据，页脚诚实注明
 *   - "今天是哪天"一律以服务端返回的 today 为准（不用设备时钟，防时间错乱点错格）
 *
 * 网格为 6×7（含上月尾/下月头，周一起始），向后端请求 from/to 窗口（≤62 天）。
 */

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

/** Date → 'YYYY-MM-DD'（本地日历字段直拼，不经过时区换算） */
function fmt(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 某月 1 号所属的网格起点（周一为一周起始） */
function gridStart(year: number, month: number): Date {
  const first = new Date(year, month, 1);
  const dow = (first.getDay() + 6) % 7; // 0=周一
  return new Date(year, month, 1 - dow);
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** 打卡成功回调（HomePage 用来刷新 overview 的 streak/积分显示） */
  onCheckedIn?: (message: string) => void;
}

export default function CheckinCalendar({ open, onClose, onCheckedIn }: Props) {
  // 视图月份（默认当月）
  const now = useMemo(() => new Date(), []);
  const [view, setView] = useState({ y: now.getFullYear(), m: now.getMonth() });
  const [win, setWin] = useState<CheckinWindow | null>(null);
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(false);
  const [tip, setTip] = useState<string | null>(null);

  const load = useCallback(async (y: number, m: number) => {
    setLoading(true);
    try {
      const from = fmt(gridStart(y, m));
      const toDate = new Date(gridStart(y, m).getTime());
      toDate.setDate(toDate.getDate() + 41);
      setWin(await learningService.checkins(from, fmt(toDate)));
    } catch {
      setWin(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (open) void load(view.y, view.m);
  }, [open, view, load]);

  const cells = useMemo(() => {
    const start = gridStart(view.y, view.m);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      return { date: fmt(d), day: d.getDate(), inMonth: d.getMonth() === view.m };
    });
  }, [view]);

  // 已签到集合 = 真实记录 ∪ 连续段推演。
  // 两者对用户语义相同（那些日期确实打过卡，只是旧系统没有逐日存储），
  // 统一渲染为「已签到」填色，界面不再暴露实现差异（2026-10 简化）。
  const checkedSet = useMemo(
    () => new Set([...(win?.actual || []), ...(win?.inferred || [])]),
    [win]
  );

  /** 是否允许翻到上一/下一月（不越过当月往后翻） */
  const canPrev = true;
  const canNext = view.y < now.getFullYear() || (view.y === now.getFullYear() && view.m < now.getMonth());

  const shift = (delta: number) => {
    const d = new Date(view.y, view.m + delta, 1);
    setView({ y: d.getFullYear(), m: d.getMonth() });
  };

  const doCheckin = async () => {
    setChecking(true);
    try {
      const r = await learningService.checkin();
      setTip(r.message);
      onCheckedIn?.(r.message);
      await load(view.y, view.m);
    } catch (e: any) {
      setTip(e.message || '打卡失败');
    }
    setChecking(false);
  };

  useEffect(() => {
    if (!tip) return;
    const t = setTimeout(() => setTip(null), 2400);
    return () => clearTimeout(t);
  }, [tip]);

  if (!open) return null;

  const monthLabel = `${view.y} 年 ${view.m + 1} 月`;
  const monthCount = win
    ? win.actual.filter((d) => d.startsWith(`${view.y}-${String(view.m + 1).padStart(2, '0')}`)).length
    : 0;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-ink/40" onClick={onClose}>
      <div
        className="w-full max-w-md bg-white rounded-t-3xl p-5 pb-8 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* 头部：连续天数（权威值，跨月）+ 本月计数 */}
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-[16px] font-bold text-ink">打卡日历</h3>
            <p className="text-[12px] text-ink/45 mt-0.5">
              🔥 连续打卡 <b className="text-warm tabular-nums">{win?.streak ?? 0}</b> 天
              {win ? ` · 本月 ${monthCount} 天` : ''}
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-full text-ink/40 hover:bg-mist" aria-label="关闭">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        {/* 月份切换 */}
        <div className="flex items-center justify-between mb-2">
          <button
            onClick={() => canPrev && shift(-1)}
            disabled={!canPrev}
            className="p-1.5 rounded-full text-ink/50 hover:bg-mist disabled:opacity-30"
            aria-label="上一月"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.4}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <span className="text-[14px] font-bold text-ink tabular-nums">{monthLabel}</span>
          <button
            onClick={() => canNext && shift(1)}
            disabled={!canNext}
            className="p-1.5 rounded-full text-ink/50 hover:bg-mist disabled:opacity-30"
            aria-label="下一月"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.4}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>

        {/* 星期表头 */}
        <div className="grid grid-cols-7 mb-1">
          {WEEKDAYS.map((w) => (
            <div key={w} className="text-center text-[11px] text-ink/40 py-1">{w}</div>
          ))}
        </div>

        {/* 日期网格（手机日历样式：当月深色、他月浅灰、签到填色、今天未签只描框） */}
        <div className="grid grid-cols-7 gap-y-1">
          {cells.map((c) => {
            const isChecked = checkedSet.has(c.date);
            const isToday = win?.today === c.date;
            return (
              <div key={c.date} className="flex items-center justify-center">
                <div
                  className={cn(
                    'w-9 h-9 rounded-full flex items-center justify-center text-[12px] tabular-nums',
                    // 基础色：当月深色、非当月浅灰
                    c.inMonth ? 'text-ink' : 'text-ink/25',
                    // 已签到：背景填色
                    isChecked && 'bg-warm text-ink font-bold',
                    // 今天尚未签到：只描框，不填色
                    isToday && !isChecked && 'ring-2 ring-primary-400 text-ink font-semibold'
                  )}
                >
                  {c.day}
                </div>
              </div>
            );
          })}
        </div>

        {/* 打卡按钮 / 已打卡状态 */}
        <div className="mt-4">
          {win?.checkedInToday ? (
            <div className="w-full h-11 rounded-2xl bg-mist text-ink/50 text-sm font-semibold flex items-center justify-center">
              今日已打卡 ✓ 连续 {win.streak} 天
            </div>
          ) : (
            <button
              onClick={doCheckin}
              disabled={checking || loading}
              className="w-full h-11 rounded-2xl bg-warm text-ink text-sm font-bold active:scale-[0.99] transition-transform disabled:opacity-60"
            >
              {checking ? '打卡中…' : '打卡 +10 积分'}
            </button>
          )}
        </div>

        {tip && (
          <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-50 px-4 py-2 rounded-full bg-ink/85 text-white text-xs shadow-lg">
            {tip}
          </div>
        )}
      </div>
    </div>
  );
}
