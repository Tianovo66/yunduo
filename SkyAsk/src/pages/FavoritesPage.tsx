import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { favoriteService } from '@/lib/services';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import { typeLabel } from '@/lib/questionTypes';
import type { Question, PaginatedData } from '@/lib/types';
import CloudIP from '@/components/CloudIP';

// ❌ 旧实现：本页自建 TYPE_LABELS，缺 essay（大题），收藏的大题会显示英文 "essay"。
//    现统一由 @/lib/questionTypes 的 typeLabel() 提供。
// const TYPE_LABELS: Record<string, string> = {
//   single: '单选',
//   multiple: '多选',
//   judge: '判断',
//   fill: '填空',
// };

export default function FavoritesPage() {
  const navigate = useNavigate();
  const { confirm } = useConfirm();
  const { toast } = useToast();

  const [questions, setQuestions] = useState<Question[]>([]);
  const [data, setData] = useState<PaginatedData<Question> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pageRef = useRef(1);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadFavorites = useCallback(async (page: number = 1) => {
    if (page === 1) setLoading(true);
    try {
      const result = await favoriteService.list({ page, size: 20 });
      if (page === 1) {
        setQuestions(result.list);
      } else {
        setQuestions(prev => [...prev, ...result.list]);
      }
      setData(result);
      pageRef.current = result.page;
    } catch (err: any) {
      if (page === 1) setError(err.message || '加载失败');
    }
    setLoading(false);
    setLoadingMore(false);
  }, []);

  useEffect(() => { loadFavorites(1); }, [loadFavorites]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const handleScroll = () => {
      if (loadingMore || !data?.hasMore) return;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 300) {
        setLoadingMore(true);
        loadFavorites(pageRef.current + 1);
      }
    };
    el.addEventListener('scroll', handleScroll);
    return () => el.removeEventListener('scroll', handleScroll);
  }, [loadingMore, data, loadFavorites]);

  const handleUnfavorite = async (questionId: number) => {
    const ok = await confirm({ title: '取消收藏', description: '确定要移除这道题吗？' });
    if (!ok) return;
    try {
      await favoriteService.toggle(questionId);
      setQuestions(prev => prev.filter(q => q.id !== questionId));
      if (data) setData(prev => prev ? { ...prev, total: prev.total - 1 } : prev);
      toast('已取消收藏', 'success');
    } catch {
      toast('取消收藏失败', 'error');
    }
  };

  if (loading && questions.length === 0) {
    return (
      <div className="min-h-screen bg-mist">
        <Header navigate={navigate} />
        <div className="p-4 space-y-2">
          {[1, 2, 3, 4].map(i => <div key={i} className="h-20 bg-line rounded-xl animate-pulse" />)}
        </div>
      </div>
    );
  }

  if (error && questions.length === 0) {
    return (
      <div className="min-h-screen bg-mist">
        <Header navigate={navigate} />
        <div className="text-center py-20">
          <p className="text-red-500 mb-4">{error}</p>
          <Button variant="outline" onClick={() => loadFavorites(1)}>重试</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-mist flex flex-col">
      <Header navigate={navigate} total={data?.total} />

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-2 pb-20">
        {questions.length === 0 ? (
          <div className="text-center py-20">
            <div className="mx-auto mb-4 w-16 h-16"><CloudIP expression="comfort" size={64} /></div>
            <p className="text-ink/40">还没有收藏题目</p>
          </div>
        ) : (
          questions.map(q => (
            <Card
              key={q.id}
              className="cursor-pointer hover:shadow-md transition-shadow rounded-xl"
              onClick={() => navigate(`/questions/${q.id}`)}
            >
              <CardContent className="p-3">
                <div className="flex items-center gap-2 mb-2">
                  <span className="text-xs px-2 py-0.5 rounded bg-primary-50 text-primary-600 font-medium">
                    {typeLabel(q.questionType)}
                  </span>
                  <div className="flex-1" />
                  <button
                    className="text-red-500 hover:text-red-700 p-1"
                    onClick={(e) => { e.stopPropagation(); handleUnfavorite(q.id); }}
                    title="取消收藏"
                  >
                    <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" />
                    </svg>
                  </button>
                </div>
                <p className="text-sm text-ink/80 line-clamp-2">{q.stem}</p>
              </CardContent>
            </Card>
          ))
        )}

        {loadingMore && (
          <div className="text-center py-4">
            <div className="w-6 h-6 border-2 border-primary-500 border-t-transparent rounded-full animate-spin mx-auto" />
          </div>
        )}

        {!data?.hasMore && questions.length > 0 && (
          <p className="text-center text-ink/40 text-sm py-4">已显示全部收藏</p>
        )}
      </div>
    </div>
  );
}

function Header({ navigate, total }: { navigate: ReturnType<typeof useNavigate>; total?: number }) {
  return (
    <header className="bg-white border-b border-line px-4 py-3 flex items-center justify-between sticky top-0 z-10">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate('/')} className="p-1 hover:bg-mist rounded">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h1 className="text-lg font-bold">我的收藏</h1>
      </div>
      {total !== undefined && <span className="text-sm text-ink/40">共 {total} 题</span>}
    </header>
  );
}
