import { useState, useEffect, useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { questionService, favoriteService } from '@/lib/services';
// isAnswerCorrect 已从导入中移除 —— W1-3 判分权威收归后端，
// 客户端不再持有 correctAnswer，也就无从自行比对。
// import { shuffleOptions, isShuffleEnabled, isAnswerCorrect, isOptionSelected, selectionFromStored, formatAnswer } from '@/lib/quiz';
import {
  shuffleOptions,
  isShuffleEnabled,
  isOptionSelected,
  selectionFromStored,
  formatAnswer,
  decodeFillAnswer,
  encodeFillAnswer,
  formatFillCorrectAnswer,
  isChoiceType,
} from '@/lib/quiz';
import { useToast } from '@/hooks/useToast';
import type { Question, AnswerResult } from '@/lib/types';
import { isFillDetail, isEssayDetail } from '@/lib/types';
// ❌ 旧实现：TYPE_LABELS 在本文件硬编码，且缺 essay（大题显示成原始英文 "essay"）
// const TYPE_LABELS: Record<string, string> = { single: '单选', multiple: '多选', judge: '判断', fill: '填空' };
import { typeLabel, typeMeta, FILL, ESSAY, MULTIPLE } from '@/lib/questionTypes';

/** 大题输入上限，与后端 routes/questions.js 的 user_answer max:5000 对齐 */
const ESSAY_MAX_LEN = 5000;

export default function QuestionDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const questionId = parseInt(id || '0');

  const { toast } = useToast();

  const [question, setQuestion] = useState<Question | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 选择题（single/multiple/judge）的作答值 */
  const [selectedAnswer, setSelectedAnswer] = useState<string | null>(null);
  /** 填空题逐空作答值。长度恒等于 blankCount（至少 1） */
  const [fillBlanks, setFillBlanks] = useState<string[]>(['']);
  /** 大题作答全文 */
  const [essayText, setEssayText] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [isCorrect, setIsCorrect] = useState(false);
  const [isFavorited, setIsFavorited] = useState(false);
  // 后端判分返回的正确答案与解析。未作答前后端不下发，只能等提交后拿到。
  const [revealedAnswer, setRevealedAnswer] = useState<string>('');
  const [revealedExplanation, setRevealedExplanation] = useState<string>('');
  /** 完整判分结果（含 ratio / score / needsManualReview / detail），仅提交后有值 */
  const [grade, setGrade] = useState<AnswerResult | null>(null);
  // 提交中标志：防止网络往返期间用户重复点击造成重复落库
  const [submitting, setSubmitting] = useState(false);

  const qType = question?.questionType || 'single';
  const meta = typeMeta(qType);
  const blankCount = Math.max(1, Number(question?.blankCount) || 1);

  /** 按题型汇总出最终提交串 —— 提交与"是否已作答"判定共用同一份口径 */
  const composedAnswer = useMemo(() => {
    if (!question) return '';
    if (qType === FILL) return encodeFillAnswer(fillBlanks);
    if (qType === ESSAY) return essayText;
    return selectedAnswer || '';
  }, [question, qType, fillBlanks, essayText, selectedAnswer]);

  /** 是否已填了可提交的内容（填空题只要有任意一空非空即允许提交，交给后端给部分分） */
  const hasInput = useMemo(() => {
    if (qType === FILL) return fillBlanks.some(b => b.trim() !== '');
    return composedAnswer.trim() !== '';
  }, [qType, fillBlanks, composedAnswer]);

  const loadQuestion = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = await questionService.detail(questionId);
      // 同步后端返回的收藏状态（列表接口不含该字段时为 false）
      setIsFavorited(!!q.favorited);
      // 按「打乱选项」设置做行洗牌（label 跟随 content，判分安全）
      // 自由文本题（fill/essay）没有选项，洗牌无意义且 options 可能为 undefined
      const shouldShuffle = isShuffleEnabled() && isChoiceType(q.questionType) && Array.isArray(q.options);
      setQuestion(shouldShuffle ? { ...q, options: shuffleOptions(q.options) } : q);

      const n = Math.max(1, Number(q.blankCount) || 1);
      // 已作答过的题（错题复盘 / 收藏回看）直接还原作答态与答案，
      // 此时后端才会下发 correctAnswer / explanation。
      if (q.answered) {
        setSubmitted(true);
        setSelectedAnswer(q.lastAnswer ?? null);
        setFillBlanks(decodeFillAnswer(q.lastAnswer, n));
        setEssayText(q.lastAnswer ?? '');
        setIsCorrect(q.lastIsCorrect === true);
        setRevealedAnswer(q.correctAnswer || '');
        setRevealedExplanation(q.explanation || '');
        // 历史作答不含结构化判分明细（user_records 未存 detail），
        // 这里只能还原到"对/错"粒度，ratio/score 留空由 UI 降级展示。
        setGrade(null);
      } else {
        setSubmitted(false);
        setSelectedAnswer(null);
        setFillBlanks(new Array(n).fill(''));
        setEssayText('');
        setIsCorrect(false);
        setRevealedAnswer('');
        setRevealedExplanation('');
        setGrade(null);
      }
    } catch (err: any) {
      setError(err.message || '加载失败');
    }
    setLoading(false);
  }, [questionId]);

  useEffect(() => {
    loadQuestion();
  }, [loadQuestion]);

  const handleSubmit = async () => {
    if (!question) return;
    if (submitting) return;
    if (!hasInput) {
      toast('请先作答', 'info');
      return;
    }
    if (qType === ESSAY && essayText.length > ESSAY_MAX_LEN) {
      toast(`答案过长（${essayText.length}/${ESSAY_MAX_LEN}），请精简后提交`, 'error');
      return;
    }
    // ❌ 旧实现：客户端自行判分。前置条件是后端必须把 correctAnswer 下发到端上，
    //    等于把答案交给了 DevTools 随手可看的环境，判分也可被篡改。
    // const correct = isAnswerCorrect(question.questionType, selectedAnswer, question.correctAnswer || '');
    //
    // ✅ 新实现：提交给后端判分，消费后端返回的 isCorrect / ratio / score。
    setSubmitting(true);
    try {
      // client_uuid 幂等键：网络抖动重发不会重复计入错题本
      const clientUuid =
        (globalThis.crypto?.randomUUID?.() as string | undefined) ||
        `q${questionId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const result = await questionService.answer(questionId, composedAnswer, 0, clientUuid);
      setSubmitted(true);
      setGrade(result);
      setIsCorrect(result.isCorrect);
      setRevealedAnswer(result.correctAnswer || '');
      setRevealedExplanation(result.explanation || '');

      if (result.needsManualReview) {
        toast('已提交，该题需人工评阅', 'info');
      } else if (qType === FILL && !result.isCorrect && (result.ratio ?? 0) > 0) {
        toast(`部分正确（${Math.round((result.ratio ?? 0) * 100)}%）`, 'info');
      } else {
        toast(result.isCorrect ? '回答正确！' : '回答错误', result.isCorrect ? 'success' : 'error');
      }
    } catch (err: any) {
      // 判分失败时保持未提交态，允许用户重试；绝不本地兜底判分
      toast(err?.message || '提交失败，请检查网络后重试', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleFavorite = async () => {
    try {
      const result = await favoriteService.toggle(questionId);
      setIsFavorited(result.favorited);
      toast(result.favorited ? '已收藏' : '已取消收藏', 'success');
    } catch {
      toast('操作失败，请稍后重试', 'error');
    }
  };

  const Header = ({ children }: { children?: ReactNode }) => (
    <header className="bg-white border-b border-line px-4 py-3 flex items-center justify-between sticky top-0 z-10">
      <div className="flex items-center gap-3">
        <button onClick={() => navigate(-1)} className="p-1 hover:bg-gray-100 rounded" aria-label="返回">
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h1 className="text-lg font-bold">题目详情</h1>
      </div>
      {children}
    </header>
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-mist">
        <Header />
        <div className="p-4">
          <div className="h-64 bg-gray-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-mist">
        <Header />
        <div className="text-center py-20">
          <p className="text-red-500 mb-4">{error}</p>
          <Button variant="outline" onClick={loadQuestion}>重试</Button>
        </div>
      </div>
    );
  }

  if (!question) {
    return (
      <div className="min-h-screen bg-mist">
        <Header />
        <div className="text-center py-20">
          <p className="text-ink/40">题目不存在</p>
        </div>
      </div>
    );
  }

  const detail = grade?.detail ?? null;
  // 判分横幅三态：待人工评阅 / 正确 / 错误（含部分正确）
  const banner = grade?.needsManualReview
    ? { tone: 'review' as const, text: '已提交，待人工评阅' }
    : isCorrect
      ? { tone: 'ok' as const, text: '回答正确！' }
      : (grade?.ratio ?? 0) > 0
        ? { tone: 'partial' as const, text: `部分正确（${Math.round((grade?.ratio ?? 0) * 100)}%）` }
        : { tone: 'bad' as const, text: '回答错误' };

  const bannerStyle = {
    ok: { box: 'bg-green-50 border-green-200', icon: 'text-green-500', text: 'text-green-800' },
    partial: { box: 'bg-amber-50 border-amber-200', icon: 'text-amber-500', text: 'text-amber-800' },
    review: { box: 'bg-blue-50 border-blue-200', icon: 'text-blue-500', text: 'text-blue-800' },
    bad: { box: 'bg-red-50 border-red-200', icon: 'text-red-500', text: 'text-red-800' },
  }[banner.tone];

  return (
    <div className="min-h-screen bg-mist">
      <Header>
        <button
          onClick={handleToggleFavorite}
          className="p-2 rounded-full hover:bg-gray-100 transition-colors"
          aria-label={isFavorited ? '取消收藏' : '收藏'}
        >
          <svg
            className={`w-5 h-5 ${isFavorited ? 'text-red-500' : 'text-ink/40'}`}
            fill={isFavorited ? 'currentColor' : 'none'}
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" />
          </svg>
        </button>
      </Header>

      <div className="max-w-3xl mx-auto p-4">
        {/* Tags */}
        <div className="flex flex-wrap items-center gap-2 mb-4">
          <span className="text-xs px-2 py-0.5 rounded bg-primary-50 text-primary-600 font-medium">
            {typeLabel(qType)}
          </span>
          <div className="flex">
            {[1, 2, 3, 4, 5].map(i => (
              <svg
                key={i}
                className={`w-3 h-3 ${i <= question.difficulty ? 'text-amber-400' : 'text-ink/20'}`}
                fill="currentColor"
                viewBox="0 0 20 20"
              >
                <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
              </svg>
            ))}
          </div>
          {/* 满分标签：填空/大题按比例给分，用户需要知道这题值多少分 */}
          <span className="text-xs px-2 py-0.5 rounded bg-gray-100 text-ink/60">
            {Number(question.score) > 0 ? Number(question.score) : meta.defaultScore} 分
          </span>
          {question.knowledgePointName && (
            <span className="text-xs px-2 py-0.5 rounded bg-primary-50 text-primary-600">
              {question.knowledgePointName}
            </span>
          )}
        </div>

        {/* Stem */}
        <p className="text-base leading-relaxed text-ink mb-6 whitespace-pre-wrap">{question.stem}</p>

        {/* ============ 作答区：按题型分支 ============ */}

        {/* 填空题：按 blankCount 渲染 N 个输入框 */}
        {qType === FILL && (
          <div className="mb-6 space-y-3">
            {fillBlanks.map((val, i) => {
              const blankHit = isFillDetail(detail) ? detail.blanks[i]?.correct : undefined;
              const stateCls = !submitted
                ? 'border-line focus:border-primary-500'
                : blankHit === true
                  ? 'border-green-500 bg-green-50'
                  : blankHit === false
                    ? 'border-red-500 bg-red-50'
                    : 'border-line bg-gray-50';
              return (
                <div key={i} className="flex items-center gap-2">
                  {blankCount > 1 && (
                    <span className="w-6 shrink-0 text-sm text-ink/50 text-right">{i + 1}.</span>
                  )}
                  <input
                    type="text"
                    value={val}
                    onChange={e => {
                      const next = [...fillBlanks];
                      next[i] = e.target.value;
                      setFillBlanks(next);
                    }}
                    placeholder={blankCount > 1 ? `第 ${i + 1} 空` : '请输入你的答案…'}
                    disabled={submitted}
                    maxLength={200}
                    className={`flex-1 p-3 rounded-xl border-2 outline-none text-sm transition-colors ${stateCls}`}
                  />
                  {submitted && blankHit !== undefined && (
                    <span className={`w-5 shrink-0 text-center font-bold ${blankHit ? 'text-green-600' : 'text-red-500'}`}>
                      {blankHit ? '✓' : '✗'}
                    </span>
                  )}
                </div>
              );
            })}
            {submitted && (
              <p className="text-sm mt-2 text-ink/70">
                {/* 正确答案：{question.correctAnswer} —— 改为消费后端判分返回值，并做多空展示化 */}
                正确答案：<span className="font-medium text-ink">{formatFillCorrectAnswer(revealedAnswer)}</span>
              </p>
            )}
            {!submitted && blankCount > 1 && (
              <p className="text-xs text-ink/40">共 {blankCount} 空，按空判分（答对部分给部分分）</p>
            )}
          </div>
        )}

        {/* 大题：整段文本输入 */}
        {qType === ESSAY && (
          <div className="mb-6">
            <textarea
              value={essayText}
              onChange={e => setEssayText(e.target.value)}
              placeholder="请作答（可分点论述）…"
              rows={10}
              disabled={submitted}
              maxLength={ESSAY_MAX_LEN}
              className="w-full p-3 rounded-xl border-2 border-line focus:border-primary-500 outline-none resize-y text-sm leading-relaxed disabled:bg-gray-50"
            />
            {!submitted && (
              <div className="flex justify-between items-center mt-1">
                <p className="text-xs text-ink/40">按要点关键词自动判分，结果仅供参考</p>
                <p className={`text-xs ${essayText.length > ESSAY_MAX_LEN * 0.9 ? 'text-amber-600' : 'text-ink/40'}`}>
                  {essayText.length} / {ESSAY_MAX_LEN}
                </p>
              </div>
            )}
            {submitted && revealedAnswer && (
              <Card className="mt-3 rounded-xl">
                <CardContent className="p-4">
                  <p className="text-sm font-bold mb-2">📄 参考答案</p>
                  <p className="text-sm text-ink/70 leading-relaxed whitespace-pre-wrap">{revealedAnswer}</p>
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {/* 选择题（single / multiple / judge） */}
        {isChoiceType(qType) && (
          <div className="space-y-3 mb-6">
            {(question.options || []).map((opt) => {
              const isMultiple = qType === MULTIPLE;
              const isSelected = isOptionSelected(qType, selectedAnswer || undefined, opt.label);
              // 正确选项高亮同样以后端返回的 revealedAnswer 为准。
              // 多选做一次剔除分隔符的归一，兼容 "A,B" / "A、B" 等写法，
              // 与后端 utils/scoring.js 的 normalizeAnswer 口径保持一致。
              // const isCorrectOption = submitted && (isMultiple
              //   ? (question.correctAnswer || '').toUpperCase().split('').includes(opt.label.toUpperCase())
              //   : opt.label === question.correctAnswer);
              const normalizedCorrect = revealedAnswer.toUpperCase().replace(/[^0-9A-Z\u4E00-\u9FA5]/g, '');
              const isCorrectOption = submitted && (isMultiple
                ? normalizedCorrect.includes(opt.label.toUpperCase())
                : opt.label.toUpperCase() === normalizedCorrect);
              const isWrongOption = submitted && isSelected && !isCorrectOption;

              let bgColor = 'bg-white';
              let borderColor = 'border-line';
              if (isSelected && !submitted) {
                bgColor = 'bg-primary-50';
                borderColor = 'border-primary-500';
              }
              if (isCorrectOption) {
                bgColor = 'bg-green-50';
                borderColor = 'border-green-500';
              }
              if (isWrongOption) {
                bgColor = 'bg-red-50';
                borderColor = 'border-red-500';
              }

              return (
                <button
                  key={opt.id}
                  className={`w-full flex items-center gap-3 p-3 rounded-xl border-2 ${borderColor} ${bgColor} transition-colors text-left ${submitted ? 'cursor-default' : 'hover:border-primary-300'}`}
                  onClick={() => {
                    if (submitted) return;
                    if (isMultiple) {
                      const next = new Set(selectionFromStored(MULTIPLE, selectedAnswer || undefined));
                      if (next.has(opt.label)) next.delete(opt.label); else next.add(opt.label);
                      setSelectedAnswer(formatAnswer(MULTIPLE, [...next]));
                    } else {
                      setSelectedAnswer(opt.label);
                    }
                  }}
                  disabled={submitted}
                >
                  <div className={`w-7 h-7 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold border-2 ${
                    isSelected && !submitted ? 'bg-primary-500 border-primary-500 text-white' :
                    isCorrectOption ? 'bg-green-500 border-green-500 text-white' :
                    isWrongOption ? 'bg-red-500 border-red-500 text-white' :
                    'border-ink/30 text-ink/60'
                  }`}>
                    {isCorrectOption ? '✓' : isWrongOption ? '✗' : (isSelected && isMultiple) ? '✓' : opt.label}
                  </div>
                  <span className="text-sm text-ink/80">{opt.content}</span>
                </button>
              );
            })}
            {/* 选择题但没有任何选项 —— 属于脏数据，明确提示而不是渲染成空白 */}
            {(question.options || []).length === 0 && (
              <div className="p-4 rounded-xl border-2 border-dashed border-amber-300 bg-amber-50">
                <p className="text-sm text-amber-800">该题缺少选项数据，暂时无法作答。请联系管理员在题库管理中补全。</p>
              </div>
            )}
            {isMultipleHint(qType, submitted)}
          </div>
        )}

        {/* Submit Button */}
        {!submitted && (
          <Button
            className="w-full h-12 text-base"
            disabled={!hasInput || submitting}
            onClick={handleSubmit}
          >
            {submitting ? '判分中…' : '提交答案'}
          </Button>
        )}

        {/* ============ 结果区 ============ */}
        {submitted && (
          <>
            <div className={`w-full p-3 rounded-xl border ${bannerStyle.box} flex items-center gap-3 mb-4`}>
              <svg className={`w-7 h-7 shrink-0 ${bannerStyle.icon}`} fill="currentColor" viewBox="0 0 20 20">
                {banner.tone === 'ok' ? (
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                ) : banner.tone === 'bad' ? (
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                ) : (
                  <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z" clipRule="evenodd" />
                )}
              </svg>
              <div className="flex-1 min-w-0">
                <span className={`text-lg font-bold ${bannerStyle.text}`}>{banner.text}</span>
                {grade && grade.maxScore !== undefined && (
                  <p className={`text-xs mt-0.5 ${bannerStyle.text} opacity-80`}>
                    得分 {grade.score ?? 0} / {grade.maxScore}
                  </p>
                )}
              </div>
            </div>

            {/* 大题：关键词命中明细 —— 告诉用户"漏了哪几个要点" */}
            {isEssayDetail(detail) && (
              <Card className="mb-4 rounded-xl">
                <CardContent className="p-4">
                  <p className="text-sm font-bold mb-3">🎯 要点命中</p>
                  {detail.message && (
                    <p className="text-sm text-blue-700 bg-blue-50 rounded-lg px-3 py-2 mb-3">{detail.message}</p>
                  )}
                  {detail.matched.length > 0 && (
                    <div className="mb-2">
                      <p className="text-xs text-ink/50 mb-1">已答到</p>
                      <div className="flex flex-wrap gap-1.5">
                        {detail.matched.map(k => (
                          <span key={k} className="text-xs px-2 py-0.5 rounded bg-green-100 text-green-800">{k}</span>
                        ))}
                      </div>
                    </div>
                  )}
                  {detail.missed.length > 0 && (
                    <div>
                      <p className="text-xs text-ink/50 mb-1">遗漏要点</p>
                      <div className="flex flex-wrap gap-1.5">
                        {detail.missed.map(k => (
                          <span key={k} className="text-xs px-2 py-0.5 rounded bg-red-100 text-red-800">{k}</span>
                        ))}
                      </div>
                    </div>
                  )}
                  {detail.totalWeight ? (
                    <p className="text-xs text-ink/40 mt-3">
                      命中权重 {detail.hitWeight ?? 0} / {detail.totalWeight}，及格线 {Math.round(detail.passRatio * 100)}%
                    </p>
                  ) : null}
                </CardContent>
              </Card>
            )}

            {/* 填空：逐空统计 */}
            {isFillDetail(detail) && detail.totalBlanks > 1 && (
              <p className="text-sm text-ink/60 mb-4">
                答对 {detail.hitBlanks} / {detail.totalBlanks} 空
              </p>
            )}

            {/* Explanation */}
            {/* {question.explanation && ...} —— 解析同样改为消费后端返回值 */}
            {revealedExplanation && (
              <Card className="mb-4 rounded-xl">
                <CardContent className="p-4">
                  <p className="text-sm font-bold mb-2">📝 解析</p>
                  <p className="text-sm text-ink/70 leading-relaxed whitespace-pre-wrap">{revealedExplanation}</p>
                </CardContent>
              </Card>
            )}

            {/* AI Assistant Button */}
            <Button
              variant="outline"
              className="w-full h-11 text-base border-primary-300 text-primary-700 hover:bg-primary-50"
              onClick={() => navigate(`/ai/${questionId}`, {
                state: { stem: question.stem, questionType: qType }
              })}
            >
              <svg className="w-4 h-4 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 16a4 4 0 010-8 5 5 0 019.6-1.5A4.5 4.5 0 0118 16H6z" />
              </svg>
              问云朵
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** 多选题提示条（抽出来避免 JSX 内嵌三元过深） */
function isMultipleHint(qType: string, submitted: boolean) {
  if (qType !== MULTIPLE || submitted) return null;
  return <p className="text-xs text-ink/40 mt-2">多选题：可同时选择多个选项</p>;
}
