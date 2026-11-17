import { PracticeError } from './practice.js';

const normalize = s => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

export function validateQuestion(raw, sources, type) {
  const fail = message => { throw new PracticeError(`生成内容未通过资料校验：${message}`, 502); };
  if (!raw || raw.type !== type || typeof raw.stem !== 'string' || raw.stem.length < 8 || raw.stem.length > 1500) fail('题干或题型不合法');
  if (!Array.isArray(raw.citations) || !raw.citations.length || raw.citations.length > 5) fail('缺少出处');
  for (const c of raw.citations) {
    const p = sources.find(p => p.id === c?.source_id);
    if (!c || !p || typeof c.quote !== 'string' || normalize(c.quote).length < 8 || !normalize(p.text).includes(normalize(c.quote))) fail('引用不属于检索到的原文');
  }
  if (typeof raw.reference_answer !== 'string' || !raw.reference_answer.trim() || raw.reference_answer.length > 3000) fail('参考答案缺失');
  if (!Array.isArray(raw.hints) || raw.hints.length !== 3 || raw.hints.some(h => typeof h !== 'string' || h.length > 300)) fail('需要三级提示');
  if (typeof raw.explanation !== 'string' || raw.explanation.length > 3000) fail('解析缺失');
  if (!Array.isArray(raw.options)) fail('选项格式错误');
  if (['single', 'multiple'].includes(type)) {
    if (raw.options.length < 2 || raw.options.length > 8 || raw.options.some((o, i) => o?.label !== 'ABCDEFGH'[i] || typeof o.text !== 'string' || !o.text.trim())) fail('选项无效');
    if (!Array.isArray(raw.answer) || !raw.answer.length || new Set(raw.answer).size !== raw.answer.length || raw.answer.some(a => !raw.options.some(o => o.label === a)) || (type === 'single' && raw.answer.length !== 1)) fail('正确选项无效');
  } else if (type === 'judge') {
    if (typeof raw.answer !== 'boolean' || raw.options.length) fail('判断题答案须为布尔值');
  } else if (type === 'numeric') {
    if (!Number.isFinite(raw.answer) || !Number.isFinite(raw.tolerance) || raw.tolerance < 0 || raw.tolerance > Math.max(1, Math.abs(raw.answer)) * 0.05 || typeof raw.unit !== 'string' || !raw.unit.trim()) fail('数值或单位/误差不合法');
  } else if (type === 'fill') {
    if (!Array.isArray(raw.accepted_answers) || !raw.accepted_answers.length || raw.accepted_answers.some(a => typeof a !== 'string' || !a.trim() || a.length > 200)) fail('填空参考答案缺失');
  } else if (type === 'short_answer') {
    if (!Array.isArray(raw.rubric) || raw.rubric.length < 2 || raw.rubric.length > 8) fail('简答题需要2至8条评分要点');
    for (const [i, r] of raw.rubric.entries()) {
      if (r?.id !== `r${i + 1}` || typeof r.criterion !== 'string' || !r.criterion.trim() || !Number.isInteger(r.points) || r.points < 1 || r.points > 10 || !raw.citations.some(c => c.source_id === r.source_id)) fail('评分要点必须关联真实出处');
    }
  }
  return { ...raw, sources: raw.citations.map(c => { const p = sources.find(p => p.id === c.source_id); return { ...c, file: p.file, locator: p.locator, locator_type: p.locator_type, sha256: p.sha256, extraction: p.extraction || 'text' }; }) };
}

export function objectiveGrade(question, answer) {
  // Strip explicit submission labels only for comparison; callers retain raw
  // student text and the first-answer snapshot unchanged.
  const payload = answer.trim().replace(/^(?:提交答案|我的答案|回答)[:：]\s*/u, '');
  const text = normalize(payload);
  if (['single', 'multiple'].includes(question.type)) {
    const letters = text.replace(/^(答案是|答案|选择|选|我选)[:：]?/, '').replace(/[、,，;；\s]/g, '').toUpperCase();
    if (!/^[A-H]+$/.test(letters) || new Set(letters).size !== letters.length || [...letters].some(a => !question.options.some(o => o.label === a)) || (question.type === 'single' && letters.length !== 1)) throw new PracticeError('请提交选项字母；多选可写A、C。解释可放在reason字段中。');
    return [...letters].sort().join('') === [...question.answer].sort().join('');
  }
  if (question.type === 'judge') {
    const positive = ['正确', '对', '是', 'true', '√', 't'], negative = ['错误', '错', '否', 'false', '×', 'f'];
    if (![...positive, ...negative].includes(text)) throw new PracticeError('判断题请回答正确/错误或对/错。');
    return positive.includes(text) === question.answer;
  }
  if (question.type === 'fill') return question.accepted_answers.some(a => normalize(a) === text);
  if (question.type === 'numeric') {
    const match = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(.*)$/i.exec(payload.normalize('NFKC'));
    if (!match || !Number.isFinite(Number(match[1]))) throw new PracticeError('请提交有限数值，可附题目要求的单位；列式放入reason。');
    const unit = normalize(match[2]);
    if (unit && unit !== normalize(question.unit) && !(question.unit === '1' && ['无', '无量纲'].includes(unit))) throw new PracticeError(`本题要求单位${question.unit}，请先换算再提交。`);
    return Math.abs(Number(match[1]) - question.answer) <= question.tolerance + Number.EPSILON * Math.max(1, Math.abs(question.answer)) * 8;
  }
  throw new PracticeError('简答题需要语义评价。');
}
