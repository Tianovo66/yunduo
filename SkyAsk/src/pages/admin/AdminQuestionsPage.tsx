/**
 * 管理端题库列表 —— 筛选 / 分页 / 删除（带影响面二次确认）。
 *
 * 🔴 删除是两段式的：
 *    第一次 DELETE 不带 confirm → 后端返回 409 + 影响面统计（关联选项 / 作答记录 / 错题本 / 收藏）。
 *    把影响面摊给管理员看，确认后再带 confirm=true 调一次才真删。
 *    adminService.deleteQuestion 已把 409 当正常返回处理（validateStatus 放行）。
 */
import { useState, useEffect, useCallback } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { adminService, subjectService } from '@/lib/services';
import { typeLabel, TYPE_OPTIONS } from '@/lib/questionTypes';
import { useToast } from '@/hooks/useToast';
import type { Question, Subject, DeleteImpact } from '@/lib/types';
import type { PaginatedData } from '@/lib/services';

const PAGE_SIZE = 20;

const DIFFICULTY_OPTIONS = [
  { value: 0, label: '全部' },
  { value: 1, label: '★' },
  { value: 2, label: '★★' },
  { value: 3, label: '★★★' },
  { value: 4, label: '★★★★' },
  { value: 5, label: '★★★★★' },
];

export default function AdminQuestionsPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [data, setData] = useState<PaginatedData<Question> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subjects, setSubjects] = useState<Subject[]>([]);

  // 筛选条件以 URL query 为准，便于从概览页带参跳转 + 刷新保持
  const type = searchParams.get('type') || '';
  const difficulty = Number(searchParams.get('difficulty') || 0);
  const subjectId = Number(searchParams.get('subjectId') || 0);
  const page = Math.max(1, Number(searchParams.get('page') || 1));
  const keyword = searchParams.get('keyword') || '';
  const [keywordDraft, setKeywordDraft] = useState(keyword);

  // 删除确认弹层状态
  const [pendingDelete, setPendingDelete] = useState<{ q: Question; impact: DeleteImpact | null } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const patchParams = useCallback((patch: Record<string, string | number | undefined>) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(patch).forEach(([k, v]) => {
      if (v === undefined || v === '' || v === 0) next.delete(k);
      else next.set(k, String(v));
    });
    // 任何筛选变化都要回到第 1 页，否则会停在越界页导致空列表
    if (!('page' in patch)) next.delete('page');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminService.listQuestions({
        page,
        size: PAGE_SIZE,
        type: type || undefined,
        difficulty: difficulty > 0 ? difficulty : undefined,
        subjectId: subjectId > 0 ? subjectId : undefined,
        keyword: keyword || undefined,
      });
      setData(res);
    } catch (err: any) {
      setError(err.message || '加载失败');
    }
    setLoading(false);
  }, [page, type, difficulty, subjectId, keyword]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    subjectService.list().then(setSubjects).catch(() => { /* 筛选器可降级，不阻断主流程 */ });
  }, []);

  useEffect(() => { setKeywordDraft(keyword); }, [keyword]);

  /** 第一次点删除：探影响面 */
  const askDelete = async (q: Question) => {
    try {
      const res = await adminService.deleteQuestion(q.id, false);
      if (res.deleted) {
        // 无任何关联数据时后端可能直接删掉，这里兜底刷新
        toast(`题目 #${q.id} 已删除`, 'success');
        void load();
        return;
      }
      setPendingDelete({ q, impact: res.impact as DeleteImpact | null });
    } catch (err: any) {
      toast(err.message || '删除失败', 'error');
    }
  };

  /** 二次确认：真删 */
  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await adminService.deleteQuestion(pendingDelete.q.id, true);
      toast(`题目 #${pendingDelete.q.id} 已删除`, 'success');
      setPendingDelete(null);
      void load();
    } catch (err: any) {
      toast(err.message || '删除失败', 'error');
    }
    setDeleting(false);
  };

  const totalPages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <div className="p-4 space-y-3 pb-10">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">
          题库
          {data ? <span className="ml-2 text-xs font-normal text-ink/40">共 {data.total} 题</span> : null}
        </h2>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => navigate('/admin/questions/import')}>批量导入</Button>
          <Button size="sm" onClick={() => navigate('/admin/questions/new')}>新建题目</Button>
        </div>
      </div>

      {/* 筛选区 */}
      <Card className="rounded-xl">
        <CardContent className="p-3 space-y-2">
          <form
            className="flex gap-2"
            onSubmit={(e) => { e.preventDefault(); patchParams({ keyword: keywordDraft.trim() }); }}
          >
            <Input
              value={keywordDraft}
              onChange={(e) => setKeywordDraft(e.target.value)}
              placeholder="搜索题干关键词..."
              className="flex-1"
            />
            <Button type="submit" size="sm" variant="outline">搜索</Button>
            {keyword && (
              <Button type="button" size="sm" variant="ghost" onClick={() => patchParams({ keyword: '' })}>清除</Button>
            )}
          </form>

          <div className="flex gap-1.5 overflow-x-auto">
            <span className="text-xs text-ink/40 leading-7 shrink-0">题型</span>
            <Chip active={type === ''} onClick={() => patchParams({ type: '' })}>全部</Chip>
            {TYPE_OPTIONS.map(o => (
              <Chip key={o.value} active={type === o.value} onClick={() => patchParams({ type: o.value })}>
                {o.label}
              </Chip>
            ))}
          </div>

          <div className="flex gap-1.5 overflow-x-auto">
            <span className="text-xs text-ink/40 leading-7 shrink-0">难度</span>
            {DIFFICULTY_OPTIONS.map(o => (
              <Chip key={o.value} active={difficulty === o.value} onClick={() => patchParams({ difficulty: o.value })}>
                {o.label}
              </Chip>
            ))}
          </div>

          {subjects.length > 0 && (
            <div className="flex gap-1.5 overflow-x-auto">
              <span className="text-xs text-ink/40 leading-7 shrink-0">科目</span>
              <Chip active={subjectId === 0} onClick={() => patchParams({ subjectId: 0 })}>全部</Chip>
              {subjects.map(s => (
                <Chip key={s.id} active={subjectId === s.id} onClick={() => patchParams({ subjectId: s.id })}>
                  {s.name}
                </Chip>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 列表 */}
      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3, 4, 5].map(i => <div key={i} className="h-20 bg-line rounded-xl animate-pulse" />)}
        </div>
      ) : error ? (
        <div className="text-center py-16">
          <p className="text-red-500 mb-4">{error}</p>
          <Button variant="outline" onClick={load}>重试</Button>
        </div>
      ) : !data || data.list.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-ink/40">没有符合条件的题目</p>
          <Button className="mt-4" size="sm" onClick={() => navigate('/admin/questions/new')}>新建一题</Button>
        </div>
      ) : (
        <div className="space-y-2">
          {data.list.map(q => (
            <Card key={q.id} className="rounded-xl">
              <CardContent className="p-3">
                <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                  <span className="text-[11px] text-ink/30 tabular-nums">#{q.id}</span>
                  <span className="text-xs px-2 py-0.5 rounded bg-primary-50 text-primary-600 font-medium">
                    {typeLabel(q.questionType)}
                  </span>
                  <span className="text-xs text-amber-500">{'★'.repeat(Math.max(0, Number(q.difficulty) || 0))}</span>
                  {Number(q.score) > 0 && <span className="text-[11px] text-ink/40">{q.score} 分</span>}
                  {q.questionType === 'essay' && !q.scoringRubric && (
                    <span className="text-[11px] px-1.5 py-0.5 rounded bg-red-50 text-red-600">缺评分标准</span>
                  )}
                </div>
                <p className="text-sm text-ink/80 line-clamp-2">{q.stem}</p>
                <div className="flex gap-2 mt-2.5">
                  <Button size="sm" variant="outline" onClick={() => navigate(`/admin/questions/${q.id}`)}>编辑</Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-500 hover:text-red-600 hover:bg-red-50"
                    onClick={() => askDelete(q)}
                  >
                    删除
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}

          {/* 分页 */}
          <div className="flex items-center justify-center gap-3 pt-3">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => patchParams({ page: page - 1 })}
            >
              上一页
            </Button>
            <span className="text-xs text-ink/50 tabular-nums">{page} / {totalPages}</span>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= totalPages}
              onClick={() => patchParams({ page: page + 1 })}
            >
              下一页
            </Button>
          </div>
        </div>
      )}

      {/* 删除影响面确认层 */}
      {pendingDelete && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-sm p-5">
            <h3 className="text-base font-bold text-ink">确认删除题目 #{pendingDelete.q.id}？</h3>
            <p className="text-sm text-ink/60 mt-2 line-clamp-3">{pendingDelete.q.stem}</p>

            {pendingDelete.impact ? (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50/60 p-3 space-y-1">
                <p className="text-xs font-medium text-amber-800">以下关联数据会一并删除：</p>
                <ImpactRow label="选项" value={pendingDelete.impact.options} />
                <ImpactRow label="作答记录" value={pendingDelete.impact.userRecords} />
                <ImpactRow label="错题本条目" value={pendingDelete.impact.mistakeBook} />
                <ImpactRow label="收藏" value={pendingDelete.impact.favorites} />
              </div>
            ) : (
              <p className="mt-4 text-xs text-ink/50">未获取到影响面统计，删除后不可恢复。</p>
            )}

            <div className="flex gap-2 mt-5">
              <Button variant="outline" className="flex-1" onClick={() => setPendingDelete(null)} disabled={deleting}>
                取消
              </Button>
              <Button
                className="flex-1 bg-red-500 hover:bg-red-600 text-white"
                onClick={confirmDelete}
                disabled={deleting}
              >
                {deleting ? '删除中...' : '确认删除'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ImpactRow({ label, value }: { label: string; value: number | undefined }) {
  const n = Number(value) || 0;
  return (
    <div className="flex items-center justify-between text-xs">
      <span className="text-amber-900/70">{label}</span>
      <span className={`tabular-nums font-medium ${n > 0 ? 'text-amber-800' : 'text-amber-900/30'}`}>{n}</span>
    </div>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-2.5 py-1 rounded-full text-xs whitespace-nowrap shrink-0 transition-colors ${
        active ? 'bg-primary-500 text-white' : 'bg-mist text-ink/60 hover:bg-primary-50'
      }`}
    >
      {children}
    </button>
  );
}
