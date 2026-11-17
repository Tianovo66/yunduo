import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, HelpCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { selfCheckService, type SelfCheck, type SelfCheckOverview, type CheckTopic, type CheckPurpose } from '@/lib/self-checks';
import { useAuth } from '@/lib/auth-context';

const primary = 'min-h-11 bg-primary-400 text-ink hover:bg-primary-300';
const labels: Record<string, string> = {
  noHintCorrect: '未用站内提示答对', supportedCorrect: '提示后答对', uncertainCorrect: '答对但仍不确定',
  transferCorrect: '变式答对', reviewCorrect: '间隔复查答对', needsSupport: '尚未答对',
};
const date = (value: string) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function SelfCheckPage() {
  const { user } = useAuth();
  return user ? <SelfCheckSession key={user.id} /> : null;
}
function SelfCheckSession() {
  const [overview, setOverview] = useState<SelfCheckOverview | null>(null);
  const [topic, setTopic] = useState<CheckTopic>('mach');
  const [current, setCurrent] = useState<SelfCheck | null>(null);
  const [answer, setAnswer] = useState('');
  const [reasoning, setReasoning] = useState('');
  const [confidence, setConfidence] = useState<'sure' | 'unsure' | ''>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState('');
  const [retryLabel, setRetryLabel] = useState('重试刚才操作');
  const [expiredId, setExpiredId] = useState<string | null>(null);
  const retryAction = useRef<(() => Promise<void>) | null>(null);
  const alive = useRef(true);
  const running = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    alive.current = true;
    void selfCheckService.overview().then(value => { if (alive.current) setOverview(value); })
      .catch(() => { if (alive.current) { setError('暂时无法读取自测记录，请重试。'); retryAction.current = refresh; setRetryLabel('重新读取记录'); } })
      .finally(() => { if (alive.current) setReady(true); });
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    setExpiredId(null);
    if (!current || current.result) return;
    const remaining = Date.parse(current.expiresAt) - Date.now();
    const timer = window.setTimeout(() => setExpiredId(current.id), Math.max(0, Math.min(remaining + 1, 2147483647)));
    return () => window.clearTimeout(timer);
  }, [current?.id, current?.expiresAt, current?.result]);
  const run = async (action: () => Promise<void>, recovery = '重试刚才操作') => {
    if (running.current) return;
    running.current = true; setBusy(true); setError(''); setNotice('');
    try { await action(); retryAction.current = null; }
    catch (e) { if (alive.current) {
      setError(e instanceof Error ? e.message : '操作未完成，请稍后重试。'); retryAction.current = action; setRetryLabel(recovery);
      if ((e as { status?: number }).status === 410 && current) setExpiredId(current.id);
    } }
    finally { running.current = false; if (alive.current) setBusy(false); }
  };
  const refresh = async () => {
    const value = await selfCheckService.overview();
    if (alive.current) { setOverview(value); setReady(true); }
  };
  const select = (check: SelfCheck) => {
    setCurrent(check); setAnswer(''); setReasoning(''); setConfidence(''); setError(''); setNotice('');
    requestAnimationFrame(() => heading.current?.focus());
  };
  const start = (purpose: CheckPurpose = 'initial', parent?: SelfCheck) => void run(async () => {
    const check = await selfCheckService.start(parent?.topic ?? topic, purpose, purpose === 'initial' ? undefined : parent?.id);
    if (!alive.current) return;
    select(check);
    // Keep the usable question even if the separate list refresh fails.
    try { await refresh(); } catch { if (alive.current) setNotice('题目已生成，记录列表暂未刷新。'); }
  }, '重新出题');
  const submit = () => {
    if (!current || !confidence || !answer.trim() || !reasoning.trim()) return;
    const number = Number(answer);
    if (!Number.isFinite(number) || number < 0 || number > 1e9) { retryAction.current = null; setError('请填入0至10亿之间的数字，单位按题目要求。'); return; }
    void run(async () => {
      const result = await selfCheckService.answer(current.id, number, reasoning, confidence);
      if (!alive.current) return;
      setCurrent({ ...current, result, reviewDueAt: result.reviewDueAt });
      try { await refresh(); } catch { if (alive.current) setNotice('首次作答已保存，记录列表暂未刷新。'); }
      heading.current?.focus();
    }, '重试提交首次作答');
  };
  const result = current?.result;
  const expired = current && !result && (expiredId === current.id || Date.parse(current.expiresAt) <= Date.now());
  const active = overview?.recent.filter(c => !c.result && Date.parse(c.expiresAt) > Date.now()) ?? [];
  return (
    <main className="mx-auto w-full max-w-3xl min-w-0 bg-mist px-4 pt-5 pb-[calc(5rem+env(safe-area-inset-bottom))] font-sans text-ink">
      <Link to="/chat" className="inline-flex min-h-11 items-center gap-2 text-sm text-ink/80 underline-offset-4 hover:underline"><ArrowLeft size={18} />返回云朵</Link>
      <h1 className="mt-3 text-2xl font-bold">检查理解</h1>
      <p className="mt-2 max-w-prose text-sm leading-relaxed text-ink/80">先写答案与依据，再看反馈。用同知识点变式和隔天复查，积累你是否学会的证据。</p>
      <p className="mt-2 text-xs leading-relaxed text-ink/70">当前支持三个飞行原理知识点的教学模型。数字由规则判分，文字依据留存供回看。</p>
      {error && <div role="alert" className="mt-4 text-sm leading-relaxed text-red-700">{error}{retryAction.current && !expired && <Button variant="link" className="min-h-11 px-2 text-ink" disabled={busy} onClick={() => { if (retryAction.current) void run(retryAction.current, retryLabel); }}>{retryLabel}</Button>}</div>}
      {notice && <p role="status" className="mt-3 text-sm text-ink/80">{notice}</p>}
      {!ready && <p role="status" className="mt-6 text-sm">正在读取你的自测记录…</p>}

      {!current ? (
        <section aria-label="开始自测" className="mt-6 border-t border-line pt-5">
          <label htmlFor="check-topic" className="block text-sm font-semibold">选择要检查的知识点</label>
          <select id="check-topic" value={topic} onChange={e => setTopic(e.target.value as CheckTopic)} disabled={busy || !overview}
            className="mt-2 min-h-11 w-full rounded-lg border border-line bg-white px-3 text-base focus-visible:outline-primary-500">
            {(overview?.topics ?? [{ id: 'mach', name: '马赫数与真空速' }]).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <Button className={`mt-3 w-full ${primary}`} disabled={busy || !overview} onClick={() => start()}>{busy ? '正在出题…' : '开始一道自测'}</Button>
          {active.length > 0 && <div className="mt-5"><h2 className="text-sm font-semibold">继续未完成的自测</h2>{active.slice(0, 3).map(c => <Button key={c.id} variant="ghost" className="mt-1 min-h-11 w-full justify-start whitespace-normal text-left" disabled={busy} onClick={() => select(c)}>{c.topicName} · 继续作答</Button>)}</div>}
        </section>
      ) : (
        <section aria-label="当前自测" className="mt-6 border-t border-line pt-5">
          <div className="flex items-start justify-between gap-2"><h2 ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">{current.topicName} · {current.purpose === 'initial' ? '首次自测' : current.purpose === 'transfer' ? '同知识点变式' : '间隔复查'}</h2>
            <Button variant="ghost" className="min-h-11 shrink-0 px-2" disabled={busy} onClick={() => setCurrent(null)}>回到记录</Button></div>
          <p className="mt-4 whitespace-pre-wrap text-base leading-7 [overflow-wrap:anywhere]">{current.stem}</p>
          <details className="mt-3 text-sm leading-relaxed text-ink/80"><summary className="min-h-11 cursor-pointer py-3">题目条件与适用范围</summary><ul className="list-disc space-y-1 pl-5">{current.assumptions.map(a => <li key={a}>{a}</li>)}</ul></details>
          {!result ? (
            <form onSubmit={e => { e.preventDefault(); submit(); }} className="mt-4 space-y-4">
              <p className="text-xs text-ink/70">题目有效至 {date(current.expiresAt)}。每题只记录首次提交。</p>
              {expired && <div><p role="status" className="text-sm text-red-700">本题已过期，原作答保留在页面，未计入记录。</p><Button type="button" variant="outline" className="mt-2 min-h-11 w-full" disabled={busy} onClick={() => start('initial', current)}>重新出一道自测</Button></div>}
              <div><label htmlFor="check-answer" className="block text-sm font-semibold">你的答案{current.answerUnit !== '1' ? `（${current.answerUnit}）` : '（无单位）'}</label>
                <Input id="check-answer" inputMode="decimal" autoComplete="off" maxLength={32} value={answer} onChange={e => setAnswer(e.target.value)} disabled={busy || Boolean(expired)} className="mt-2 min-h-11 text-base" required /></div>
              <div><label htmlFor="check-reasoning" className="block text-sm font-semibold">列式或判断依据</label><textarea id="check-reasoning" value={reasoning} onChange={e => setReasoning(e.target.value)} maxLength={1000} required disabled={busy || Boolean(expired)} rows={3}
                className="mt-2 w-full resize-y rounded-lg border border-line bg-white p-3 text-base focus-visible:outline-primary-500" aria-describedby="reasoning-note" /><p id="reasoning-note" className="mt-1 text-xs text-ink/70">写下你如何得到答案；文字依据暂不自动判分。</p></div>
              <fieldset disabled={busy || Boolean(expired)}><legend className="text-sm font-semibold">提交前，你对这次作答有把握吗？</legend><div className="mt-1 flex flex-wrap gap-x-5">
                {([['sure', '有把握'], ['unsure', '还不确定']] as const).map(([value, label]) => <label key={value} className="inline-flex min-h-11 items-center gap-2 text-sm"><input type="radio" name="confidence" value={value} checked={confidence === value} onChange={() => setConfidence(value)} required />{label}</label>)}</div></fieldset>
              {current.hintUsed ? <p role="status" className="rounded-lg bg-primary-50 p-3 text-sm leading-relaxed">提示已计入本题记录：{current.hint}</p>
                : <Button type="button" variant="outline" className="min-h-11 w-full whitespace-normal" disabled={busy || Boolean(expired)} onClick={() => void run(async () => {
                  const hint = await selfCheckService.hint(current.id);
                  if (alive.current) setCurrent({ ...current, hintUsed: true, hint: hint.hint });
                }, '重新读取提示')}><HelpCircle size={16} className="mr-2 shrink-0" />看一个提示（会记录使用情况）</Button>}
              <Button type="submit" className={`w-full ${primary}`} disabled={busy || Boolean(expired) || !answer.trim() || !reasoning.trim() || !confidence}>{busy ? '正在处理…' : '提交首次作答'}</Button>
            </form>
          ) : (
            <div className="mt-5 space-y-4" aria-label="自测反馈">
              <p role="status" className="flex items-start gap-2 text-base font-semibold">{result.correct ? <Check size={20} className="mt-0.5 shrink-0" /> : <HelpCircle size={20} className="mt-0.5 shrink-0" />}{result.evidenceLabel}</p>
              <p className="text-sm leading-relaxed">你的答案：{result.submittedAnswer}；规则答案：{result.expectedAnswer} {result.answerUnit === '1' ? '（无单位）' : result.answerUnit}。</p>
              <div><h3 className="text-sm font-semibold">回看你的依据</h3><p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed [overflow-wrap:anywhere]">{result.reasoning}</p></div>
              <div><h3 className="text-sm font-semibold">核对计算过程</h3><ol className="mt-2 list-decimal space-y-2 pl-5 text-sm leading-relaxed">{result.explanationSteps.map(s => <li key={s}>{s}</li>)}</ol></div>
              {result.errorHypothesis && <p className="text-sm leading-relaxed">待核对的可能原因：{result.errorHypothesis}</p>}
              <p className="text-sm leading-relaxed text-ink/80">复查将在 {date(result.reviewDueAt)} 后开放。一次答对还不能说明已经掌握。</p>
              <Button className={`w-full ${primary}`} disabled={busy} onClick={() => start('transfer', current)}>换一道变式检查理解</Button>
              <Link to={`/chat?selfCheckId=${current.id}`} className="flex min-h-11 items-center justify-center rounded-md border border-line bg-white px-3 py-2 text-center text-sm font-semibold">带着这次作答问云朵</Link>
              <details className="text-xs leading-relaxed text-ink/70"><summary className="min-h-11 cursor-pointer py-3">这条记录能说明什么？</summary><ul className="list-disc space-y-1 pl-5">{result.limitations.map(s => <li key={s}>{s}</li>)}</ul></details>
            </div>
          )}
        </section>
      )}

      {overview && <section className="mt-8 border-t border-line pt-5" aria-label="学习证据记录">
        <h2 className="text-lg font-semibold">学习证据</h2>
        <p className="mt-2 text-xs leading-relaxed text-ink/70">{overview.basis}</p>
        <dl className="mt-3 divide-y divide-line text-sm">{Object.entries(labels).map(([code, label]) => <div key={code} className="flex items-center justify-between gap-4 py-2.5"><dt>{label}</dt><dd className="font-semibold">{overview.counts[code] ?? 0} 次</dd></div>)}</dl>
        {overview.due.length > 0 && <div className="mt-6"><h3 className="text-sm font-semibold">到期复查</h3>{overview.due.map(c => <Button key={c.id} variant="outline" className="mt-2 min-h-11 w-full whitespace-normal" disabled={busy} onClick={() => start('review', c)}>复查：{c.topicName}</Button>)}</div>}
        <h3 className="mt-6 text-sm font-semibold">最近的自测</h3>
        {overview.recent.length === 0 ? <p className="mt-2 text-sm text-ink/80">还没有自测记录。完成一道题后，首次作答会保存在这里。</p> : <ul className="mt-2 divide-y divide-line">{overview.recent.map(c => <li key={c.id}><button type="button" className="w-full py-3 text-left focus-visible:outline-primary-500 disabled:opacity-50" disabled={busy} onClick={() => select(c)}><span className="block text-sm font-semibold">{c.topicName}</span><span className="mt-1 block text-xs leading-relaxed text-ink/80">{c.result ? `${c.result.evidenceLabel} · ${date(c.result.gradedAt)}` : Date.parse(c.expiresAt) <= Date.now() ? '未提交，已过期' : '等待首次作答'}</span></button></li>)}</ul>}
      </section>}
    </main>
  );
}
