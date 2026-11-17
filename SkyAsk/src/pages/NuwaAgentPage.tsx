import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ExternalLink, RefreshCw, ArrowRight } from 'lucide-react';
import CloudIP from '@/components/CloudIP';
import ChatEntrySwitch from '@/components/ChatEntrySwitch';
import LearningRecordsAuthorization from '@/components/LearningRecordsAuthorization';
import BottomNav from '@/components/BottomNav';
import { NUWA_AGENTS, nuwaAgentUrl, type NuwaMode } from '@/lib/nuwa-agents';
import { cn } from '@/lib/utils';

const actionClass = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-sm font-medium text-ink hover:bg-mist focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink';

function AgentFrame({ mode }: { mode: NuwaMode }) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 15000);
    return () => window.clearTimeout(timer);
  }, [attempt]);
  return (
    <section aria-label={`云朵${NUWA_AGENTS[mode].label}对话`} className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-line bg-white px-3 py-1 sm:px-5">
        <p role="status" className="py-1 text-xs leading-5 text-ink/75">
          {loaded ? '登录与对话状态以女娲页面为准' : slow ? '载入较慢，可在新窗口中打开' : '正在载入女娲智能体页面…'}
        </p>
        <div className="flex items-center gap-1">
          <button type="button" className={actionClass} onClick={() => {
            setLoaded(false); setSlow(false); setAttempt(value => value + 1);
          }} aria-label={`重新载入云朵${NUWA_AGENTS[mode].label}`}>
            <RefreshCw size={15} aria-hidden="true" />重新载入
          </button>
          <a href={nuwaAgentUrl(mode)} target="_blank" rel="noopener noreferrer" className={actionClass}>
            新窗口打开<ExternalLink size={15} aria-hidden="true" />
          </a>
        </div>
      </div>
      <iframe key={attempt} src={nuwaAgentUrl(mode)} title={`云朵${NUWA_AGENTS[mode].label} · 女娲智能体`}
        className="min-h-[380px] w-full flex-1 border-0 bg-white" allow="microphone; camera; clipboard-write"
        referrerPolicy="no-referrer" onLoad={() => setLoaded(true)} onError={() => setSlow(true)} />
    </section>
  );
}

export default function NuwaAgentPage() {
  const [params, setParams] = useSearchParams();
  const mode: NuwaMode = params.get('mode') === 'speed' ? 'speed' : 'guide';
  // Preserve each mounted platform page while switching modes; never attempt to
  // inspect cross-origin conversations or relay FlyAsk credentials into the frame.
  const [visited, setVisited] = useState<NuwaMode[]>(() => [mode]);
  useEffect(() => {
    setVisited(current => current.includes(mode) ? current : [...current, mode]);
  }, [mode]);
  return (
    <div className="flex min-h-[100dvh] flex-col bg-mist pb-[calc(3.5rem+env(safe-area-inset-bottom))] font-sans text-ink">
      <header className="shrink-0 border-b border-line bg-white px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <CloudIP expression="default" size={44} />
            <div><h1 className="text-lg font-bold leading-tight">飞问 · 云朵</h1>
              <p className="mt-1 text-xs text-ink/75">民航学习，随时有问有答</p></div>
          </div>
          <div className="flex items-center gap-2"><LearningRecordsAuthorization /><Link to="/quiz" className={actionClass}>进入飞问刷题<ArrowRight size={16} aria-hidden="true" /></Link></div>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-3 pb-4 pt-4 sm:px-6">
        <div className="mb-4"><ChatEntrySwitch current="nuwa" /></div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div role="group" aria-label="选择云朵教学模式" className="inline-flex rounded-2xl border border-line bg-white p-1">
            {(Object.keys(NUWA_AGENTS) as NuwaMode[]).map(value => (
              <button key={value} type="button" aria-pressed={mode === value}
                onClick={() => { const next = new URLSearchParams(params); next.set('mode', value); setParams(next, { replace: true }); }}
                className={cn(actionClass, 'min-w-24', mode === value && 'bg-primary-100 hover:bg-primary-100')}>
                {NUWA_AGENTS[value].label}
              </button>
            ))}
          </div>
          <p className="text-sm text-ink/75">{NUWA_AGENTS[mode].description}</p>
        </div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-white px-4 py-3">
          <p className="max-w-3xl text-sm leading-6 text-ink/80">
            飞问和女娲使用不同账号。若框内登录后仍停在登录页，请独立打开女娲完成登录和对话；浏览器可能限制嵌入页保存登录状态。
          </p>
          <a href={nuwaAgentUrl(mode)} target="_blank" rel="noopener noreferrer"
            className={cn(actionClass, 'shrink-0 bg-primary-100 hover:bg-primary-200')}>
            独立登录并对话<ExternalLink size={15} aria-hidden="true" />
          </a>
        </div>
        <div className="flex min-h-[580px] flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-white sm:min-h-[640px]">
          {visited.map(value => (
            <div key={value} hidden={mode !== value} className={mode === value ? 'flex min-h-0 flex-1 flex-col' : ''}>
              <AgentFrame mode={value} />
            </div>
          ))}
        </div>
        <footer className="flex flex-wrap items-center justify-between gap-2 pt-3 text-xs leading-5 text-ink/75">
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <Link to="/legal/privacy" className="underline underline-offset-4">隐私政策</Link>
          </div>
        </footer>
      </main>
      <BottomNav />
    </div>
  );
}
