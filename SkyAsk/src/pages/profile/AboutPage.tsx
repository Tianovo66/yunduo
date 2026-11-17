import { useNavigate } from 'react-router-dom';
import { LEGAL_DOCS } from '@/lib/legalDocs';
import CloudIP from '@/components/CloudIP';

/**
 * 关于我们（/profile/about）——应用信息 + 六份合规文档入口。
 * 文档本身渲染在公开路由 /legal/:doc（应用市场要求未登录也可访问）。
 */
export default function AboutPage() {
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-mist pb-16">
      <header className="bg-white border-b border-line px-4 py-3 flex items-center gap-3 sticky top-0 z-10">
        <button onClick={() => navigate(-1)} className="p-1 hover:bg-mist rounded" aria-label="返回">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h1 className="text-lg font-bold">关于我们</h1>
      </header>

      <div className="max-w-lg mx-auto p-4 space-y-4">
        {/* 应用信息 */}
        <div className="bg-white rounded-2xl border border-line p-5 flex items-center gap-4">
          <CloudIP expression="encourage" size={56} />
          <div>
            <div className="text-[17px] font-bold text-ink">飞问 SkyAsk</div>
            <p className="text-[12px] text-ink/45 mt-1">民航专业刷题与答疑 · 云朵陪学</p>
            <p className="text-[11px] text-ink/35 mt-0.5">版本 v1.0.0</p>
          </div>
        </div>

        {/* 合规文档 */}
        <div className="bg-white rounded-2xl border border-line divide-y divide-line">
          {LEGAL_DOCS.map((doc) => (
            <button
              key={doc.slug}
              onClick={() => navigate(`/legal/${doc.slug}`)}
              className="w-full flex items-center justify-between px-4 py-3.5 hover:bg-mist transition-colors text-left"
            >
              <span className="text-sm text-ink">{doc.title}</span>
              <span className="flex items-center gap-2">
                {doc.draft && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-warm/40 text-ink/60">示例</span>
                )}
                <svg className="w-4 h-4 text-ink/30" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                </svg>
              </span>
            </button>
          ))}
        </div>

        <p className="text-[11px] text-ink/35 text-center leading-relaxed px-4">
          题库内容仅供学习参考，不构成任何考试承诺。<br />如有建议或问题，欢迎通过「留言反馈」告诉我们。
        </p>
      </div>
    </div>
  );
}
