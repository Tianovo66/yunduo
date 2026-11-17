import { useEffect, useRef } from 'react';

/**
 * 滚轮选择器（iOS 闹钟式，多列联动）——2026-10 新增，天气城市选择用。
 *
 * 实现：CSS scroll-snap（snap-y mandatory）+ 滚动停稳后换算选中项（无任何第三方依赖）。
 * 每列可独立设置选中项；父组件在列变化时做级联重置（如换省 → 市/区归零）。
 */

export const WHEEL_ITEM_H = 40; // 单行高度（px）
const VISIBLE = 5; // 可视行数（奇数，正中为选中）

interface Column {
  items: string[];
  index: number;
  onChange: (index: number) => void;
}

interface Props {
  columns: Column[];
}

function WheelColumn({ items, index, onChange }: Column) {
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const programmatic = useRef(false);

  // 外部变更 index（级联重置 / 打开时定位）→ 程序化滚动到目标位置
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target = Math.max(0, Math.min(index, items.length - 1)) * WHEEL_ITEM_H;
    if (Math.abs(el.scrollTop - target) > 1) {
      programmatic.current = true;
      el.scrollTo({ top: target, behavior: 'auto' });
      // 允许 scroll 事件消化掉这一次程序化滚动
      setTimeout(() => { programmatic.current = false; }, 60);
    }
  }, [index, items]);

  const settle = () => {
    const el = ref.current;
    if (!el) return;
    const idx = Math.max(0, Math.min(Math.round(el.scrollTop / WHEEL_ITEM_H), items.length - 1));
    if (idx !== index) onChange(idx);
  };

  const handleScroll = () => {
    if (programmatic.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(settle, 90); // 滚动停稳后判定
  };

  return (
    <div
      ref={ref}
      onScroll={handleScroll}
      className="flex-1 h-full overflow-y-scroll snap-y snap-mandatory no-scrollbar overscroll-contain"
    >
      {/* 上下留白：使首/末项也能停到正中 */}
      <div style={{ height: ((VISIBLE - 1) / 2) * WHEEL_ITEM_H }} />
      {items.map((label, i) => (
        <div
          key={`${i}-${label}`}
          className={`snap-center flex items-center justify-center truncate px-1 ${i === index ? 'text-ink font-bold text-[15px]' : 'text-ink/45 text-[14px]'}`}
          style={{ height: WHEEL_ITEM_H }}
        >
          {label}
        </div>
      ))}
      <div style={{ height: ((VISIBLE - 1) / 2) * WHEEL_ITEM_H }} />
    </div>
  );
}

export default function WheelPicker({ columns }: Props) {
  const height = VISIBLE * WHEEL_ITEM_H;
  return (
    <div className="relative" style={{ height }}>
      {/* 选中高亮带（正中一行） */}
      <div
        className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-10 rounded-xl bg-primary-50 border-y border-primary-100 pointer-events-none"
        aria-hidden
      />
      {/* 上下渐隐遮罩，强化滚轮纵深感 */}
      <div className="absolute inset-x-0 top-0 h-12 bg-gradient-to-b from-white to-transparent pointer-events-none" aria-hidden />
      <div className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-white to-transparent pointer-events-none" aria-hidden />
      <div className="relative flex h-full">
        {columns.map((c, i) => (
          <WheelColumn key={i} {...c} />
        ))}
      </div>
    </div>
  );
}
