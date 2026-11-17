/**
 * 批量导入 —— 粘贴 / 上传 JSON 数组，一次最多 500 条。
 *
 * 🔴 后端 POST /api/admin/questions/bulk 是事务化的：任意一条不合法则整批回滚。
 *    所以这里先在本地做一遍结构预检并逐条列出问题，让管理员一次改完，
 *    而不是提交 → 报错 → 改一条 → 再提交的循环。
 *
 * 本地预检只覆盖能静态判断的规则（题型合法、题干非空、选项与答案一致性、
 * 填空 JSON 结构、大题 rubric 结构），跨表的校验（知识点是否存在）仍以后端为准。
 */
import { useState, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { adminService } from '@/lib/services';
import { isValidType, hasOptions, typeLabel, MULTIPLE, SINGLE, JUDGE, FILL, ESSAY } from '@/lib/questionTypes';
import { useToast } from '@/hooks/useToast';
import type { AdminQuestionPayload } from '@/lib/types';

const SAMPLE = `[
  {
    "questionType": "single",
    "stem": "飞机产生升力的主要原理是？",
    "difficulty": 2,
    "correctAnswer": "B",
    "explanation": "机翼上下表面流速差导致压力差。",
    "options": [
      { "label": "A", "content": "发动机推力直接向上" },
      { "label": "B", "content": "机翼上下表面压力差" },
      { "label": "C", "content": "空气浮力" },
      { "label": "D", "content": "地面效应" }
    ]
  },
  {
    "questionType": "fill",
    "stem": "机翼上下表面产生压力差的定律称为____定律，由此产生的向上的力称为____。",
    "correctAnswer": "[[\\"伯努利\\"],[\\"升力\\",\\"举力\\"]]",
    "blankCount": 2,
    "score": 2
  },
  {
    "questionType": "essay",
    "stem": "简述失速的成因与改出方法。",
    "correctAnswer": "迎角超过临界迎角后气流分离，升力骤降。改出方法是减小迎角、增加速度。",
    "score": 5,
    "scoringRubric": "{\\"keywords\\":[{\\"text\\":\\"迎角\\",\\"aliases\\":[\\"攻角\\"],\\"weight\\":2},{\\"text\\":\\"临界\\",\\"weight\\":1},{\\"text\\":\\"气流分离\\",\\"weight\\":1}],\\"passRatio\\":0.6}"
  }
]`;

interface RowIssue { index: number; msg: string }

/** 与后端 validateQuestionPayload 同规则的本地预检（只覆盖可静态判断的部分） */
function precheck(items: any[]): RowIssue[] {
  const issues: RowIssue[] = [];
  items.forEach((raw, i) => {
    const push = (msg: string) => issues.push({ index: i, msg });
    if (!raw || typeof raw !== 'object') { push('不是对象'); return; }
    // 兼容两种写法：驼峰（前端习惯）与蛇形（直接抄后端文档）
    const type = raw.questionType ?? raw.question_type;
    const stem = raw.stem;
    const ca = raw.correctAnswer ?? raw.correct_answer;
    const opts = raw.options;

    if (!isValidType(type)) { push(`题型 "${type ?? '缺失'}" 不合法`); return; }
    if (!stem || !String(stem).trim()) push('题干为空');
    else if (String(stem).trim().length > 2000) push('题干超过 2000 字');

    const caStr = Array.isArray(ca) ? JSON.stringify(ca) : String(ca ?? '').trim();
    if (!caStr) push('正确答案为空');

    if (hasOptions(type)) {
      if (!Array.isArray(opts)) { push(`${typeLabel(type)}题缺少 options`); return; }
      const valid = opts.filter((o: any) => o && String(o.label ?? '').trim() && String(o.content ?? '').trim());
      if (valid.length < 2) push(`${typeLabel(type)}题至少需要 2 个有效选项`);
      if (valid.length > 10) push('选项超过 10 个');
      const labels = valid.map((o: any) => String(o.label).trim().toUpperCase());
      if (new Set(labels).size !== labels.length) push('选项标签重复');
      const ansLabels = caStr.toUpperCase().replace(/[^0-9A-Z\u4E00-\u9FA5]/g, '').split('');
      const unknown = ansLabels.filter((a: string) => !labels.includes(a));
      if (unknown.length) push(`正确答案 ${unknown.join(',')} 不在选项标签 [${labels.join(',')}] 中`);
      if ((type === SINGLE || type === JUDGE) && ansLabels.length !== 1) push(`${typeLabel(type)}题的答案只能有 1 个选项`);
      if (type === MULTIPLE && ansLabels.length < 2) push('多选题的答案至少需要 2 个选项');
    }

    if (type === FILL && caStr.startsWith('[')) {
      try {
        const arr = JSON.parse(caStr);
        if (!Array.isArray(arr)) push('填空答案 JSON 必须是数组');
        else {
          if (arr.length === 0) push('填空题至少需要 1 个空');
          if (arr.length > 20) push('填空题空位超过 20 个');
          const bc = Number(raw.blankCount ?? raw.blank_count);
          if (Number.isFinite(bc) && bc > 0 && bc !== arr.length) {
            push(`blankCount(${bc}) 与答案空位数(${arr.length}) 不一致`);
          }
          arr.forEach((item: any, k: number) => {
            const accepts = Array.isArray(item) ? item : [item];
            if (!accepts.some((x: any) => String(x ?? '').trim())) push(`第 ${k + 1} 个空的答案为空`);
          });
        }
      } catch {
        push('填空答案不是合法 JSON，应形如 [["伯努利"],["升力","举力"]]');
      }
    }

    if (type === ESSAY) {
      const rubric = raw.scoringRubric ?? raw.scoring_rubric;
      if (rubric != null && rubric !== '') {
        let obj: any = rubric;
        if (typeof obj === 'string') {
          try { obj = JSON.parse(obj); } catch { push('评分标准不是合法 JSON'); return; }
        }
        if (!obj || typeof obj !== 'object') push('评分标准必须是对象');
        else if (!Array.isArray(obj.keywords) || obj.keywords.length === 0) push('评分标准至少需要 1 个关键词');
        else if (obj.keywords.length > 50) push('关键词超过 50 个');
        else if (obj.passRatio !== undefined) {
          const pr = Number(obj.passRatio);
          if (!Number.isFinite(pr) || pr <= 0 || pr > 1) push('passRatio 必须在 (0, 1] 区间');
        }
      } else {
        // 不是硬错误，但会导致该题永远走人工复核，值得提醒
        push('未配置评分标准，导入后该题只能人工评阅（非阻断）');
      }
    }
  });
  return issues;
}

/** 把蛇形写法统一成 adminService 期待的驼峰入参 */
function normalizeItem(raw: any): AdminQuestionPayload {
  const ca = raw.correctAnswer ?? raw.correct_answer;

  // ⚠️ rubric 允许写成对象或 JSON 字符串，统一序列化成字符串再提交。
  //    这里必须先取值再判空 —— `a ?? b == null ? x : y` 的优先级是
  //    `a ?? ((b == null) ? x : y)`，会得到完全不同的结果。
  const rawRubric = raw.scoringRubric ?? raw.scoring_rubric ?? null;
  const scoringRubric =
    rawRubric == null || rawRubric === ''
      ? null
      : typeof rawRubric === 'string'
        ? rawRubric
        : JSON.stringify(rawRubric);

  return {
    stem: String(raw.stem ?? '').trim(),
    questionType: raw.questionType ?? raw.question_type,
    difficulty: raw.difficulty != null ? Number(raw.difficulty) : undefined,
    correctAnswer: Array.isArray(ca) ? JSON.stringify(ca) : String(ca ?? ''),
    explanation: raw.explanation ?? undefined,
    knowledgePointId: raw.knowledgePointId ?? raw.knowledge_point_id ?? null,
    score: raw.score != null ? Number(raw.score) : undefined,
    blankCount: raw.blankCount ?? raw.blank_count ?? undefined,
    scoringRubric,
    options: Array.isArray(raw.options)
      ? raw.options.map((o: any) => ({ label: String(o.label ?? '').trim(), content: String(o.content ?? '').trim() }))
      : undefined,
  };
}

export default function AdminImportPage() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState('');
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const parsed = useMemo(() => {
    const t = text.trim();
    if (!t) return { items: null as any[] | null, parseError: null as string | null };
    try {
      const v = JSON.parse(t);
      if (!Array.isArray(v)) return { items: null, parseError: '顶层必须是数组 []' };
      if (v.length === 0) return { items: null, parseError: '数组为空' };
      if (v.length > 500) return { items: null, parseError: `一次最多 500 条，当前 ${v.length} 条` };
      return { items: v, parseError: null };
    } catch (e: any) {
      return { items: null, parseError: `JSON 解析失败：${e.message}` };
    }
  }, [text]);

  const issues = useMemo(() => (parsed.items ? precheck(parsed.items) : []), [parsed.items]);
  // "非阻断"提示不计入阻断项
  const blocking = issues.filter(i => !i.msg.includes('非阻断'));
  const canImport = !!parsed.items && blocking.length === 0 && !importing;

  const handleFile = (f: File) => {
    const reader = new FileReader();
    reader.onload = () => setText(String(reader.result || ''));
    reader.onerror = () => toast('文件读取失败', 'error');
    reader.readAsText(f, 'utf-8');
  };

  const handleImport = async () => {
    if (!parsed.items) return;
    setImporting(true);
    setResult(null);
    try {
      const res = await adminService.bulkImport(parsed.items.map(normalizeItem));
      const n = Number(res?.inserted) || parsed.items.length;
      setResult(`成功导入 ${n} 条`);
      toast(`成功导入 ${n} 条`, 'success');
    } catch (err: any) {
      // 后端事务化，失败即全量回滚，这里如实告知
      setResult(`导入失败（整批已回滚）：${err.message || '未知错误'}`);
      toast(err.message || '导入失败', 'error');
    }
    setImporting(false);
  };

  return (
    <div className="p-4 space-y-3 pb-10">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold">批量导入</h2>
        <Button size="sm" variant="ghost" onClick={() => navigate('/admin/questions')}>返回列表</Button>
      </div>

      <Card className="rounded-xl">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>选择 JSON 文件</Button>
            <Button size="sm" variant="ghost" onClick={() => setText(SAMPLE)}>填入示例</Button>
            <Button size="sm" variant="ghost" onClick={() => { setText(''); setResult(null); }}>清空</Button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ''; }}
            />
          </div>

          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={14}
            placeholder="粘贴题目 JSON 数组，或点上方「填入示例」查看格式..."
            className="font-mono text-xs"
          />

          <div className="flex items-center justify-between text-xs">
            <span className="text-ink/40">
              {parsed.items ? `已解析 ${parsed.items.length} 条` : text.trim() ? '未通过解析' : '等待输入'}
            </span>
            <span className="text-ink/30">单次上限 500 条 · 事务化导入，一条不合法则整批回滚</span>
          </div>
        </CardContent>
      </Card>

      {parsed.parseError && (
        <Card className="rounded-xl border-red-200">
          <CardContent className="p-3">
            <p className="text-sm text-red-600">{parsed.parseError}</p>
          </CardContent>
        </Card>
      )}

      {parsed.items && (
        <Card className="rounded-xl">
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-sm font-medium">预检结果</h3>
              {blocking.length === 0 ? (
                <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-600">可以导入</span>
              ) : (
                <span className="text-xs px-2 py-0.5 rounded-full bg-red-50 text-red-600">{blocking.length} 处阻断</span>
              )}
            </div>
            {issues.length === 0 ? (
              <p className="text-xs text-ink/40">全部 {parsed.items.length} 条通过本地预检。</p>
            ) : (
              <div className="space-y-1 max-h-64 overflow-y-auto">
                {issues.map((it, i) => {
                  const warn = it.msg.includes('非阻断');
                  return (
                    <div
                      key={i}
                      className={`text-xs px-2 py-1.5 rounded flex gap-2 ${
                        warn ? 'bg-amber-50 text-amber-800' : 'bg-red-50 text-red-700'
                      }`}
                    >
                      <span className="shrink-0 tabular-nums opacity-60">第 {it.index + 1} 条</span>
                      <span>{it.msg}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {result && (
        <Card className={`rounded-xl ${result.startsWith('成功') ? 'border-emerald-200' : 'border-red-200'}`}>
          <CardContent className="p-3">
            <p className={`text-sm ${result.startsWith('成功') ? 'text-emerald-700' : 'text-red-600'}`}>{result}</p>
            {result.startsWith('成功') && (
              <Button size="sm" variant="outline" className="mt-2" onClick={() => navigate('/admin/questions')}>
                去题库查看
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      <Button className="w-full" onClick={handleImport} disabled={!canImport}>
        {importing ? '导入中...' : `导入${parsed.items ? ` ${parsed.items.length} 条` : ''}`}
      </Button>
    </div>
  );
}
