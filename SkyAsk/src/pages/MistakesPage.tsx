import { useState, useEffect, useCallback, useMemo } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { mistakeService, subjectService } from '@/lib/services';
import { useToast } from '@/hooks/useToast';
import { typeLabel } from '@/lib/questionTypes';
import type { MistakeItem, Subject, Chapter } from '@/lib/types';
import CloudIP from '@/components/CloudIP';
import { cn } from '@/lib/utils';

const PAGE_SIZE = 100;
const MAX_PAGES = 10;

/** 把正确答案里的字母归一化（支持 "A,B" / "AB" / JSON 数组），用于客户端判定选项对错 */
function normalizeLetters(ca?: string): string[] {
  if (!ca) return [];
  const m = String(ca).toUpperCase().match(/[A-F]/g);
  return m ? [...new Set(m)].sort() : [];
}

/**
 * 错题本 —— 三级分类筛选（科目 → 章节 → 知识点）：
 * 每级带错题计数、空分类置灰、逐级收窄、筛选状态同步进 URL。
 * 筛选默认折叠（只留一行小筛选条，展开后才显三级标签，避免一次性铺开占位置）。
 * 卡片点击展开后进入「重做」流程：先不给答案，用户作答后再分支——答对应提示移除、答错再给答案。
 */
export default function MistakesPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const subjectId = searchParams.get('subject') ? Number(searchParams.get('subject')) : null;
  const chapterId = searchParams.get('chapter') ? Number(searchParams.get('chapter')) : null;
  const kpId = searchParams.get('kp') ? Number(searchParams.get('kp')) : null;

  const [items, setItems] = useState<MistakeItem[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  /** 筛选器默认折叠；展开后显示三级标签 */
  const [filterExpanded, setFilterExpanded] = useState(false);

  /** 拉取全部错题（分页循环，供前端聚合计数与筛选） */
  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let all: MistakeItem[] = [];
      let page = 1;
      let hasMore = true;
      while (hasMore && page <= MAX_PAGES) {
        const r = await mistakeService.list({ page, size: PAGE_SIZE });
        all = all.concat(r.list);
        hasMore = r.hasMore && r.list.length > 0;
        page += 1;
        if (r.list.length < PAGE_SIZE) hasMore = false;
      }
      setItems(all);
    } catch (err: any) {
      setError(err.message || '加载失败');
    }
    setLoading(false);
    setLoadingMore(false);
  }, []);

  useEffect(() => {
    loadAll();
    subjectService.list().then(setSubjects).catch(() => {});
  }, [loadAll]);

  // ── 分类索引（基于科目树构建） ─────────────────────────────
  const taxonomy = useMemo(() => {
    const kpName = new Map<number, string>();
    const kpOfChapter = new Map<number, number[]>();
    const chapterSubject = new Map<number, number>();
    const chapterOrder: number[] = [];
    const subjectOrder: number[] = [];
    const subjectName = new Map<number, string>();
    const chapterName = new Map<number, string>();

    const walk = (ch: Chapter, sid: number): number[] => {
      chapterSubject.set(ch.id, sid);
      chapterName.set(ch.id, ch.name);
      if (!chapterOrder.includes(ch.id)) chapterOrder.push(ch.id);
      let kps = (ch.knowledgePoints || []).map((k) => k.id);
      for (const k of ch.knowledgePoints || []) kpName.set(k.id, k.name);
      for (const child of ch.children || []) {
        kps = kps.concat(walk(child, sid));
      }
      kpOfChapter.set(ch.id, kps);
      return kps;
    };

    for (const s of subjects) {
      subjectName.set(s.id, s.name);
      subjectOrder.push(s.id);
      for (const ch of s.chapters || []) walk(ch, s.id);
    }

    // 每条错题归属到知识点
    const kpCount = new Map<number, number>();
    for (const it of items) {
      const kid = it.knowledgePointId ?? it.question?.knowledgePointId;
      if (kid == null) continue;
      kpCount.set(kid, (kpCount.get(kid) || 0) + 1);
    }
    const chapterCount = new Map<number, number>();
    for (const [cid, kps] of kpOfChapter) {
      chapterCount.set(cid, kps.reduce((s, k) => s + (kpCount.get(k) || 0), 0));
    }
    const subjectCount = new Map<number, number>();
    for (const [cid, sid] of chapterSubject) {
      subjectCount.set(sid, (subjectCount.get(sid) || 0) + (chapterCount.get(cid) || 0));
    }

    return {
      kpName,
      kpOfChapter,
      chapterSubject,
      chapterOrder,
      subjectOrder,
      subjectName,
      chapterName,
      kpCount,
      chapterCount,
      subjectCount,
    };
  }, [subjects, items]);

  // ── 筛选 ─────────────────────────────────────────────────
  const matches = useCallback(
    (it: MistakeItem) => {
      const kid = it.knowledgePointId ?? it.question?.knowledgePointId;
      if (kpId != null) return kid != null && kid === kpId;
      if (chapterId != null) return kid != null && (taxonomy.kpOfChapter.get(chapterId) || []).includes(kid);
      if (subjectId != null) {
        if (kid == null) return false;
        for (const [cid, kps] of taxonomy.kpOfChapter) {
          if (kps.includes(kid)) return taxonomy.chapterSubject.get(cid) === subjectId;
        }
        return false;
      }
      return true;
    },
    [subjectId, chapterId, kpId, taxonomy]
  );

  const filtered = useMemo(() => items.filter(matches), [items, matches]);

  const updateFilter = (key: 'subject' | 'chapter' | 'kp', value: number | null) => {
    const next = new URLSearchParams(searchParams);
    if (key === 'subject') {
      next.delete('subject');
      next.delete('chapter');
      next.delete('kp');
      if (value != null) next.set('subject', String(value));
    } else if (key === 'chapter') {
      next.delete('chapter');
      next.delete('kp');
      if (value != null) next.set('chapter', String(value));
    } else {
      next.delete('kp');
      if (value != null) next.set('kp', String(value));
    }
    setSearchParams(next);
  };

  const handleMarkMastered = async (questionId: number) => {
    try {
      await mistakeService.markMastered(questionId);
      setItems((prev) => prev.filter((it) => (it.question?.id ?? it.id) !== questionId));
      setExpandedId(null);
      toast('已标记为掌握', 'success');
    } catch {
      toast('操作失败，请稍后重试', 'error');
    }
  };

  // 展示用的章节 / 知识点列表（带计数，空分类置灰）
  const visibleChapters = useMemo(() => {
    let chapters: number[] = [];
    if (subjectId != null) {
      chapters = taxonomy.chapterOrder.filter((cid) => taxonomy.chapterSubject.get(cid) === subjectId);
    } else {
      chapters = taxonomy.chapterOrder;
    }
    return chapters
      .filter((cid) => (taxonomy.kpOfChapter.get(cid) || []).length > 0)
      .map((cid) => ({
        id: cid,
        name: taxonomy.chapterName.get(cid) || `章节 ${cid}`,
        count: taxonomy.chapterCount.get(cid) || 0,
      }));
  }, [taxonomy, subjectId]);

  const visibleKps = useMemo(() => {
    let kps = new Set<number>();
    const collect = (cids: number[]) => {
      for (const cid of cids) for (const k of taxonomy.kpOfChapter.get(cid) || []) kps.add(k);
    };
    if (chapterId != null) collect([chapterId]);
    else if (subjectId != null) {
      collect(taxonomy.chapterOrder.filter((cid) => taxonomy.chapterSubject.get(cid) === subjectId));
    } else collect(taxonomy.chapterOrder);
    return [...kps].map((kid) => ({
      id: kid,
      name: taxonomy.kpName.get(kid) || `知识点 ${kid}`,
      count: taxonomy.kpCount.get(kid) || 0,
    }));
  }, [taxonomy, subjectId, chapterId]);

  /** 折叠态下的一行筛选摘要 */
  const activeFilterLabel = (): string => {
    if (kpId != null) {
      const k = visibleKps.find((o) => o.id === kpId);
      return k ? `知识点：${k.name}` : `知识点 ${kpId}`;
    }
    if (chapterId != null) {
      const c = visibleChapters.find((o) => o.id === chapterId);
      return c ? `章节：${c.name}` : `章节 ${chapterId}`;
    }
    if (subjectId != null) {
      return `科目：${taxonomy.subjectName.get(subjectId) ?? subjectId}`;
    }
    return '全部科目';
  };

  const total = items.length;

  return (
    <div className="min-h-screen bg-mist flex flex-col">
      <header className="px-5 pt-5 pb-3 flex items-center gap-3 bg-gradient-to-b from-primary-100 to-mist">
        <button
          onClick={() => navigate(-1)}
          className="p-2 -ml-1 rounded-full bg-white/80 text-ink/60 hover:bg-white active:scale-95 transition-transform shrink-0"
          aria-label="返回"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.4}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <div className="flex-1 min-w-0">
          <p className="text-[13px] text-ink/50 leading-tight">错题本</p>
          <h1 className="text-[20px] font-bold text-ink leading-tight">逐个击破 ⛈️→☀️</h1>
        </div>
        <span className="text-[13px] text-ink/50 font-semibold shrink-0">共 {total} 题</span>
        <CloudIP expression="comfort" size={44} className="shrink-0" />
      </header>

      {loading && items.length === 0 ? (
        <div className="p-4 space-y-2">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-20 bg-white/70 rounded-2xl animate-pulse" />
          ))}
        </div>
      ) : error ? (
        <div className="text-center py-20">
          <p className="text-red-500 mb-4">{error}</p>
          <button
            onClick={loadAll}
            className="h-9 px-5 rounded-xl border border-line bg-white text-sm text-ink"
          >
            重试
          </button>
        </div>
      ) : (
        <>
          {/* 三级分类筛选：默认折叠，只留一行小筛选条；展开后再选科目/章节/知识点 */}
          {!filterExpanded ? (
            <div className="bg-white border-b border-line px-4 py-2.5 flex items-center justify-between">
              <button
                onClick={() => setFilterExpanded(true)}
                className="flex items-center gap-1.5 text-[13px] text-ink/70 active:scale-95 transition-transform"
              >
                <svg className="w-4 h-4 text-ink/40" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4h18M6 12h12M10 20h4" />
                </svg>
                <span className="text-ink/40">筛选</span>
                <span className="font-medium">{activeFilterLabel()}</span>
              </button>
              {searchParams.toString() ? (
                <button
                  onClick={() => { setSearchParams(new URLSearchParams()); setFilterExpanded(false); }}
                  className="text-[12px] text-ink/40"
                >
                  清除
                </button>
              ) : null}
            </div>
          ) : (
            <div className="bg-white border-b border-line px-4 py-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-ink/40 font-medium">筛选</span>
                <button onClick={() => setFilterExpanded(false)} className="text-[12px] text-ink/40 active:scale-95">
                  收起 ▴
                </button>
              </div>
              <FilterRow
                label="科目"
                options={taxonomy.subjectOrder.map((sid) => ({
                  id: sid,
                  name: taxonomy.subjectName.get(sid) || `科目 ${sid}`,
                  count: taxonomy.subjectCount.get(sid) || 0,
                }))}
                selected={subjectId}
                onSelect={(v) => updateFilter('subject', v)}
              />
              {visibleChapters.length > 0 && (
                <FilterRow
                  label="章节"
                  options={visibleChapters}
                  selected={chapterId}
                  onSelect={(v) => updateFilter('chapter', v)}
                />
              )}
              {visibleKps.length > 0 && (
                <FilterRow
                  label="知识点"
                  options={visibleKps}
                  selected={kpId}
                  onSelect={(v) => updateFilter('kp', v)}
                />
              )}
            </div>
          )}

          {/* 列表 */}
          <div className="flex-1 overflow-y-auto p-4 space-y-2.5 pb-24">
            {filtered.length === 0 ? (
              <div className="text-center py-20">
                <div className="mx-auto mb-4 w-16 h-16">
                  <CloudIP expression="comfort" size={64} />
                </div>
                <p className="text-ink/40">该分类下暂无错题，继续保持！</p>
              </div>
            ) : (
              filtered.map((item) => {
                const q = item.question || item;
                const qid = q.id;
                const expanded = expandedId === qid;
                return (
                  <div
                    key={item.mistakeId ?? qid}
                    className="bg-white rounded-2xl border border-line shadow-sm overflow-hidden"
                  >
                    <button
                      onClick={() => setExpandedId(expanded ? null : qid)}
                      className="w-full p-3.5 text-left"
                    >
                      <div className="flex items-center gap-2 mb-2">
                        <span className="text-[11px] px-2 py-0.5 rounded bg-red-50 text-red-600 font-medium">
                          {typeLabel(q.questionType)}
                        </span>
                        <span className="text-[11px] px-2 py-0.5 rounded bg-orange-50 text-orange-600">
                          错 {item.wrongCount} 次
                        </span>
                        {q.knowledgePointName && (
                          <span className="text-[11px] text-ink/40 truncate">{q.knowledgePointName}</span>
                        )}
                        <div className="flex-1" />
                        <svg
                          className={cn('w-4 h-4 text-ink/30 transition-transform', expanded && 'rotate-180')}
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                        </svg>
                      </div>
                      <p className={cn('text-sm text-ink/80', !expanded && 'line-clamp-2')}>{q.stem}</p>
                    </button>

                    {expanded && (
                      <MistakeReviewCard item={item} onMastered={() => handleMarkMastered(qid)} />
                    )}
                  </div>
                );
              })
            )}
            {loadingMore && (
              <div className="text-center py-4">
                <div className="w-6 h-6 border-2 border-primary-400 border-t-transparent rounded-full animate-spin mx-auto" />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * 错题重做卡片：点开后不给答案，先让用户作答；
 * 答对应提示「是否从错题本移除」，答错再揭示正确答案并提示「又错了」。
 */
function MistakeReviewCard({
  item,
  onMastered,
}: {
  item: MistakeItem;
  onMastered: () => void;
}) {
  const q = item.question || item;
  const type = String(q.questionType);
  const isChoice = type === 'single' || type === 'multiple' || type === 'judge';
  const isMultiple = type === 'multiple';

  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [free, setFree] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [isCorrect, setIsCorrect] = useState<boolean | null>(null);

  const toggle = (letter: string) => {
    if (submitted) return;
    setPicks((prev) => {
      const cur = new Set(prev);
      if (isMultiple) {
        if (cur.has(letter)) cur.delete(letter);
        else cur.add(letter);
      } else {
        cur.clear();
        cur.add(letter);
      }
      return cur;
    });
  };

  const submit = () => {
    if (isChoice) {
      const user = [...picks].sort().join('');
      const correct = normalizeLetters(q.correctAnswer).join('');
      setIsCorrect(user === correct);
    } else {
      // 填空/大题无法可靠自动判分：提交后展示答案，由用户自评对错
      setIsCorrect(null);
    }
    setSubmitted(true);
  };

  // 提交后：选项高亮（仅选择题）
  const correctLetters = normalizeLetters(q.correctAnswer);

  return (
    <div className="px-3.5 pb-3.5 border-t border-line pt-3 space-y-3">
      {isChoice ? (
        <div className="space-y-1.5">
          {q.options.map((opt, i) => {
            const letter = String(opt.label || ['A', 'B', 'C', 'D', 'E', 'F'][i] || i + 1).toUpperCase();
            const sel = picks.has(letter);
            const isRight = submitted && correctLetters.includes(letter);
            const userWrong = submitted && sel && !correctLetters.includes(letter);
            return (
              <button
                key={opt.id ?? i}
                disabled={submitted}
                onClick={() => toggle(letter)}
                className={cn(
                  'w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-sm text-left transition-colors',
                  !submitted && sel && 'bg-primary-50 border-2 border-primary-300',
                  !submitted && !sel && 'bg-mist border-2 border-line',
                  submitted && isRight && 'bg-green-50 border-2 border-green-300',
                  userWrong && 'bg-red-50 border-2 border-red-300',
                  submitted && !isRight && !userWrong && 'bg-white border-2 border-line opacity-70'
                )}
              >
                <span className="w-5 h-5 shrink-0 rounded-full bg-white border border-line flex items-center justify-center text-[11px] font-bold">
                  {letter}
                </span>
                <span className="flex-1">{opt.content}</span>
                {submitted && isRight && <span className="text-[11px] font-bold text-green-600 shrink-0">正确 ✓</span>}
                {userWrong && <span className="text-[11px] font-bold text-red-500 shrink-0">你的选择</span>}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl bg-white border border-line p-3">
          <p className="text-[12px] text-ink/40 mb-2">你的答案：</p>
          {type === 'essay' ? (
            <textarea
              value={free}
              onChange={(e) => setFree(e.target.value)}
              disabled={submitted}
              rows={4}
              placeholder="在此输入答案…"
              className="w-full rounded-lg bg-mist border border-line p-3 text-sm outline-none resize-none"
            />
          ) : (
            <input
              value={free}
              onChange={(e) => setFree(e.target.value)}
              disabled={submitted}
              placeholder="输入答案…"
              className="w-full rounded-lg bg-mist border border-line px-3 py-2 text-sm outline-none"
            />
          )}
        </div>
      )}

      {!submitted ? (
        <button
          onClick={submit}
          disabled={isChoice ? picks.size === 0 : !free.trim()}
          className="w-full h-9 rounded-xl bg-primary-400 text-white text-sm font-medium disabled:opacity-50 active:scale-[0.99] transition-transform"
        >
          提交作答
        </button>
      ) : isCorrect === true ? (
        <div className="space-y-2">
          <p className="text-[13px] font-semibold text-green-600">答对了！🎉</p>
          <button
            onClick={onMastered}
            className="w-full h-9 rounded-xl bg-green-500 text-white text-sm font-medium active:scale-[0.99]"
          >
            从错题本移除
          </button>
        </div>
      ) : isCorrect === false ? (
        <div className="space-y-2">
          <p className="text-[13px] font-semibold text-red-500">又错了，再看一下正确答案：</p>
          {q.correctAnswer && (
            <p className="text-[13px] text-ink/80">正确答案：<b className="text-green-600">{q.correctAnswer}</b></p>
          )}
          {q.explanation && <p className="text-[13px] text-ink/60 leading-relaxed">{q.explanation}</p>}
        </div>
      ) : (
        // 填空/大题：展示答案 + 自评
        <div className="space-y-2">
          <p className="text-[13px] text-ink/80">正确答案：<b className="text-green-600">{q.correctAnswer}</b></p>
          {q.explanation && <p className="text-[13px] text-ink/60 leading-relaxed">{q.explanation}</p>}
          <p className="text-[12px] text-ink/40">你觉得自己答对了吗？</p>
          <div className="flex gap-2">
            <button
              onClick={() => setIsCorrect(true)}
              className="flex-1 h-9 rounded-xl bg-green-500 text-white text-sm font-medium active:scale-[0.99]"
            >
              答对了
            </button>
            <button
              onClick={() => setIsCorrect(false)}
              className="flex-1 h-9 rounded-xl bg-red-400 text-white text-sm font-medium active:scale-[0.99]"
            >
              答错了
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function FilterRow({
  label,
  options,
  selected,
  onSelect,
}: {
  label: string;
  options: Array<{ id: number; name: string; count: number }>;
  selected: number | null;
  onSelect: (value: number | null) => void;
}) {
  return (
    <div className="flex items-start gap-2">
      <span className="text-[12px] text-ink/40 font-medium shrink-0 mt-2.5 w-11">{label}</span>
      <div className="flex flex-wrap gap-2 flex-1">
        <button
          onClick={() => onSelect(null)}
          className={cn(
            'px-3 py-1.5 rounded-full text-[12px] font-semibold transition-colors',
            selected == null ? 'bg-primary-400 text-white' : 'bg-mist text-ink/60 border border-line'
          )}
        >
          全部
        </button>
        {options.map((o) => {
          const disabled = o.count === 0 && o.id !== selected;
          return (
            <button
              key={o.id}
              disabled={disabled}
              onClick={() => onSelect(o.id)}
              className={cn(
                'px-3 py-1.5 rounded-full text-[12px] font-semibold transition-colors',
                selected === o.id
                  ? 'bg-primary-400 text-white'
                  : disabled
                    ? 'bg-mist text-ink/25 cursor-not-allowed'
                    : 'bg-mist text-ink/70 border border-line'
              )}
            >
              {o.name} <span className={cn('opacity-70', selected === o.id ? 'text-white' : '')}>{o.count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
