import { useNavigate, useParams, Navigate } from 'react-router-dom';
import { getLegalDoc } from '@/lib/legalDocs';

/**
 * 合规文档页（/legal/:doc）——公开路由，不在 AuthGuard 之内。
 * 🔴 隐私政策/用户协议/收集清单等属于应用市场提审材料，必须未登录可访问。
 * 内容见 src/lib/legalDocs.ts（当前为带醒目标识的模板占位，上线前需替换）。
 */
export default function LegalPage() {
  const { doc: slug } = useParams<{ doc: string }>();
  const navigate = useNavigate();
  const doc = slug ? getLegalDoc(slug) : undefined;

  if (!doc) return <Navigate to="/" replace />;

  return (
    <div className="min-h-screen bg-mist pb-16">
      <header className="bg-white border-b border-line px-4 py-3 flex items-center gap-3 sticky top-0 z-10">
        <button onClick={() => navigate(-1)} className="p-1 hover:bg-mist rounded" aria-label="返回">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h1 className="text-lg font-bold">{doc.title}</h1>
      </header>

      <div className="max-w-lg mx-auto p-4">
        {doc.draft && (
          <div className="mb-4 px-4 py-3 rounded-xl bg-warm/30 border border-warm text-[13px] text-ink leading-relaxed">
            ⚠️ 示例文本，上线前需替换为法务审核后的正式条款。
          </div>
        )}

        <div className="bg-white rounded-2xl border border-line p-5">
          <p className="text-[12px] text-ink/40 mb-4">更新日期：{doc.updatedAt}</p>
          {doc.sections.map((s) => (
            <section key={s.heading} className="mb-5 last:mb-0">
              <h2 className="text-[15px] font-bold text-ink mb-2">{s.heading}</h2>
              {s.paragraphs.map((p, i) => (
                <p key={i} className="text-[13px] text-ink/70 leading-relaxed mb-2 last:mb-0">
                  {p}
                </p>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
