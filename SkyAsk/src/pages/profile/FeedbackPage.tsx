import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { feedbackService } from '@/lib/services';

/**
 * 留言反馈（/profile/feedback）——
 * 内容写入后端 user_feedback 表（已实测入库）；后台管理界面后续按需补。
 */
export default function FeedbackPage() {
  const navigate = useNavigate();
  const [content, setContent] = useState('');
  const [contact, setContact] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [tip, setTip] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const submit = async () => {
    const c = content.trim();
    if (!c) return setTip('请先填写反馈内容');
    setSubmitting(true);
    try {
      await feedbackService.submit(c, contact.trim() || undefined);
      setDone(true);
    } catch (e: any) {
      setTip(e.message || '提交失败，请稍后重试');
    }
    setSubmitting(false);
  };

  return (
    <div className="min-h-screen bg-mist pb-16">
      <header className="bg-white border-b border-line px-4 py-3 flex items-center gap-3 sticky top-0 z-10">
        <button onClick={() => navigate(-1)} className="p-1 hover:bg-mist rounded" aria-label="返回">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h1 className="text-lg font-bold">留言反馈</h1>
      </header>

      <div className="max-w-lg mx-auto p-4">
        {done ? (
          <div className="bg-white rounded-2xl border border-line p-8 text-center">
            <p className="text-[15px] font-bold text-ink">已收到你的反馈 🙌</p>
            <p className="text-[13px] text-ink/50 mt-2">我们会认真阅读每一条建议，感谢你的帮助！</p>
            <button
              onClick={() => navigate(-1)}
              className="mt-6 h-10 px-6 rounded-xl bg-primary-500 text-white text-sm font-bold"
            >
              返回
            </button>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-line p-4 space-y-4">
            <div>
              <label className="text-[13px] font-semibold text-ink block mb-2">
                反馈内容 <span className="text-red-400">*</span>
              </label>
              <textarea
                value={content}
                onChange={(e) => setContent(e.target.value)}
                rows={6}
                maxLength={2000}
                placeholder="功能建议、题目纠错、体验问题……都可以告诉我们"
                className="w-full rounded-xl border border-line bg-mist p-3 text-sm text-ink outline-none focus:border-primary-400 resize-none"
              />
              <p className="text-[11px] text-ink/35 text-right mt-1 tabular-nums">{content.length}/2000</p>
            </div>
            <div>
              <label className="text-[13px] font-semibold text-ink block mb-2">联系方式（选填）</label>
              <input
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                maxLength={128}
                placeholder="手机号 / 邮箱 / 微信号，方便我们回复你"
                className="w-full h-11 px-3.5 rounded-xl border border-line bg-mist text-sm text-ink outline-none focus:border-primary-400"
              />
            </div>
            <button
              onClick={submit}
              disabled={submitting}
              className="w-full h-11 rounded-xl bg-primary-500 text-white text-sm font-bold active:scale-[0.99] transition-transform disabled:opacity-60"
            >
              {submitting ? '提交中…' : '提交反馈'}
            </button>
          </div>
        )}
      </div>

      {tip && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-40 px-4 py-2 rounded-full bg-ink/85 text-white text-xs shadow-lg">
          {tip}
        </div>
      )}
    </div>
  );
}
