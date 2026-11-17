import { useCallback, useEffect, useState } from 'react';
import { aiService } from '@/lib/services';

export default function AiUsage() {
  const [usage, setUsage] = useState<{ limit: number; remaining: number } | null>(null);
  const [last, setLast] = useState('');
  const [failed, setFailed] = useState(false);
  const refresh = useCallback(() => {
    void aiService.getUsage().then(value => { setUsage(value); setFailed(false); }).catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    let alive = true;
    const update = () => { if (alive) refresh(); };
    const detail = (event: Event) => {
      const value = (event as CustomEvent<{ tokens: number; source: string }>).detail;
      if (value) setLast(`本次${value.source === 'provider' ? '实际' : '保守估算'} ${value.tokens.toLocaleString()} tokens`);
    };
    update();
    window.addEventListener('flyask-ai-finished', update);
    window.addEventListener('flyask-ai-usage', detail);
    window.addEventListener('focus', update);
    const timer = window.setInterval(update, 60000);
    return () => { alive = false; clearInterval(timer); window.removeEventListener('flyask-ai-finished', update); window.removeEventListener('flyask-ai-usage', detail); window.removeEventListener('focus', update); };
  }, [refresh]);
  return <p className="shrink-0 px-4 py-1 text-xs leading-relaxed text-ink/70" role="status" aria-live="polite">
    免费试用 · {usage ? `今日剩余 ${usage.remaining.toLocaleString()} / ${usage.limit.toLocaleString()} tokens` : '正在读取今日额度'} · 北京时间零点恢复
    {last && <span className="block">{last}</span>}
    <span className="block">输入、上下文和输出均计入；缺少用量时保守估算，处理中显示含预留额度。</span>
    {failed && <button type="button" className="ml-1 underline" onClick={refresh}>额度暂未更新，点此重试</button>}
  </p>;
}
