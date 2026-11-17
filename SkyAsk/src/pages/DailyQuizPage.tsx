import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { learningService } from '@/lib/services';
import type { DailySet, LearningProfile } from '@/lib/types';
import { typeMeta, isFreeText } from '@/lib/questionTypes';
import CloudIP from '@/components/CloudIP';
import { cn } from '@/lib/utils';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

/** 难度星（1-5，实心=难度） */
function DifficultyStars({ level }: { level: number }) {
  const n = Math.max(1, Math.min(5, Math.round(Number(level) || 1)));
  return (
    <span className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((i) => (
        <svg key={i} viewBox="0 0 24 24" className="w-4 h-4">
          <path
            d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 17l-5.2 2.6 1-5.8L3.5 9.7l5.9-.9z"
            fill={i <= n ? '#FFD966' : 'none'}
            stroke={i <= n ? '#FFD966' : '#C7D4DF'}
            strokeWidth="1.5"
          />
        </svg>
      ))}
    </span>
  );
}

/**
 * 刷题页 —— 参照 HTML 原型（feiwen-ask/index.html）：
 * 一页一题，「第 X / Y 题」+ 题目类型 + 难度星；
 * 单选/多选点选项、填空/大题填文本，提交后即时反馈与解析。
 * 全部内嵌在底部导航内，不跳转、导航常驻；右上角齿轮为每日题量设置入口。
 */
/**
 * 每日题运行时状态（模块级单例，跨路由切换持久化）。
 *
 * 设计要点：
 *  - 后端 daily_quiz_items.answered_at 才是「答了哪些题」的唯一权威源，前端绝不自创完成状态。
 *  - 本 store 只缓存「用户当前停留在哪一道题 / 是否处于完成页」，用于「点问云朵」「切底部 Tab」
 *    后原样恢复页面，避免重新挂载时 index 被重置而误判为「今天的题都做完了」。
 *  - 完成页是否真正渲染，由下方渲染守卫 `set.answered >= set.total` 严格把关：
 *    即便 index 因任何原因被置为 -1，只要服务端确认仍有未答题，绝不显示完成。
 *  - setKey 取题集日期，跨天自动失效，不会把昨天的进度套到今天。
 */
interface DailyRuntime {
  setKey: string;
  index: number;
  answered: number;
  total: number;
  /** 是否处于「再练一遍」本地模式（跨路由恢复用：切走再回来不回显后端已作答结果） */
  restarted?: boolean;
}
let dailyRuntime: DailyRuntime | null = null;

export default function DailyQuizPage() {
  const navigate = useNavigate();
  const [set, setSet] = useState<DailySet | null>(null);
  const [profile, setProfile] = useState<LearningProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [picks, setPicks] = useState<Set<string>>(new Set());
  const [freeText, setFreeText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // 解析折叠：答完先只给判分结论，点「展开解析」才显示全文（降低答后信息轰炸）
  const [showExplanation, setShowExplanation] = useState(false);
  // 题量设置面板
  const [showSettings, setShowSettings] = useState(false);
  const [settingsCount, setSettingsCount] = useState<number | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);

  // 统一的 index 提交：同时更新 React 状态与跨路由持久化 store，
  // 保证「问云朵 / 切 Tab」返回后仍能停在原位置。
  const commitIndex = (i: number) => {
    setIndex(i);
    if (dailyRuntime) dailyRuntime.index = i;
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [d, p] = await Promise.all([
        learningService.daily(),
        learningService.profile().catch(() => null),
      ]);

      const setKey = (d as any).date || 'daily';
      // 🔴 再练一遍（重新刷题）跨路由恢复：切走（问云朵/切 Tab）再回来时，
      //    后端按日锁定的已作答结果不应回显，否则「重新刷题」会显示上一次做题的结果。
      const wasRestarted = !!(dailyRuntime?.restarted && dailyRuntime.setKey === setKey);
      if (wasRestarted) {
        d.questions = (d.questions || []).map((q) => ({
          ...q,
          answered: false,
          studentAnswer: '',
          isCorrect: null,
          correctAnswer: null,
          explanation: null,
        }));
        d.answered = 0;
        d.correct = 0;
        d.finished = false;
      }

      setSet(d);
      setProfile(p);

      const allAnswered = d.total > 0 && d.answered >= d.total;
      // 同一次会话、同一份题集、且作答计数未变 → 原样恢复停留位置（含完成页），
      // 「问云朵 / 切 Tab」返回后停留在用户此前所在的题目或完成页，不重头开始。
      if (wasRestarted) {
        // 再练一遍恢复：从第一题开始，并保持 restarted 标记（下次切走再回来仍生效）
        dailyRuntime = { setKey, index: 0, answered: 0, total: d.total, restarted: true };
        commitIndex(0);
      } else if (
        dailyRuntime &&
        dailyRuntime.setKey === setKey &&
        dailyRuntime.answered === d.answered &&
        dailyRuntime.total === d.total
      ) {
        if (dailyRuntime.index === -1 && !allAnswered) {
          // 守卫：完成页失效（极端情况下仍有未答题），回退到第一道未答题
          const fu = d.questions.findIndex((it) => !it.answered);
          commitIndex(fu === -1 ? -1 : fu);
        } else {
          commitIndex(dailyRuntime.index);
        }
      } else {
        // 首次加载 / 跨天 / 有新作答：断点续答，跳到第一道未作答的题；
        // 仅当服务端确认全部作答完，才进入完成页（index = -1）。
        const firstUnanswered = d.questions.findIndex((it) => !it.answered);
        const target = allAnswered ? -1 : firstUnanswered === -1 ? -1 : firstUnanswered;
        dailyRuntime = { setKey, index: target, answered: d.answered, total: d.total };
        commitIndex(target);
      }
    } catch (err: any) {
      setError(err.message || '加载失败');
    }
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2400);
    return () => clearTimeout(t);
  }, [toast]);

  // 切换题目时重置作答态；已答过的题回显历史选择
  useEffect(() => {
    const q = set?.questions?.[index];
    if (!q) return;
    setShowExplanation(false); // 切题时收起上一题的解析
    if (q.answered) {
      setPicks(new Set(String(q.studentAnswer || '').split('')));
      setFreeText(String(q.studentAnswer || ''));
    } else {
      setPicks(new Set());
      setFreeText('');
    }
  }, [index, set]);

  const q = set?.questions?.[index];
  const isMultiple = q ? q.questionType === 'multiple' || /多选|multiple/i.test(String(q.questionType)) : false;
  const free = q ? isFreeText(q.questionType) : false;

  const togglePick = (letter: string) => {
    if (!q || q.answered) return;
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

  const submit = async () => {
    if (!q || q.answered) return;
    let userAnswer = '';
    if (free) {
      userAnswer = freeText.trim();
      if (!userAnswer) {
        setToast('请先填写答案');
        return;
      }
    } else {
      if (picks.size === 0) {
        setToast('请先选择答案');
        return;
      }
      userAnswer = [...picks].sort().join('');
    }
    setSubmitting(true);
    try {
      const r = await learningService.answerDaily({ questionId: q.questionId, userAnswer });
      setSet((s) => {
        if (!s) return s;
        return {
          ...s,
          // 🔴 首次作答才推进官方进度（末题且完成则封顶 total）；
          //    重复/练习提交（firstTime=false）只推进本地练习计数，不污染官方进度。
          answered: r.firstTime
            ? r.setFinished
              ? s.total
              : s.answered + 1
            : s.answered + 1,
          correct: s.correct + (q.isCorrect ? 0 : r.isCorrect ? 1 : 0),
          questions: s.questions.map((it) =>
            it.questionId === q.questionId
              ? {
                  ...it,
                  answered: true,
                  studentAnswer: userAnswer,
                  isCorrect: r.isCorrect,
                  correctAnswer: r.correctAnswer ?? null,
                  explanation: r.explanation ?? null,
                }
              : it
          ),
        };
      });
      if (r.needsManualReview) {
        setToast('已提交，等待教师批阅');
      } else if (r.isCorrect) {
        setToast(r.gainedPoints > 0 ? `答对啦 🎉 积分 +${r.gainedPoints}` : '答对啦 🎉');
      } else {
        setToast(`答错了，正确答案 ${r.correctAnswer}`);
      }
    } catch (err: any) {
      setToast(err.message || '提交失败');
    }
    setSubmitting(false);
  };

  const goNext = () => {
    if (!set) return;
    if (index < set.questions.length - 1) commitIndex(index + 1);
    else commitIndex(-1); // -1 = 完成页（是否渲染由下方守卫把关）
  };

  // 再练一遍：本地重置整组作答态（finished 由后端按日锁定，不能靠重新拉取解除，
  // 否则会拉回同一份已完成的题集 → 完成页纹丝不动，表现为「点了没反应」）。
  const handleRestart = () => {
    setSet((s) =>
      s
        ? {
            ...s,
            finished: false,
            answered: 0,
            correct: 0,
            questions: s.questions.map((it) => ({
              ...it,
              answered: false,
              studentAnswer: '',
              isCorrect: null,
              correctAnswer: null,
              explanation: null,
            })),
          }
        : s
    );
    // 🔴 标记再练一遍模式，供 load() 跨路由恢复（避免切走再回来回显后端已作答结果）
    if (dailyRuntime) dailyRuntime.restarted = true;
    commitIndex(0);
  };

  const openSettings = () => {
    setSettingsCount(profile?.dailyQuizCount ?? 20);
    setShowSettings(true);
  };

  const saveSettings = async () => {
    if (settingsCount == null) return;
    setSettingsSaving(true);
    try {
      const r = await learningService.setDailyQuizCount(settingsCount);
      setToast(r.message);
      setShowSettings(false);
      setProfile((p) => (p ? { ...p, dailyQuizCount: r.dailyQuizCount } : p));
      // 未开答时今日题集会按新题量重建，刷新题集
      await load();
      setIndex(0);
    } catch (err: any) {
      setToast(err.message || '保存失败');
    }
    setSettingsSaving(false);
  };

  const rate = set && set.total ? Math.round((set.answered / set.total) * 100) : 0;
  const total = set?.total ?? 0;
  const shownIndex = index >= 0 ? index + 1 : total;

  return (
    <div className="min-h-screen bg-mist flex flex-col">
      {/* 顶栏：返回 + 题型 + 第 X/Y 题 + 题量设置齿轮 + 云朵头像 */}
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
          <p className="text-[13px] text-ink/50 leading-tight">{q ? typeMeta(q.questionType).fullLabel : '今日题目'}</p>
          <h1 className="text-[20px] font-bold text-ink leading-tight tabular-nums">
            {set ? `第 ${Math.min(shownIndex, total)} / ${total} 题` : '第 ? / ? 题'}
          </h1>
        </div>
        <button
          onClick={openSettings}
          className="p-2 rounded-full bg-white/80 text-ink/60 hover:bg-white active:scale-95 transition-transform"
          title="每日题量设置"
          aria-label="每日题量设置"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.14.63.68 1.09 1.32 1.09H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
        </button>
        <CloudIP expression={q?.answered ? (q.isCorrect ? 'celebrate' : 'thinking') : 'thinking'} size={44} className="shrink-0" />
      </header>

      {/* 顶部进度条 */}
      {set && (
        <div className="px-5 pt-3">
          <div className="h-2 rounded-full bg-white overflow-hidden border border-line">
            <div
              className="h-full rounded-full bg-gradient-to-r from-primary-300 to-primary-500 transition-all"
              style={{ width: `${Math.max(2, rate)}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-5 pt-3 pb-28 max-w-2xl w-full mx-auto">
        {loading && (
          <div className="space-y-4">
            <div className="h-32 bg-white/70 rounded-[20px] animate-pulse" />
            <div className="h-14 bg-white/70 rounded-2xl animate-pulse" />
            <div className="h-14 bg-white/70 rounded-2xl animate-pulse" />
          </div>
        )}

        {error && (
          <div className="text-center py-16">
            <CloudIP expression="comfort" size={64} className="mx-auto mb-3" />
            <p className="text-red-500 mb-4 text-sm">{error}</p>
            <button onClick={load} className="h-9 px-5 rounded-xl border border-line bg-white text-sm">
              重试
            </button>
          </div>
        )}

        {set && q && index >= 0 && (
          <>
            {/* 题目头部：类型 pill + 难度 */}
            <div className="flex items-center justify-between mt-1 mb-4">
              <span className="text-[12px] font-bold text-primary-600 bg-primary-50 px-3 py-1 rounded-full">
                {q.chapterName || q.knowledgePointName || '每日练习'}
              </span>
              <span className="flex items-center gap-1 text-[13px] font-semibold text-ink/50">
                难度 <DifficultyStars level={q.difficulty} />
              </span>
            </div>

            {/* 题干 */}
            <p className="text-[18px] font-bold leading-relaxed text-ink mb-5">{q.stem}</p>

            {/* 选项或自由文本 */}
            {free ? (
              <div className="rounded-[20px] bg-white border border-line p-4 shadow-sm">
                <p className="text-[13px] text-ink/40 mb-2">
                  {q.questionType === 'essay' || /开放|essay/i.test(String(q.questionType))
                    ? '开放/大题，直接作答，提交后由教师批阅'
                    : '填空题，填写你的答案'}
                </p>
                <textarea
                  value={q.answered ? String(q.studentAnswer || '') : freeText}
                  onChange={(e) => setFreeText(e.target.value)}
                  disabled={q.answered}
                  rows={4}
                  placeholder="在这里输入答案…"
                  className="w-full rounded-xl bg-mist border border-line px-3.5 py-3 text-sm outline-none focus:border-primary-400 disabled:opacity-70 resize-none"
                />
              </div>
            ) : (
              <div className="space-y-3">
                {q.options.map((opt, i) => {
                  const letter = String(opt.label || LETTERS[i] || i + 1).toUpperCase();
                  const isPicked = picks.has(letter);
                  const isCorrectLetter =
                    q.answered && q.isCorrect !== null && q.correctAnswer
                      ? String(q.correctAnswer).toUpperCase().includes(letter)
                      : false;
                  return (
                    <button
                      key={opt.id ?? i}
                      onClick={() => togglePick(letter)}
                      disabled={q.answered}
                      className={cn(
                        'w-full flex items-center gap-3.5 rounded-[20px] border-2 px-4 py-3.5 text-left transition-colors',
                        !q.answered && isPicked && 'border-primary-400 bg-primary-50',
                        !q.answered && !isPicked && 'border-line bg-white hover:border-primary-300',
                        q.answered && q.isCorrect === false && isCorrectLetter && 'border-green-400 bg-green-50',
                        q.answered && isPicked && q.isCorrect === false && 'border-red-400 bg-red-50',
                        q.answered && !isPicked && !isCorrectLetter && 'border-line bg-white/60 opacity-70'
                      )}
                    >
                      <span
                        className={cn(
                          'w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-[15px] font-bold',
                          isPicked ? 'bg-primary-400 text-white' : 'bg-primary-50 text-primary-500'
                        )}
                      >
                        {letter}
                      </span>
                      <span className="flex-1 text-[15px] font-semibold text-ink">{opt.content}</span>
                      {q.answered && (
                        <span className="shrink-0">
                          {isCorrectLetter ? (
                            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none">
                              <circle cx="12" cy="12" r="10" fill="#34C759" />
                              <path d="M7 12.5l3.2 3.2L17 9" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                          ) : isPicked ? (
                            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none">
                              <circle cx="12" cy="12" r="10" fill="#FF6B6B" />
                              <path d="M8.5 8.5l7 7M15.5 8.5l-7 7" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
                            </svg>
                          ) : null}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* 反馈面板：答完先给判分结论，解析默认折叠（点「展开解析」看全文） */}
            {q.answered && (
              <div className="mt-4 space-y-3">
                {/* 判分结果一句话 + 展开/收起解析 */}
                <div
                  className={cn(
                    'flex items-center gap-2 rounded-2xl px-4 py-3',
                    q.isCorrect ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200'
                  )}
                >
                  <CloudIP expression={q.isCorrect ? 'encourage' : 'thinking'} size={36} className="shrink-0" />
                  <p className="flex-1 text-[14px] font-semibold leading-relaxed text-ink">
                    {q.isCorrect
                      ? `答对了 🎉${q.correctAnswer ? `（答案 ${q.correctAnswer}）` : ''}`
                      : `答错了，正确答案 ${q.correctAnswer}`}
                  </p>
                  <button
                    onClick={() => setShowExplanation((v) => !v)}
                    className="shrink-0 inline-flex items-center gap-1 text-[13px] font-semibold text-primary-600 rounded-full px-3 py-1.5 active:scale-95 transition-transform"
                  >
                    {showExplanation ? '收起' : '展开解析'}
                    <svg className={cn('w-3.5 h-3.5 transition-transform', showExplanation && 'rotate-180')} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.4}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
                    </svg>
                  </button>
                </div>

                {/* 解析模块（默认折叠） */}
                {showExplanation && (
                  <div className="rounded-2xl bg-white border border-line p-4 shadow-sm">
                    <div className="flex items-center gap-2 mb-2">
                      <span className="text-[12px] font-bold text-primary-600 bg-primary-50 px-2.5 py-1 rounded-full">解析</span>
                      {q.correctAnswer && (
                        <span className="text-[12px] text-ink/40">
                          本题答案：<b className="text-ink/70">{q.correctAnswer}</b>
                        </span>
                      )}
                    </div>
                    <p className="text-[13.5px] leading-relaxed text-ink/80 whitespace-pre-wrap">
                      {q.explanation || '（本题暂无解析）'}
                    </p>
                    <button
                      onClick={() => navigate(`/chat?from=daily&questionId=${q.questionId}`)}
                      className="mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-primary-600 bg-primary-50 hover:bg-primary-100 border border-primary-200 rounded-full px-3 py-1.5 active:scale-95 transition-transform"
                    >
                      问问云朵 →
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* 操作按钮 */}
            <div className="mt-5">
              {!q.answered ? (
                <button
                  onClick={submit}
                  disabled={submitting || (!free && picks.size === 0)}
                  className="w-full py-3.5 rounded-2xl bg-primary-400 text-white text-[16px] font-bold shadow-soft disabled:opacity-50 active:scale-[0.99] transition-transform"
                >
                  {submitting ? '提交中…' : '提交答案'}
                </button>
              ) : (
                <button
                  onClick={goNext}
                  className="w-full py-3.5 rounded-2xl bg-primary-400 text-white text-[16px] font-bold shadow-soft active:scale-[0.99] transition-transform"
                >
                  {index < set.questions.length - 1 ? '下一题 →' : '查看成绩'}
                </button>
              )}
            </div>
          </>
        )}

        {/* 完成页：渲染守卫 `set.answered >= set.total` 保证只有服务端确认
            今日全部题目已作答才显示；「问云朵 / 切 Tab」等导航操作不改变
            这一权威判定，故绝不会误判为「今天的题都做完了」 */}
        {set && index === -1 && set.total > 0 && set.answered >= set.total && (
          <div className="text-center py-12">
            <CloudIP expression="celebrate" size={88} className="mx-auto mb-4" float />
            <h2 className="text-[20px] font-bold text-ink">今天的题都做完啦！</h2>
            <p className="text-[14px] text-ink/50 mt-2">
              答对 {set.correct}/{set.total} · 正确率{' '}
              {set.total ? Math.round((set.correct / set.total) * 100) : 0}%
            </p>
            <div className="flex gap-3 mt-6 justify-center">
              <button
                onClick={handleRestart}
                className="h-11 px-10 rounded-xl bg-primary-400 text-white text-sm font-bold shadow-soft active:scale-[0.99] transition-transform"
              >
                再练一遍
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 题量设置面板 */}
      {showSettings && profile && (
        <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-ink/40" onClick={() => setShowSettings(false)}>
          <div
            className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 pb-8 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-1">
              <h3 className="text-[17px] font-bold text-ink">每日题量</h3>
              <button
                onClick={() => setShowSettings(false)}
                className="p-1.5 rounded-full hover:bg-mist text-ink/50"
                aria-label="关闭"
              >
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <p className="text-[13px] text-ink/50 mb-4">
              题量可选择，今日未开答则立即生效；已开答则次日生效。
            </p>
            <div className="grid grid-cols-3 gap-3">
              {(profile.options?.dailyQuizOptions || [5, 10, 15, 20, 30, 50]).map((n) => (
                <button
                  key={n}
                  onClick={() => setSettingsCount(n)}
                  className={cn(
                    'h-12 rounded-2xl border-2 text-[16px] font-bold transition-colors',
                    settingsCount === n
                      ? 'border-primary-400 bg-primary-50 text-primary-600'
                      : 'border-line bg-white text-ink/70'
                  )}
                >
                  {n} 题
                </button>
              ))}
            </div>
            <button
              onClick={saveSettings}
              disabled={settingsSaving || settingsCount == null || settingsCount === profile.dailyQuizCount}
              className="w-full mt-5 h-12 rounded-2xl bg-primary-400 text-white text-[16px] font-bold disabled:opacity-50 active:scale-[0.99] transition-transform"
            >
              {settingsSaving ? '保存中…' : '保存'}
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
