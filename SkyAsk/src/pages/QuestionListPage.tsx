import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { questionService } from '@/lib/services';
import { typeLabel, TYPE_OPTIONS as ALL_TYPE_OPTIONS } from '@/lib/questionTypes';
import type { Question, PaginatedData } from '@/lib/types';

// ❌ 旧实现：本页自建 TYPE_LABELS / TYPE_OPTIONS，均缺 essay（大题），
//    导致大题徽标显示原始英文 "essay"，且题型筛选里根本选不到大题。
//    现统一由 @/lib/questionTypes 提供（与后端 constants/questionTypes.js 同源）。
// const TYPE_LABELS: Record<string, string> = {
//   single: '单选',
//   multiple: '多选',
//   judge: '判断',
//   fill: '填空',
// };
//
// const TYPE_OPTIONS = [
//   { value: '', label: '全部' },
//   { value: 'single', label: '单选' },
//   { value: 'multiple', label: '多选' },
//   { value: 'judge', label: '判断' },
//   { value: 'fill', label: '填空' },
// ];

/** 筛选下拉：'' = 不限题型，其余项由题型单一源生成（新增题型自动出现） */
const TYPE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部' },
  ...ALL_TYPE_OPTIONS.map(o => ({ value: o.value as string, label: o.label })),
];

const DIFFICULTY_OPTIONS = [
  { value: 0, label: '全部' },
  { value: 1, label: '⭐' },
  { value: 2, label: '⭐⭐' },
  { value: 3, label: '⭐⭐⭐' },
  { value: 4, label: '⭐⭐⭐⭐' },
  { value: 5, label: '⭐⭐⭐⭐⭐' },
];

export default function QuestionListPage() {
  const { subjectId: subjectIdStr } = useParams<{ subjectId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const subjectId = parseInt(subjectIdStr || '0');
  const subjectName = searchParams.get('name') || (location.state as any)?.subjectName || '题目';

  const [data, setData] = useState<PaginatedData<Question> | null>(null);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState('');
  const [appliedKeyword, setAppliedKeyword] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [difficultyFilter, setDifficultyFilter] = useState(0);
  const pageRef = useRef(1);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadQuestions = useCallback(async (page: number = 1) => {
    if (page === 1) setLoading(true);
    try {
      const result = await questionService.list({
        subjectId,
        keyword: appliedKeyword,
        type: typeFilter || undefined,
        difficulty: difficultyFilter > 0 ? difficultyFilter : undefined,
        page,
        size: 20,
      });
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
  }, [subjectId, appliedKeyword, typeFilter, difficultyFilter]);

  useEffect(() => {
    loadQuestions(1);
  }, [loadQuestions]);

  const handleSearch = (override?: string) => {
    const kw = (override !== undefined ? override : keyword).trim();
    setAppliedKeyword(kw);
  };

  const handleTypeChange = (type: string) => {
    setTypeFilter(type);
  };

  const handleDifficultyChange = (diff: number) => {
    setDifficultyFilter(diff);
  };

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const handleScroll = () => {
      if (loadingMore || !data?.hasMore) return;
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 300) {
        setLoadingMore(true);
        loadQuestions(pageRef.current + 1);
      }
    };

    el.addEventListener('scroll', handleScroll);
    return () => el.removeEventListener('scroll', handleScroll);
  }, [loadingMore, data, loadQuestions]);

  if (loading && questions.length === 0) {
    return (
      <div className="min-h-screen bg-mist">
        <header className="bg-white border-b border-line px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/')} className="p-1 hover:bg-gray-100 rounded">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <h1 className="text-lg font-bold">{subjectName}</h1>
          </div>
        </header>
        <div className="p-4 space-y-3">
          {[1, 2, 3, 4, 5, 6].map(i => (
            <div key={i} className="h-20 bg-line rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error && questions.length === 0) {
    return (
      <div className="min-h-screen bg-mist">
        <header className="bg-white border-b px-4 py-3 flex items-center gap-3">
          <button onClick={() => navigate('/')} className="p-1 hover:bg-gray-100 rounded">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="text-lg font-bold">{subjectName}</h1>
        </header>
        <div className="text-center py-20">
          <p className="text-red-500 mb-4">{error}</p>
          <Button variant="outline" onClick={() => loadQuestions(1)}>重试</Button>
        </div>
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div className="min-h-screen bg-mist">
        <header className="bg-white border-b border-line px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => navigate('/')} className="p-1 hover:bg-gray-100 rounded">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
              </svg>
            </button>
            <h1 className="text-lg font-bold">{subjectName}</h1>
          </div>
        </header>
        <SearchBar
          value={keyword}
          onChange={setKeyword}
          onSearch={handleSearch}
          appliedKeyword={appliedKeyword}
        />
        <FilterBar
          typeFilter={typeFilter}
          difficultyFilter={difficultyFilter}
          onTypeChange={handleTypeChange}
          onDifficultyChange={handleDifficultyChange}
        />
        <div className="text-center py-20">
          <p className="text-ink/40 text-lg">
            {appliedKeyword ? '未找到相关题目，换个关键词试试' : '该科目暂无题目'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-mist flex flex-col">
      <header className="bg-white border-b border-line px-4 py-3 flex items-center justify-between sticky top-0 z-10">
        <div className="flex items-center gap-3">
          <button onClick={() => navigate('/')} className="p-1 hover:bg-gray-100 rounded">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="text-lg font-bold">{subjectName}</h1>
        </div>
        {/* 「考试模式」按钮已随模拟考试功能下线删除（2026-10） */}
      </header>

      <SearchBar
        value={keyword}
        onChange={setKeyword}
        onSearch={handleSearch}
        appliedKeyword={appliedKeyword}
      />

      <FilterBar
        typeFilter={typeFilter}
        difficultyFilter={difficultyFilter}
        onTypeChange={handleTypeChange}
        onDifficultyChange={handleDifficultyChange}
      />

      <div className="px-4 py-2 bg-mist border-b border-line text-sm text-ink/50">
        共 {data?.total ?? questions.length} 题
        {appliedKeyword ? `（搜索"${appliedKeyword}"）` : ''}
        {typeFilter ? `（${typeLabel(typeFilter)}）` : ''}
      </div>

      <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-2">
        {questions.map((q) => (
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
                <div className="flex">
                  {[1, 2, 3, 4, 5].map(i => (
                    <svg
                      key={i}
                      className={`w-3 h-3 ${i <= q.difficulty ? 'text-amber-400' : 'text-gray-300'}`}
                      fill="currentColor"
                      viewBox="0 0 20 20"
                    >
                      <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                    </svg>
                  ))}
                </div>
              </div>
              <p className="text-sm text-ink/80 line-clamp-2">{q.stem}</p>
            </CardContent>
          </Card>
        ))}

        {loadingMore && (
          <div className="text-center py-4">
            <div className="w-6 h-6 border-2 border-primary-500 border-t-transparent rounded-full animate-spin mx-auto" />
          </div>
        )}

        {!data?.hasMore && questions.length > 0 && (
          <p className="text-center text-ink/40 text-sm py-4">已显示全部题目</p>
        )}
      </div>
    </div>
  );
}

function FilterBar({
  typeFilter,
  difficultyFilter,
  onTypeChange,
  onDifficultyChange,
}: {
  typeFilter: string;
  difficultyFilter: number;
  onTypeChange: (type: string) => void;
  onDifficultyChange: (diff: number) => void;
}) {
  return (
    <div className="bg-white border-b px-3 py-2 space-y-2">
      <div className="flex gap-2 overflow-x-auto">
        <span className="text-xs text-ink/40 flex-shrink-0 leading-7">题型:</span>
        {TYPE_OPTIONS.map(opt => (
          <button
            key={opt.value}
            className={`px-2.5 py-1 rounded-full text-xs whitespace-nowrap transition-colors ${
              typeFilter === opt.value
                ? 'bg-primary-500 text-white'
                : 'bg-mist text-ink/60 hover:bg-primary-50'
            }`}
            onClick={() => onTypeChange(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>
      <div className="flex gap-2 overflow-x-auto">
        <span className="text-xs text-ink/40 flex-shrink-0 leading-7">难度:</span>
        {DIFFICULTY_OPTIONS.map(opt => (
          <button
            key={opt.value}
            className={`px-2.5 py-1 rounded-full text-xs whitespace-nowrap transition-colors ${
              difficultyFilter === opt.value
                ? 'bg-primary-500 text-white'
                : 'bg-mist text-ink/60 hover:bg-primary-50'
            }`}
            onClick={() => onDifficultyChange(opt.value)}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function SearchBar({
  value,
  onChange,
  onSearch,
  appliedKeyword,
}: {
  value: string;
  onChange: (v: string) => void;
  onSearch: (kw?: string) => void;
  appliedKeyword: string;
}) {
  return (
    <div className="px-4 py-2 bg-mist border-b border-line">
      <form
        onSubmit={(e) => { e.preventDefault(); onSearch(value); }}
        className="flex items-center gap-2"
      >
        <div className="relative flex-1">
          <svg
            className="w-4 h-4 text-ink/40 absolute left-3 top-1/2 -translate-y-1/2"
            fill="none" viewBox="0 0 24 24" stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <Input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder="搜索题干关键词..."
            className="pl-9"
          />
        </div>
        <Button type="submit" size="sm" variant="outline" className="flex-shrink-0">搜索</Button>
        {appliedKeyword && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="flex-shrink-0"
            onClick={() => { onChange(''); onSearch(''); }}
          >
            清除
          </Button>
        )}
      </form>
    </div>
  );
}
