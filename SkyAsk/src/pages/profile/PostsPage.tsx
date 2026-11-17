import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { communityService, type CommunityPost } from '@/lib/services';
import { useConfirm } from '@/hooks/useConfirm';
import { useAuth } from '@/lib/auth-context';

/**
 * 发帖管理（/profile/posts）——
 * 列出「我发布的」帖子（拉全量后按作者过滤；当前帖子量小，无需分页接口），
 * 支持删除自己的帖子（后端仅作者本人可删，级联清评论/点赞）。
 */
export default function PostsPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { confirm } = useConfirm();

  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [tip, setTip] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await communityService.listPosts(undefined, 1, 50, 'new');
      setPosts((r.list || []).filter((p) => p.author === user?.username));
    } catch {
      setPosts([]);
    }
    setLoading(false);
  }, [user?.username]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!tip) return;
    const t = setTimeout(() => setTip(null), 2400);
    return () => clearTimeout(t);
  }, [tip]);

  const remove = async (post: CommunityPost) => {
    const ok = await confirm({
      title: '删除帖子',
      description: `确定删除《${post.title}》吗？该帖的评论与点赞会一并删除，不可恢复。`,
    });
    if (!ok) return;
    try {
      await communityService.remove(post.id);
      setTip('已删除');
      await load();
    } catch (e: any) {
      setTip(e.message || '删除失败');
    }
  };

  return (
    <div className="min-h-screen bg-mist pb-16">
      <header className="bg-white border-b border-line px-4 py-3 flex items-center gap-3 sticky top-0 z-10">
        <button onClick={() => navigate(-1)} className="p-1 hover:bg-mist rounded" aria-label="返回">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h1 className="text-lg font-bold">发帖管理</h1>
        <span className="ml-auto text-[12px] text-ink/40">共 {posts.length} 篇</span>
      </header>

      <div className="max-w-lg mx-auto p-4 space-y-3">
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => <div key={i} className="h-20 bg-white/70 rounded-2xl animate-pulse" />)}
          </div>
        ) : posts.length === 0 ? (
          <div className="text-center py-16 text-ink/40 text-sm">
            还没有发过帖子，去「社区」分享一篇吧
          </div>
        ) : (
          posts.map((p) => (
            <div key={p.id} className="bg-white rounded-2xl border border-line p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-primary-50 text-primary-600 font-medium shrink-0">
                      {p.tag}
                    </span>
                    <h3 className="text-[15px] font-bold text-ink truncate">{p.title}</h3>
                  </div>
                  <p className="text-[12px] text-ink/45 mt-1.5 line-clamp-2">{p.content}</p>
                  <p className="text-[11px] text-ink/35 mt-2 tabular-nums">
                    👍 {p.likes} · 💬 {p.commentsCount} · {p.createdAt}
                  </p>
                </div>
                <button
                  onClick={() => remove(p)}
                  className="shrink-0 text-[12px] text-red-500 border border-line rounded-full px-3 py-1 active:scale-95 transition-transform"
                >
                  删除
                </button>
              </div>
            </div>
          ))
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
