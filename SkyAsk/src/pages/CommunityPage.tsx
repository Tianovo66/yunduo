import { useState, useEffect, useCallback } from 'react';
import { communityService } from '@/lib/services';
import type { CommunityPost, CommunityComment } from '@/lib/services';
import CloudIP from '@/components/CloudIP';
import { cn } from '@/lib/utils';

const TABS = [
  { key: '推荐', tag: undefined as string | undefined, sort: 'hot' as const },
  { key: '求助', tag: '求助', sort: 'new' as const },
  { key: '笔记', tag: '笔记', sort: 'new' as const },
  { key: '经验', tag: '经验', sort: 'new' as const },
];

/** UTC 时间转北京时间显示 */
function fmtTime(s: string) {
  try {
    const d = new Date(String(s).replace(' ', 'T') + 'Z');
    return d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function CommunityPage() {
  const [tab, setTab] = useState(TABS[0]);
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // 发帖弹窗
  const [showComposer, setShowComposer] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tag, setTag] = useState<'求助' | '笔记' | '经验'>('笔记');
  const [publishing, setPublishing] = useState(false);

  // 帖子详情
  const [detail, setDetail] = useState<(CommunityPost & { comments: CommunityComment[] }) | null>(null);
  const [commentText, setCommentText] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const r = await communityService.listPosts(tab.tag, 1, 20, tab.sort);
      setPosts(r.list);
    } catch (err: any) {
      setError(err.message || '加载失败');
    }
    setLoading(false);
  }, [tab]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(t);
  }, [toast]);

  const handleLike = async (post: CommunityPost) => {
    try {
      const r = await communityService.toggleLike(post.id);
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, likes: r.likes, likedByMe: r.liked } : p))
      );
      if (detail && detail.id === post.id) {
        setDetail({ ...detail, likes: r.likes, likedByMe: r.liked });
      }
    } catch (err: any) {
      setToast(err.message || '操作失败');
    }
  };

  const openDetail = async (post: CommunityPost) => {
    try {
      const d = await communityService.getPost(post.id);
      setDetail(d);
    } catch (err: any) {
      setToast(err.message || '加载失败');
    }
  };

  const handlePublish = async () => {
    if (!title.trim() || !content.trim()) {
      setToast('标题和正文都要填写哦');
      return;
    }
    setPublishing(true);
    try {
      const r = await communityService.createPost({ title: title.trim(), content: content.trim(), tag });
      setToast(`发布成功，积分 +${r.gainedPoints}`);
      setShowComposer(false);
      setTitle('');
      setContent('');
      setTag('笔记');
      await load();
    } catch (err: any) {
      setToast(err.message || '发布失败');
    }
    setPublishing(false);
  };

  const handleComment = async () => {
    if (!detail || !commentText.trim()) return;
    try {
      await communityService.addComment(detail.id, commentText.trim());
      setCommentText('');
      setToast('评论成功');
      const d = await communityService.getPost(detail.id);
      setDetail(d);
    } catch (err: any) {
      setToast(err.message || '评论失败');
    }
  };

  // 详情视图
  if (detail) {
    return (
      <div className="min-h-screen bg-mist flex flex-col pb-16">
        <header className="px-4 pt-4 pb-2 flex items-center gap-2">
          <button onClick={() => setDetail(null)} className="p-1.5 -ml-1.5 rounded-full hover:bg-white text-ink/60">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="text-[16px] font-bold">帖子详情</h1>
        </header>

        <div className="flex-1 overflow-y-auto px-4 pt-1">
          <div className="bg-white rounded-2xl border border-line p-4">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-[13px] font-semibold text-ink">{detail.author}</span>
              <TagPill tag={detail.tag} />
              <span className="text-[11px] text-ink/40 ml-auto">{fmtTime(detail.createdAt)}</span>
            </div>
            <h2 className="text-[17px] font-bold text-ink leading-relaxed">{detail.title}</h2>
            <p className="text-[14px] text-ink/80 leading-relaxed mt-2 whitespace-pre-wrap">{detail.content}</p>
            <div className="flex items-center gap-4 mt-4 pt-3 border-t border-line">
              <button onClick={() => handleLike(detail)} className="flex items-center gap-1 text-[13px]">
                <span className={cn('text-base', detail.likedByMe && 'scale-110')}>{detail.likedByMe ? '❤️' : '🤍'}</span>
                <span className="text-ink/60 tabular-nums">{detail.likes}</span>
              </button>
              <span className="text-[13px] text-ink/60">评论 {detail.comments.length}</span>
            </div>
          </div>

          {/* 评论列表 */}
          <div className="mt-4 space-y-3">
            <p className="text-[13px] font-bold text-ink">评论</p>
            {detail.comments.length === 0 ? (
              <p className="text-[13px] text-ink/40 text-center py-6">还没有评论，来抢沙发</p>
            ) : (
              detail.comments.map((c) => (
                <div key={c.id} className="bg-white rounded-xl border border-line px-3.5 py-3">
                  <div className="flex items-center gap-2">
                    <span className="text-[12px] font-semibold text-ink">{c.author}</span>
                    <span className="text-[10px] text-ink/40 ml-auto">{fmtTime(c.createdAt)}</span>
                  </div>
                  <p className="text-[13px] text-ink/80 mt-1">{c.content}</p>
                </div>
              ))
            )}
          </div>
        </div>

        {/* 评论输入 */}
        <div className="bg-white/95 backdrop-blur border-t border-line px-4 py-3">
          <div className="flex items-center gap-2.5">
            <input
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') handleComment(); }}
              placeholder="写下你的评论…"
              className="flex-1 h-11 px-4 rounded-full bg-mist border border-line text-[14px] outline-none focus:border-primary-400 placeholder:text-ink/30"
            />
            <button
              onClick={handleComment}
              disabled={!commentText.trim()}
              className="h-11 px-5 rounded-full bg-primary-400 text-white text-sm font-semibold disabled:opacity-50 active:scale-95 transition-transform"
            >
              发送
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-mist flex flex-col">
      <header className="px-5 pt-5 pb-3 flex items-center gap-3 bg-gradient-to-b from-primary-100 to-mist">
        <div className="flex-1 min-w-0">
          <h1 className="text-[20px] font-bold text-ink leading-tight">社区</h1>
        </div>
        <CloudIP expression="encourage" size={44} className="shrink-0" />
      </header>

      {/* 分类 tab */}
      <div className="px-5 py-2 flex gap-2 overflow-x-auto no-scrollbar">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t)}
            className={cn(
              'shrink-0 px-4 py-1.5 rounded-full text-[13px] font-semibold transition-colors',
              tab.key === t.key ? 'bg-primary-400 text-white' : 'bg-white text-ink/60 border border-line'
            )}
          >
            {t.key}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto px-5 pt-2 pb-24 space-y-3">
        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map((i) => <div key={i} className="h-28 bg-white/70 rounded-2xl animate-pulse" />)}
          </div>
        ) : error ? (
          <div className="text-center py-16">
            <CloudIP expression="comfort" size={64} className="mx-auto mb-3" />
            <p className="text-red-500 mb-4 text-sm">{error}</p>
            <button onClick={load} className="h-9 px-5 rounded-xl border border-line bg-white text-sm text-ink">重试</button>
          </div>
        ) : posts.length === 0 ? (
          <div className="text-center py-16">
            <CloudIP expression="celebrate" size={80} className="mx-auto mb-3" float />
            <p className="text-[15px] font-semibold text-ink/60">还没有帖子，来分享第一条吧</p>
            <button
              onClick={() => setShowComposer(true)}
              className="mt-4 h-10 px-6 rounded-full bg-primary-400 text-white text-sm font-bold active:scale-95 transition-transform"
            >
              去发帖
            </button>
          </div>
        ) : (
          posts.map((p) => (
            <button
              key={p.id}
              onClick={() => openDetail(p)}
              className="w-full bg-white rounded-2xl border border-line p-4 text-left active:scale-[0.99] transition-transform"
            >
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-ink">{p.author}</span>
                <TagPill tag={p.tag} />
                <span className="text-[11px] text-ink/40 ml-auto">{fmtTime(p.createdAt)}</span>
              </div>
              <p className="text-[15px] font-bold text-ink mt-2 leading-snug">{p.title}</p>
              <p className="text-[13px] text-ink/50 mt-1 line-clamp-2">{p.content}</p>
              <div className="flex items-center gap-4 mt-3">
                <span
                  onClick={(e) => { e.stopPropagation(); handleLike(p); }}
                  className="flex items-center gap-1 text-[13px] text-ink/60"
                >
                  <span>{p.likedByMe ? '❤️' : '🤍'}</span>
                  <span className="tabular-nums">{p.likes}</span>
                </span>
                <span className="text-[13px] text-ink/60">💬 {p.commentsCount}</span>
              </div>
            </button>
          ))
        )}
      </div>

      {/* 发帖 FAB */}
      <button
        onClick={() => setShowComposer(true)}
        className="fixed right-5 bottom-20 w-12 h-12 rounded-full bg-primary-400 text-white flex items-center justify-center shadow-soft active:scale-95 transition-transform"
        aria-label="发帖"
      >
        <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.4}>
          <path strokeLinecap="round" d="M12 5v14M5 12h14" />
        </svg>
      </button>

      {/* 发帖弹窗 */}
      {showComposer && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-ink/40" onClick={() => setShowComposer(false)}>
          <div
            className="w-full max-w-md bg-white rounded-t-3xl p-5 pb-8 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-[17px] font-bold text-ink">发布帖子</h3>
              <button onClick={() => setShowComposer(false)} className="p-1.5 rounded-full hover:bg-mist text-ink/50" aria-label="关闭">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            <div className="flex gap-2 mb-3">
              {(['求助', '笔记', '经验'] as const).map((t) => (
                <button
                  key={t}
                  onClick={() => setTag(t)}
                  className={cn(
                    'px-4 py-1.5 rounded-full text-[13px] font-semibold border transition-colors',
                    tag === t ? 'bg-primary-400 text-white border-primary-400' : 'bg-white text-ink/60 border-line'
                  )}
                >
                  {t}
                </button>
              ))}
            </div>

            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="标题（不超过 100 字）"
              maxLength={100}
              className="w-full h-11 px-4 rounded-xl bg-mist border border-line text-[14px] outline-none focus:border-primary-400 mb-3"
            />
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="分享你的学习经验、笔记，或向同学求助…"
              rows={5}
              maxLength={2000}
              className="w-full rounded-xl bg-mist border border-line px-4 py-3 text-[14px] outline-none focus:border-primary-400 resize-none"
            />
            <button
              onClick={handlePublish}
              disabled={publishing || !title.trim() || !content.trim()}
              className="w-full mt-4 h-12 rounded-2xl bg-primary-400 text-white text-[16px] font-bold disabled:opacity-50 active:scale-[0.99] transition-transform"
            >
              {publishing ? '发布中…' : '发布（积分 +10）'}
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-24 z-50 px-4 py-2 rounded-full bg-ink/85 text-white text-xs shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

function TagPill({ tag }: { tag: string }) {
  const color = tag === '求助' ? 'bg-red-50 text-red-500' : tag === '经验' ? 'bg-amber-50 text-amber-600' : 'bg-primary-50 text-primary-600';
  return <span className={cn('text-[11px] px-2 py-0.5 rounded-full font-medium', color)}>{tag}</span>;
}
