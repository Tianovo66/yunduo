import { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { personalLearningService as learningRecordsService, type LearningRecordsGrant } from '@/lib/services';

export default function LearningRecordsAuthorization() {
  const [grant, setGrant] = useState<LearningRecordsGrant | null>(null);
  const [expired, setExpired] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!grant) return;
    const timer = window.setTimeout(() => { setExpired(true); setNotice('授权已过期，女娲不能继续读取或写回。需要时可重新授权。'); }, Math.max(0, Date.parse(grant.expiresAt) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [grant]);
  async function authorize() {
    setPending(true); setNotice('');
    try {
      if (grant && !expired) await learningRecordsService.revoke(grant.learningCode);
      const next = await learningRecordsService.authorize();
      setGrant(next); setExpired(false); setNotice('授权已生成。只把授权码提供给你自己的女娲云朵会话。');
    } catch { setNotice('未能完成授权，请检查登录状态后重试。'); }
    finally { setPending(false); }
  }
  async function revoke() {
    if (!grant) return;
    setPending(true); setNotice('');
    try { await learningRecordsService.revoke(grant.learningCode); setGrant(null); setNotice('本次授权已撤销。'); }
    catch { setNotice('撤销未成功，请重试；授权仍会在5分钟后自动失效。'); }
    finally { setPending(false); }
  }
  async function copy() {
    if (!grant || expired) return;
    try { await navigator.clipboard.writeText(grant.learningCode); setNotice('授权码已复制。请粘贴到你自己的女娲云朵会话。'); }
    catch { setNotice('浏览器不允许自动复制，请选中下面的授权码手动复制。'); }
  }
  return <Dialog>
    <DialogTrigger asChild><button type="button" className="shrink-0 rounded-full border border-line bg-white px-3 py-2 text-xs font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-400">女娲授权</button></DialogTrigger>
    <DialogContent className="max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto bg-white text-ink">
      <DialogHeader>
        <DialogTitle>授权女娲云朵使用学习记录</DialogTitle>
        <DialogDescription className="text-sm leading-relaxed text-ink/70">在飞问里，云朵直接使用你的当前登录身份。只有在女娲独立页面使用时，才需要本次授权。</DialogDescription>
      </DialogHeader>
      <p className="text-sm leading-relaxed">确认后，持授权码的会话可读取你本人的知识点学习证据，并把你在女娲中完成且经服务端核验的练习结果写回飞问。授权5分钟有效、最多调用40次；不能修改既有作答、成绩或其他学生数据，也不会提供登录令牌。</p>
      {grant && !expired && <div className="space-y-2">
        <label className="block text-sm font-medium" htmlFor="learning-code">本次女娲学习授权码</label>
        <input id="learning-code" readOnly value={grant.learningCode} onFocus={event => event.currentTarget.select()} className="w-full min-w-0 rounded-md border border-line p-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-400" />
        <p className="text-xs text-ink/70">到期时间：{new Date(grant.expiresAt).toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai' })}（北京时间）。授权码请勿公开分享。</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={pending} onClick={() => void copy()} className="rounded-md bg-primary-400 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">复制授权码</button>
          <button type="button" disabled={pending} onClick={() => void revoke()} className="rounded-md border border-line px-4 py-2 text-sm disabled:opacity-50">撤销本次授权</button>
        </div>
      </div>}
      {(!grant || expired) && <button type="button" disabled={pending} onClick={() => void authorize()} className="rounded-md bg-primary-400 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50">{pending ? '正在授权…' : '同意读取证据并写回本次练习'}</button>}
      <p role="status" aria-live="polite" className="min-h-5 text-sm text-ink/70">{notice}</p>
    </DialogContent>
  </Dialog>;
}
