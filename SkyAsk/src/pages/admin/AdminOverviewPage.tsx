/**
 * 管理端概览 —— 题库总量、题型/难度分布、数据体检。
 *
 * 数据源：GET /api/admin/overview（server/db/adminQueries.js#adminGetOverview）
 * 注意 byType 的字段在后端是 question_type，经 api.ts 拦截器 camel 化后为 questionType。
 */
import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { adminService } from '@/lib/services';
import { typeLabel, ALL_TYPES } from '@/lib/questionTypes';
import type { AdminOverview } from '@/lib/types';

/** 体检项定义：key 对应后端 health 字段，越界即"有问题" */
const HEALTH_ITEMS: Array<{ key: string; label: string; hint: string; filter?: string }> = [
  { key: 'missingOptions', label: '选择题缺选项', hint: '单选/多选/判断题没有任何选项记录，前端会渲染成空白' },
  { key: 'essayWithoutRubric', label: '大题缺评分标准', hint: '没有 scoring_rubric，判分只能落到人工复核' },
  { key: 'orphanQuestions', label: '未挂知识点', hint: '不属于任何知识点，按科目筛选时查不到' },
  { key: 'emptyAnswer', label: '答案为空', hint: '正确答案为空串，任何作答都判错' },
];

const TOTAL_ITEMS: Array<{ key: string; label: string }> = [
  { key: 'questions', label: '题目' },
  { key: 'options', label: '选项' },
  { key: 'subjects', label: '科目' },
  { key: 'chapters', label: '章节' },
  { key: 'knowledgePoints', label: '知识点' },
  { key: 'users', label: '用户' },
  { key: 'records', label: '作答记录' },
];

export default function AdminOverviewPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await adminService.overview());
    } catch (err: any) {
      setError(err.message || '加载失败');
    }
    setLoading(false);
  }, []);

  useEffect(() => { void load(); }, [load]);

  if (loading) {
    return (
      <div className="p-4 space-y-3">
        {[1, 2, 3].map(i => <div key={i} className="h-24 bg-line rounded-xl animate-pulse" />)}
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-20">
        <p className="text-red-500 mb-4">{error}</p>
        <Button variant="outline" onClick={load}>重试</Button>
      </div>
    );
  }

  if (!data) return null;

  const totalQuestions = data.totals?.questions ?? 0;
  // 后端只返回存在的题型分组，缺失题型补 0，避免"看不到就以为没这个题型"
  const typeMap = new Map<string, number>();
  (data.byType || []).forEach(r => typeMap.set(String(r.questionType), Number(r.count) || 0));
  const difficultyRows = data.byDifficulty || [];
  const maxDiffCount = Math.max(1, ...difficultyRows.map(r => Number(r.count) || 0));
  const healthTotal = HEALTH_ITEMS.reduce((s, it) => s + (Number(data.health?.[it.key]) || 0), 0);

  return (
    <div className="p-4 space-y-4 pb-10">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">题库概览</h2>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={load}>刷新</Button>
          <Button size="sm" onClick={() => navigate('/admin/questions/new')}>新建题目</Button>
        </div>
      </div>

      {/* 总量 */}
      <Card className="rounded-xl">
        <CardContent className="p-4">
          <div className="grid grid-cols-4 gap-y-4 gap-x-2">
            {TOTAL_ITEMS.map(item => (
              <div key={item.key} className="text-center">
                <p className="text-xl font-bold text-ink">{data.totals?.[item.key] ?? 0}</p>
                <p className="text-[11px] text-ink/40 mt-0.5">{item.label}</p>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 题型分布 */}
      <Card className="rounded-xl">
        <CardContent className="p-4">
          <h3 className="text-sm font-medium mb-3">题型分布</h3>
          {totalQuestions === 0 ? (
            <p className="text-sm text-ink/40">题库为空，先去「题库」页新建或批量导入。</p>
          ) : (
            <div className="space-y-2">
              {ALL_TYPES.map(t => {
                const c = typeMap.get(t) || 0;
                const pct = totalQuestions > 0 ? (c / totalQuestions) * 100 : 0;
                return (
                  <button
                    key={t}
                    className="w-full flex items-center gap-3 group"
                    onClick={() => navigate(`/admin/questions?type=${t}`)}
                  >
                    <span className="w-10 text-xs text-ink/60 text-left shrink-0">{typeLabel(t)}</span>
                    <div className="flex-1 h-2 bg-mist rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary-500 rounded-full transition-all group-hover:bg-primary-600"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-16 text-xs text-ink/50 text-right shrink-0 tabular-nums">
                      {c}（{pct.toFixed(0)}%）
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 难度分布 */}
      <Card className="rounded-xl">
        <CardContent className="p-4">
          <h3 className="text-sm font-medium mb-3">难度分布</h3>
          {difficultyRows.length === 0 ? (
            <p className="text-sm text-ink/40">暂无数据</p>
          ) : (
            <div className="flex items-end gap-2 h-28">
              {[1, 2, 3, 4, 5].map(d => {
                const row = difficultyRows.find(r => Number(r.difficulty) === d);
                const c = Number(row?.count) || 0;
                return (
                  <div key={d} className="flex-1 flex flex-col items-center justify-end h-full">
                    <span className="text-[11px] text-ink/50 mb-1 tabular-nums">{c}</span>
                    <div
                      className="w-full bg-amber-400/80 rounded-t"
                      style={{ height: `${(c / maxDiffCount) * 100}%`, minHeight: c > 0 ? 4 : 0 }}
                    />
                    <span className="text-[11px] text-ink/40 mt-1">{'★'.repeat(d)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 数据体检 */}
      <Card className="rounded-xl">
        <CardContent className="p-4">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-medium">数据体检</h3>
            {healthTotal === 0 ? (
              <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-600">全部正常</span>
            ) : (
              <span className="text-xs px-2 py-0.5 rounded-full bg-red-50 text-red-600">{healthTotal} 项待处理</span>
            )}
          </div>
          <div className="space-y-2">
            {HEALTH_ITEMS.map(item => {
              const c = Number(data.health?.[item.key]) || 0;
              const bad = c > 0;
              return (
                <div
                  key={item.key}
                  className={`flex items-start gap-3 p-2.5 rounded-lg border ${
                    bad ? 'border-red-100 bg-red-50/50' : 'border-line bg-mist/40'
                  }`}
                >
                  <span className={`mt-0.5 w-2 h-2 rounded-full shrink-0 ${bad ? 'bg-red-500' : 'bg-emerald-400'}`} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-ink/80">{item.label}</p>
                    <p className="text-[11px] text-ink/40 leading-snug mt-0.5">{item.hint}</p>
                  </div>
                  <span className={`text-sm font-medium tabular-nums ${bad ? 'text-red-600' : 'text-ink/30'}`}>{c}</span>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
