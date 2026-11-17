import { Check, ChevronDown, CircleAlert, Loader2, Wrench } from 'lucide-react';
import type { ResponseState } from '@/lib/chat-response';

export default function ChatActivity({ response }: { response: ResponseState }) {
  const events = response.activity ?? [];
  return <div className="mb-3 w-full min-w-0 text-xs leading-relaxed text-ink/80">
    {events.length > 0 && <details open={response.isStreaming || undefined} className="group rounded-xl border border-line bg-white/60 px-3">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500">
        {response.isStreaming ? <Loader2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 motion-safe:animate-spin" /> : <Wrench aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
        <span className="flex-1">{response.isStreaming ? '正在处理' : response.hasError ? '处理未完成' : '处理完成'} · {events.length} 个步骤</span>
        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <ol className="space-y-3 border-t border-line py-3">
        {events.map((event, index) => <li key={index} className="flex min-w-0 gap-2.5">
          <span className="mt-0.5 shrink-0" aria-hidden="true">{event.state === 'error' ? <CircleAlert className="h-3.5 w-3.5 text-red-700" /> : event.state === 'running' && response.isStreaming ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> : <Check className="h-3.5 w-3.5" />}</span>
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <p className="font-medium">{event.message}<span className="ml-2 font-normal text-ink/60">{event.state === 'running' ? '执行中' : event.state === 'error' ? '未完成' : ''}</span></p>
            {event.tool && <p className="mt-0.5 text-ink/60">{event.tool}</p>}
            {event.detail && <p className="mt-1">{event.detail}</p>}
            {!!event.sources?.length && <ul className="mt-1 space-y-1 text-ink/70">{event.sources.map((source, i) => <li key={i}>{source}</li>)}</ul>}
          </div>
        </li>)}
      </ol>
    </details>}
    {response.isStreaming && <p role="status" aria-live="polite" className="mt-2">{[...events].reverse().find(e => e.state === 'running')?.message || (response.content ? '正在输出回答…' : '正在准备请求…')}</p>}
    {response.errorMessage && <p role="alert" className="mt-2 text-sm text-red-700">{response.errorMessage}</p>}
  </div>;
}
