/**
 * 题目新建 / 编辑 —— 覆盖全部 5 种题型，并内置判分预演。
 *
 * 契约要点（与 server/controllers/adminQuestionController.js#validateQuestionPayload 对齐）：
 *  - single/judge：correct_answer 为单个选项标签，如 "B"
 *  - multiple：correct_answer 为多个标签拼接，如 "ABD"，且至少 2 个
 *  - fill：correct_answer 为 JSON 数组，每个元素是"该空的可接受答案数组"
 *          例：[["伯努利"],["升力","举力"]]；blank_count 必须与数组长度一致
 *  - essay：correct_answer 为参考答案全文；真正的判分依据是 scoring_rubric
 *          { keywords: [{text, aliases[], weight}], passRatio: 0~1 }
 *  - 选择题的正确答案必须落在选项标签集合内，否则后端 400
 *
 * 判分预演：新建态走 previewGradeDraft（题目还没入库），编辑态走 previewGradeById。
 */
import { useState, useEffect, useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { adminService, subjectService } from '@/lib/services';
import {
  ALL_TYPES, TYPE_META, typeMeta, typeLabel,
  SINGLE, MULTIPLE, JUDGE, FILL, ESSAY,
} from '@/lib/questionTypes';
import { useToast } from '@/hooks/useToast';
// 判分预演必须复用 C 端同一套答案编码，否则「预演通过」≠「学生答对」。
// encodeFillAnswer 里有一条关键规则：单空提交裸字符串而非 ["x"]，
// 手敲 JSON 无法复现这条规则（单空时会被后端当字面文本判错）。
import { encodeFillAnswer } from '@/lib/quiz';
import type { Subject, AdminQuestionPayload, PreviewGradeResult } from '@/lib/types';
import { isFillDetail, isEssayDetail } from '@/lib/types';

interface OptionRow { label: string; content: string }
interface KeywordRow { text: string; aliases: string; weight: number }

const DEFAULT_OPTIONS: OptionRow[] = [
  { label: 'A', content: '' },
  { label: 'B', content: '' },
  { label: 'C', content: '' },
  { label: 'D', content: '' },
];
const JUDGE_OPTIONS: OptionRow[] = [
  { label: 'A', content: '正确' },
  { label: 'B', content: '错误' },
];

/** 把知识点树拍平成下拉项：科目 / 章节 / 知识点 */
function flattenKnowledgePoints(subjects: Subject[]) {
  const out: Array<{ id: number; path: string }> = [];
  const walkChapters = (subjectName: string, chapters: any[], prefix: string) => {
    (chapters || []).forEach((ch: any) => {
      const path = prefix ? `${prefix} / ${ch.name}` : ch.name;
      (ch.knowledgePoints || []).forEach((kp: any) => {
        out.push({ id: kp.id, path: `${subjectName} / ${path} / ${kp.name}` });
      });
      if (Array.isArray(ch.children) && ch.children.length) {
        walkChapters(subjectName, ch.children, path);
      }
    });
  };
  subjects.forEach(s => walkChapters(s.name, s.chapters || [], ''));
  return out;
}

export default function AdminQuestionEditPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { id: idStr } = useParams<{ id: string }>();
  const isNew = !idStr || idStr === 'new';
  const questionId = isNew ? 0 : Number(idStr);

  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // ── 表单状态 ──
  const [questionType, setQuestionType] = useState<string>(SINGLE);
  const [stem, setStem] = useState('');
  const [difficulty, setDifficulty] = useState(3);
  const [score, setScore] = useState<string>('');
  const [explanation, setExplanation] = useState('');
  const [kpId, setKpId] = useState<number>(0);

  const [options, setOptions] = useState<OptionRow[]>(DEFAULT_OPTIONS);
  const [choiceAnswer, setChoiceAnswer] = useState<string[]>([]);   // 选中的标签集合
  const [blanks, setBlanks] = useState<string[]>(['']);             // 每空的可接受答案，用 / 分隔
  const [essayRef, setEssayRef] = useState('');                     // 大题参考答案
  const [keywords, setKeywords] = useState<KeywordRow[]>([{ text: '', aliases: '', weight: 1 }]);
  const [passRatio, setPassRatio] = useState('0.6');

  const [subjects, setSubjects] = useState<Subject[]>([]);

  // ── 判分预演 ──
  const [mockAnswer, setMockAnswer] = useState('');
  // 填空题的模拟作答按「每空一个输入框」采集，提交前用 encodeFillAnswer 编码，
  // 与 QuestionDetailPage 的真实提交路径完全一致（ExamPage 已于 2026-10 下线）。
  const [mockBlanks, setMockBlanks] = useState<string[]>(['']);
  const [preview, setPreview] = useState<PreviewGradeResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const meta = typeMeta(questionType);

  useEffect(() => {
    subjectService.list().then(setSubjects).catch(() => { /* 可降级 */ });
  }, []);

  // 空位数变化时同步模拟作答的输入框数量（截断/补空，保留已填内容）
  useEffect(() => {
    const n = Math.max(1, blanks.length);
    setMockBlanks(prev => (prev.length === n
      ? prev
      : Array.from({ length: n }, (_, i) => prev[i] ?? '')));
  }, [blanks.length]);

  // 载入已有题目
  useEffect(() => {
    if (isNew) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const q = await adminService.getQuestion(questionId);
        if (cancelled) return;
        setQuestionType(String(q.questionType || SINGLE));
        setStem(q.stem || '');
        setDifficulty(Number(q.difficulty) || 3);
        setScore(q.score != null ? String(q.score) : '');
        setExplanation(q.explanation || '');
        setKpId(Number((q as any).knowledgePointId) || 0);

        if (Array.isArray(q.options) && q.options.length) {
          setOptions(q.options.map((o: any) => ({ label: String(o.label || ''), content: String(o.content || '') })));
        }

        const ca = String(q.correctAnswer ?? '');
        if (q.questionType === FILL) {
          // 后端存的是 JSON 数组；早期数据可能是纯文本单空
          try {
            const parsed = JSON.parse(ca);
            if (Array.isArray(parsed)) {
              setBlanks(parsed.map((item: any) => (Array.isArray(item) ? item.join(' / ') : String(item ?? ''))));
            } else {
              setBlanks([ca]);
            }
          } catch {
            setBlanks([ca]);
          }
        } else if (q.questionType === ESSAY) {
          setEssayRef(ca);
          const rubricRaw = (q as any).scoringRubric;
          if (rubricRaw) {
            try {
              const r = typeof rubricRaw === 'string' ? JSON.parse(rubricRaw) : rubricRaw;
              if (Array.isArray(r?.keywords) && r.keywords.length) {
                setKeywords(r.keywords.map((k: any) =>
                  typeof k === 'string'
                    ? { text: k, aliases: '', weight: 1 }
                    : {
                        text: String(k?.text ?? ''),
                        aliases: Array.isArray(k?.aliases) ? k.aliases.join(' / ') : '',
                        weight: Number(k?.weight) > 0 ? Number(k.weight) : 1,
                      }
                ));
              }
              if (r?.passRatio != null) setPassRatio(String(r.passRatio));
            } catch { /* 脏 rubric 忽略，让管理员重填 */ }
          }
        } else {
          // 选择题：把 "ABD" 拆成 ['A','B','D']
          setChoiceAnswer(ca.toUpperCase().replace(/[^0-9A-Z\u4E00-\u9FA5]/g, '').split('').filter(Boolean));
        }
      } catch (err: any) {
        if (!cancelled) setLoadError(err.message || '加载失败');
      }
      if (!cancelled) setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [isNew, questionId]);

  /** 切换题型时把不适用的字段复位，避免把上一个题型的脏数据带进提交体 */
  const handleTypeChange = (t: string) => {
    setQuestionType(t);
    setPreview(null);
    setPreviewError(null);
    setChoiceAnswer([]);
    if (t === JUDGE) setOptions(JUDGE_OPTIONS);
    else if (t === SINGLE || t === MULTIPLE) {
      setOptions(prev => (prev.length >= 2 && prev !== JUDGE_OPTIONS ? prev : DEFAULT_OPTIONS));
    }
  };

  // ── 组装提交体 ──
  const correctAnswer = useMemo(() => {
    if (questionType === FILL) {
      const arr = blanks.map(b => b.split('/').map(s => s.trim()).filter(Boolean));
      return JSON.stringify(arr);
    }
    if (questionType === ESSAY) return essayRef;
    // 单选/判断只取第一个；多选按标签排序保证稳定
    if (questionType === MULTIPLE) return [...choiceAnswer].sort().join('');
    return choiceAnswer[0] || '';
  }, [questionType, blanks, essayRef, choiceAnswer]);

  const scoringRubric = useMemo(() => {
    if (questionType !== ESSAY) return null;
    const ks = keywords
      .map(k => ({
        text: k.text.trim(),
        aliases: k.aliases.split('/').map(s => s.trim()).filter(Boolean),
        weight: Number(k.weight) > 0 ? Number(k.weight) : 1,
      }))
      .filter(k => k.text);
    if (ks.length === 0) return null;
    const pr = Number(passRatio);
    return JSON.stringify({ keywords: ks, passRatio: Number.isFinite(pr) && pr > 0 && pr <= 1 ? pr : 0.6 });
  }, [questionType, keywords, passRatio]);

  const buildPayload = useCallback((): AdminQuestionPayload => {
    const p: AdminQuestionPayload = {
      stem: stem.trim(),
      questionType,
      difficulty,
      correctAnswer,
      explanation: explanation.trim() || undefined,
      knowledgePointId: kpId > 0 ? kpId : null,
    };
    const s = Number(score);
    if (score !== '' && Number.isFinite(s)) p.score = s;
    if (meta.hasOptions) {
      p.options = options
        .filter(o => o.label.trim() && o.content.trim())
        .map(o => ({ label: o.label.trim().toUpperCase(), content: o.content.trim() }));
    }
    if (questionType === FILL) {
      p.blankCount = blanks.length;
    }
    if (questionType === ESSAY) {
      p.scoringRubric = scoringRubric;
    }
    return p;
  }, [stem, questionType, difficulty, correctAnswer, explanation, kpId, score, meta.hasOptions,
      options, blanks.length, scoringRubric]);

  /** 提交前做一遍与后端同规则的本地校验，避免来回打网络 */
  const clientValidate = (): string | null => {
    if (!stem.trim()) return '题干不能为空';
    if (stem.trim().length > 2000) return '题干需在 1-2000 字';
    if (meta.hasOptions) {
      const valid = options.filter(o => o.label.trim() && o.content.trim());
      if (valid.length < 2) return `${meta.label}题至少需要 2 个有效选项`;
      const labels = valid.map(o => o.label.trim().toUpperCase());
      if (new Set(labels).size !== labels.length) return '选项标签重复';
      if (choiceAnswer.length === 0) return '请指定正确答案';
      const unknown = choiceAnswer.filter(a => !labels.includes(a));
      if (unknown.length) return `正确答案 ${unknown.join(',')} 不在选项标签中`;
      if (questionType === MULTIPLE && choiceAnswer.length < 2) return '多选题的正确答案至少需要 2 个选项';
    }
    if (questionType === FILL) {
      if (blanks.length === 0) return '填空题至少需要 1 个空';
      const emptyIdx = blanks.findIndex(b => !b.split('/').some(s => s.trim()));
      if (emptyIdx >= 0) return `第 ${emptyIdx + 1} 个空的答案为空`;
    }
    if (questionType === ESSAY) {
      if (!essayRef.trim()) return '大题需要填写参考答案';
      if (!scoringRubric) return '大题至少需要 1 个评分关键词，否则只能人工评阅';
    }
    return null;
  };

  const handleSave = async () => {
    const err = clientValidate();
    if (err) { toast(err, 'error'); return; }
    setSaving(true);
    try {
      const payload = buildPayload();
      if (isNew) {
        const created = await adminService.createQuestion(payload);
        toast('创建成功', 'success');
        navigate(`/admin/questions/${created.id}`, { replace: true });
      } else {
        await adminService.updateQuestion(questionId, payload);
        toast('保存成功', 'success');
      }
    } catch (e: any) {
      toast(e.message || '保存失败', 'error');
    }
    setSaving(false);
  };

  const handlePreview = async () => {
    setPreviewing(true);
    setPreviewError(null);
    setPreview(null);
    try {
      // ❌ 旧实现：一律直接送 mockAnswer（填空要求出题人手敲 JSON 数组），
      //    单空场景手敲 ["答案"] 会被 parseFillUserAnswer 当字面文本，
      //    预演结果与学生真实提交不一致。
      // const answer = mockAnswer;
      const answer = questionType === FILL ? encodeFillAnswer(mockBlanks) : mockAnswer;
      if (isNew) {
        const draft = buildPayload();
        setPreview(await adminService.previewGradeDraft({ ...draft, userAnswer: answer }));
      } else {
        setPreview(await adminService.previewGradeById(questionId, answer));
      }
    } catch (e: any) {
      setPreviewError(e.message || '预演失败');
    }
    setPreviewing(false);
  };

  const kpOptions = useMemo(() => flattenKnowledgePoints(subjects), [subjects]);

  if (loading) {
    return <div className="p-4 space-y-3">{[1, 2, 3].map(i => <div key={i} className="h-24 bg-line rounded-xl animate-pulse" />)}</div>;
  }
  if (loadError) {
    return (
      <div className="text-center py-20">
        <p className="text-red-500 mb-4">{loadError}</p>
        <Button variant="outline" onClick={() => navigate('/admin/questions')}>返回列表</Button>
      </div>
    );
  }

  return (
    <div className="p-4 space-y-3 pb-24">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">{isNew ? '新建题目' : `编辑题目 #${questionId}`}</h2>
        <Button size="sm" variant="ghost" onClick={() => navigate('/admin/questions')}>返回列表</Button>
      </div>

      {/* 基本信息 */}
      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-4">
          <Field label="题型">
            <div className="flex gap-1.5 flex-wrap">
              {ALL_TYPES.map(t => (
                <button
                  key={t}
                  type="button"
                  onClick={() => handleTypeChange(t)}
                  className={`px-3 py-1.5 rounded-lg text-sm transition-colors ${
                    questionType === t ? 'bg-primary-500 text-white' : 'bg-mist text-ink/60 hover:bg-primary-50'
                  }`}
                >
                  {TYPE_META[t].fullLabel}
                </button>
              ))}
            </div>
          </Field>

          <Field label="题干" hint={`${stem.length} / 2000`}>
            <Textarea
              value={stem}
              onChange={(e) => setStem(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="请输入题干..."
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="难度">
              <div className="flex gap-1">
                {[1, 2, 3, 4, 5].map(d => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setDifficulty(d)}
                    className={`text-lg leading-none ${d <= difficulty ? 'text-amber-400' : 'text-gray-300'}`}
                    aria-label={`难度 ${d}`}
                  >
                    ★
                  </button>
                ))}
              </div>
            </Field>
            <Field label="分值" hint={`留空按题型默认 ${meta.defaultScore} 分`}>
              <Input
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={score}
                onChange={(e) => setScore(e.target.value)}
                placeholder={String(meta.defaultScore)}
              />
            </Field>
          </div>

          <Field label="所属知识点" hint={kpOptions.length === 0 ? '暂无知识点，可在「分类」页创建' : undefined}>
            <select
              value={kpId}
              onChange={(e) => setKpId(Number(e.target.value))}
              className="w-full h-9 rounded-md border border-line bg-white px-3 text-sm"
            >
              <option value={0}>（不归属，题目将成为孤儿题）</option>
              {kpOptions.map(o => <option key={o.id} value={o.id}>{o.path}</option>)}
            </select>
          </Field>
        </CardContent>
      </Card>

      {/* 作答与答案：按题型分支 */}
      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-4">
          <h3 className="text-sm font-medium">{typeLabel(questionType)}题答案配置</h3>

          {meta.hasOptions && (
            <OptionsEditor
              options={options}
              setOptions={setOptions}
              multiple={questionType === MULTIPLE}
              answer={choiceAnswer}
              setAnswer={setChoiceAnswer}
              locked={questionType === JUDGE}
            />
          )}

          {questionType === FILL && (
            <BlanksEditor blanks={blanks} setBlanks={setBlanks} />
          )}

          {questionType === ESSAY && (
            <EssayEditor
              essayRef={essayRef}
              setEssayRef={setEssayRef}
              keywords={keywords}
              setKeywords={setKeywords}
              passRatio={passRatio}
              setPassRatio={setPassRatio}
            />
          )}

          <Field label="解析（可选）" hint={`${explanation.length} / 5000`}>
            <Textarea
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              maxLength={5000}
              rows={3}
              placeholder="讲清为什么，答错的人会看这里..."
            />
          </Field>

          {/* 即将提交的 correct_answer，出题人可直接核对 */}
          <div className="rounded-lg bg-mist/60 border border-line px-3 py-2">
            <p className="text-[11px] text-ink/40 mb-1">提交给后端的 correct_answer</p>
            <code className="text-xs text-ink/70 break-all">{correctAnswer || '（空）'}</code>
          </div>
        </CardContent>
      </Card>

      {/* 判分预演 */}
      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-3">
          <div>
            <h3 className="text-sm font-medium">判分预演</h3>
            <p className="text-[11px] text-ink/40 mt-0.5">
              {isNew
                ? '基于当前表单草稿试算，不会写库。'
                : '基于已保存的题目试算；改了表单要先保存才会生效。'}
            </p>
          </div>
          {/* ❌ 旧实现：所有题型共用一个输入框，填空要求手敲 JSON 数组
              <div className="flex gap-2">
                <Input value={mockAnswer} onChange={...} placeholder={questionType === FILL ? '如 ["伯努利","升力"]' : ...} />
                <Button onClick={handlePreview}>试算</Button>
              </div>
              现改为：填空按空位数渲染 N 个输入框，与考试页的作答形态一致，
              提交前统一走 encodeFillAnswer，保证预演 = 真实判分。 */}
          {questionType === FILL ? (
            <div className="space-y-2">
              {mockBlanks.map((v, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="text-xs text-ink/40 w-12 flex-shrink-0">第 {i + 1} 空</span>
                  <Input
                    value={v}
                    onChange={(e) => setMockBlanks(prev => prev.map((x, j) => (j === i ? e.target.value : x)))}
                    placeholder={blanks[i] ? `参考：${blanks[i].split('/')[0]}` : '模拟作答'}
                    className="flex-1"
                  />
                </div>
              ))}
              <Button size="sm" variant="outline" onClick={handlePreview} disabled={previewing} className="w-full">
                {previewing ? '试算中' : '试算'}
              </Button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Input
                value={mockAnswer}
                onChange={(e) => setMockAnswer(e.target.value)}
                placeholder={questionType === ESSAY ? '模拟一段考生作答...' : '如 AB'}
                className="flex-1"
              />
              <Button size="sm" variant="outline" onClick={handlePreview} disabled={previewing}>
                {previewing ? '试算中' : '试算'}
              </Button>
            </div>
          )}

          {previewError && <p className="text-xs text-red-500">{previewError}</p>}

          {preview && (
            <div className={`rounded-lg p-3 border ${
              preview.needsManualReview ? 'border-blue-200 bg-blue-50/60'
                : preview.isCorrect ? 'border-emerald-200 bg-emerald-50/60'
                : preview.ratio > 0 ? 'border-amber-200 bg-amber-50/60'
                : 'border-red-200 bg-red-50/60'
            }`}>
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium">
                  {preview.needsManualReview ? '需人工复核'
                    : preview.isCorrect ? '判定正确'
                    : preview.ratio > 0 ? `部分正确 ${(preview.ratio * 100).toFixed(0)}%`
                    : '判定错误'}
                </span>
                <span className="tabular-nums text-ink/60">{preview.score} / {preview.maxScore} 分</span>
              </div>

              {/* 填空明细：后端结构为 { blanks: [{index, userAnswer, correct}], totalBlanks, hitBlanks } */}
              {isFillDetail(preview.detail) && (
                <div className="mt-2 space-y-1">
                  <p className="text-xs text-ink/50">
                    命中 {preview.detail.hitBlanks} / {preview.detail.totalBlanks} 空
                  </p>
                  {preview.detail.blanks.map((b, i) => (
                    <div key={i} className="flex items-center gap-2 text-xs">
                      <span className={b.correct ? 'text-emerald-600' : 'text-red-500'}>{b.correct ? '✓' : '✗'}</span>
                      <span className="text-ink/50">第 {b.index + 1} 空</span>
                      <span className="text-ink/70">试答「{b.userAnswer || '（空）'}」</span>
                      <span className="text-ink/40">应为 {blanks[b.index] || '—'}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* 大题明细：matched / missed 是关键词文本数组，权重不随响应返回 */}
              {isEssayDetail(preview.detail) && (
                <div className="mt-2 space-y-1.5">
                  {preview.detail.message && <p className="text-xs text-ink/60">{preview.detail.message}</p>}
                  {preview.detail.totalWeight != null && (
                    <p className="text-xs text-ink/50">
                      命中权重 {preview.detail.hitWeight ?? 0} / {preview.detail.totalWeight}
                     {' '}阈值 {preview.detail.passRatio}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-1">
                    {preview.detail.matched?.map((text, i) => (
                      <span key={`m${i}`} className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">
                        ✓ {text}
                      </span>
                    ))}
                    {preview.detail.missed?.map((text, i) => (
                      <span key={`x${i}`} className="text-[11px] px-1.5 py-0.5 rounded bg-red-100 text-red-600">
                        ✗ {text}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 底部固定操作条 */}
      <div className="fixed bottom-0 left-0 right-0 bg-white border-t border-line px-4 py-3 flex gap-2 z-30">
        <Button variant="outline" className="flex-1" onClick={() => navigate('/admin/questions')} disabled={saving}>
          取消
        </Button>
        <Button className="flex-1" onClick={handleSave} disabled={saving}>
          {saving ? '保存中...' : isNew ? '创建题目' : '保存修改'}
        </Button>
      </div>
    </div>
  );
}

// ============================================================
// 子组件
// ============================================================

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1.5">
        <label className="text-xs font-medium text-ink/60">{label}</label>
        {hint && <span className="text-[11px] text-ink/30">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function OptionsEditor({
  options, setOptions, multiple, answer, setAnswer, locked,
}: {
  options: OptionRow[];
  setOptions: (v: OptionRow[]) => void;
  multiple: boolean;
  answer: string[];
  setAnswer: (v: string[]) => void;
  locked: boolean;
}) {
  const toggle = (label: string) => {
    const L = label.trim().toUpperCase();
    if (multiple) {
      setAnswer(answer.includes(L) ? answer.filter(a => a !== L) : [...answer, L].sort());
    } else {
      setAnswer([L]);
    }
  };

  return (
    <Field label={`选项（勾选即为正确答案${multiple ? '，多选至少 2 项' : ''}）`}>
      <div className="space-y-2">
        {options.map((o, i) => {
          const L = o.label.trim().toUpperCase();
          const checked = answer.includes(L);
          return (
            <div key={i} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => toggle(o.label)}
                className={`w-6 h-6 shrink-0 flex items-center justify-center text-xs font-medium transition-colors ${
                  multiple ? 'rounded' : 'rounded-full'
                } ${checked ? 'bg-emerald-500 text-white' : 'bg-mist text-ink/40 hover:bg-emerald-50'}`}
                aria-label={`标记 ${o.label} 为正确答案`}
              >
                {checked ? '✓' : ''}
              </button>
              <Input
                value={o.label}
                onChange={(e) => setOptions(options.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
                className="w-14 shrink-0 text-center"
                maxLength={8}
                disabled={locked}
              />
              <Input
                value={o.content}
                onChange={(e) => setOptions(options.map((x, j) => j === i ? { ...x, content: e.target.value } : x))}
                placeholder={`选项 ${o.label} 的内容`}
                maxLength={1000}
                className="flex-1"
              />
              {!locked && options.length > 2 && (
                <button
                  type="button"
                  onClick={() => {
                    setOptions(options.filter((_, j) => j !== i));
                    setAnswer(answer.filter(a => a !== L));
                  }}
                  className="text-ink/30 hover:text-red-500 px-1 shrink-0"
                  aria-label="删除选项"
                >
                  ✕
                </button>
              )}
            </div>
          );
        })}
        {!locked && options.length < 10 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const nextLabel = String.fromCharCode(65 + options.length); // A,B,C...
              setOptions([...options, { label: nextLabel, content: '' }]);
            }}
          >
            + 添加选项
          </Button>
        )}
      </div>
    </Field>
  );
}

function BlanksEditor({ blanks, setBlanks }: { blanks: string[]; setBlanks: (v: string[]) => void }) {
  return (
    <Field label="每空的可接受答案（多个同义答案用 / 分隔，命中任一即算对）">
      <div className="space-y-2">
        {blanks.map((b, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-8 shrink-0 text-xs text-ink/40 text-center">第{i + 1}空</span>
            <Input
              value={b}
              onChange={(e) => setBlanks(blanks.map((x, j) => j === i ? e.target.value : x))}
              placeholder="如：升力 / 举力"
              className="flex-1"
            />
            {blanks.length > 1 && (
              <button
                type="button"
                onClick={() => setBlanks(blanks.filter((_, j) => j !== i))}
                className="text-ink/30 hover:text-red-500 px-1 shrink-0"
                aria-label="删除该空"
              >
                ✕
              </button>
            )}
          </div>
        ))}
        {blanks.length < 20 && (
          <Button type="button" size="sm" variant="outline" onClick={() => setBlanks([...blanks, ''])}>
            + 添加一个空
          </Button>
        )}
      </div>
    </Field>
  );
}

function EssayEditor({
  essayRef, setEssayRef, keywords, setKeywords, passRatio, setPassRatio,
}: {
  essayRef: string;
  setEssayRef: (v: string) => void;
  keywords: KeywordRow[];
  setKeywords: (v: KeywordRow[]) => void;
  passRatio: string;
  setPassRatio: (v: string) => void;
}) {
  const totalWeight = keywords.reduce((s, k) => s + (k.text.trim() ? (Number(k.weight) > 0 ? Number(k.weight) : 1) : 0), 0);
  return (
    <>
      <Field label="参考答案" hint={`${essayRef.length} / 5000`}>
        <Textarea
          value={essayRef}
          onChange={(e) => setEssayRef(e.target.value)}
          maxLength={5000}
          rows={4}
          placeholder="写出标准的完整答案，作答后展示给学习者对照..."
        />
      </Field>

      <Field
        label="评分关键词（加权命中制）"
        hint={totalWeight > 0 ? `总权重 ${totalWeight}` : undefined}
      >
        <p className="text-[11px] text-ink/40 mb-2 leading-snug">
          自动判分只看关键词是否出现。同义写法填在「别名」里用 / 分隔；
          权重越高该要点越重要。命中权重占比 ≥ 通过阈值即判正确，否则给部分分。
        </p>
        <div className="space-y-2">
          {keywords.map((k, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input
                value={k.text}
                onChange={(e) => setKeywords(keywords.map((x, j) => j === i ? { ...x, text: e.target.value } : x))}
                placeholder="要点，如：迎角"
                className="flex-1"
              />
              <Input
                value={k.aliases}
                onChange={(e) => setKeywords(keywords.map((x, j) => j === i ? { ...x, aliases: e.target.value } : x))}
                placeholder="别名：攻角 / AOA"
                className="flex-1"
              />
              <Input
                type="number"
                min={0.1}
                step="0.5"
                value={k.weight}
                onChange={(e) => setKeywords(keywords.map((x, j) => j === i ? { ...x, weight: Number(e.target.value) } : x))}
                className="w-16 shrink-0"
                aria-label="权重"
              />
              {keywords.length > 1 && (
                <button
                  type="button"
                  onClick={() => setKeywords(keywords.filter((_, j) => j !== i))}
                  className="text-ink/30 hover:text-red-500 px-1 shrink-0"
                  aria-label="删除关键词"
                >
                  ✕
                </button>
              )}
            </div>
          ))}
          {keywords.length < 50 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setKeywords([...keywords, { text: '', aliases: '', weight: 1 }])}
            >
              + 添加关键词
            </Button>
          )}
        </div>
      </Field>

      <Field label="通过阈值 passRatio" hint="(0, 1]，默认 0.6">
        <Input
          type="number"
          min={0.1}
          max={1}
          step="0.05"
          value={passRatio}
          onChange={(e) => setPassRatio(e.target.value)}
          className="w-28"
        />
      </Field>
    </>
  );
}
