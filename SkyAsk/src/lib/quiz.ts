/**
 * 刷题共享工具：选项打乱 + 答案归一化/判分。
 *
 * 打乱采用「打乱行顺序、保留 label→content 绑定」的方式——
 * 每个选项的 label 始终跟着它的 content，因此 correctAnswer 的 label 不变，
 * 本地判分与后端按 label 判分均不受影响。
 */

/** 打乱选项行顺序（保留每个选项的 label 与其 content 的绑定） */
export function shuffleOptions<T extends { id: number }>(options: T[]): T[] {
  const arr = [...options];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** 是否启用打乱选项（localStorage `shuffle_options`，默认开启） */
export function isShuffleEnabled(): boolean {
  try {
    return localStorage.getItem('shuffle_options') !== 'false';
  } catch {
    return true;
  }
}

/**
 * 按题型将用户选择编码为统一存储/提交字符串。
 * - single/judge：单个 label（转大写）
 * - multiple：所选 label 去重排序后拼接（如 "AC"）
 * - fill：单空为纯文本；多空为 JSON 数组字符串（见 encodeFillAnswer）
 * - essay：整段文本原样保留（大小写/换行都可能是答题内容的一部分）
 *
 * ❌ 旧实现：只认 fill，essay 会走到最后一行被 toUpperCase() —— 中文没事，
 *    但英文术语/公式会被强制大写，且 trim 掉了段落结构。
 */
export function formatAnswer(type: string, selected: string[]): string {
  const t = type || 'single';
  // if (t === 'fill') return (selected[0] || '').trim();
  if (t === 'fill') return encodeFillAnswer(selected);
  if (t === 'essay') return selected[0] || '';
  if (t === 'multiple') {
    return [...new Set(selected.map(s => s.trim().toUpperCase()).filter(Boolean))].sort().join('');
  }
  return (selected[0] || '').trim().toUpperCase();
}

/**
 * 填空题答案编码 —— 与后端 utils/scoring.js parseFillUserAnswer 的口径对齐。
 *
 * 后端约定：
 *   - 以 '[' 开头且能 JSON.parse 成数组 → 按多空逐空判分
 *   - 否则整体视为单空
 *
 * 因此单空场景必须提交裸字符串，不能提交 ["答案"]，
 * 否则用户输入以 '[' 开头的内容（如数学区间 "[0,1]"）会被误当成多空数组。
 */
export function encodeFillAnswer(blanks: string[]): string {
  const arr = (blanks || []).map(b => (b == null ? '' : String(b)));
  if (arr.length <= 1) {
    const only = (arr[0] || '').trim();
    // ❌ 旧注释断言有误：「解析失败会安全回落成纯文本，故无需转义」。
    //    真正会出事的恰恰是解析**成功**的情形 —— "[0,1]" 能被 JSON.parse 成
    //    [0,1]，旧版 scoring.js 会当成两个空，取首元素 "0" 去比对，答对判错。
    // ✅ 现已在后端 utils/scoring.js#parseFillUserAnswer 加入空位数判据：
    //    单空一律按纯文本，绝不 JSON 拆分。因此这里继续提交裸字符串是安全的，
    //    且必须继续提交裸字符串（不能改成 ["x"]），否则会破坏该口径闭环。
    return only;
  }
  return JSON.stringify(arr.map(b => b.trim()));
}

/**
 * 填空题答案解码 —— 把存储值还原成 N 个输入框的初始值。
 * @param stored   已提交/已保存的答案字符串
 * @param blankCount 期望空位数（来自 question.blankCount），用于补齐数组长度
 */
export function decodeFillAnswer(stored: string | null | undefined, blankCount?: number | null): string[] {
  const n = Math.max(1, Number(blankCount) || 1);
  const raw = stored == null ? '' : String(stored);
  const trimmed = raw.trim();
  let arr: string[];
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      arr = Array.isArray(parsed) ? parsed.map(x => (x == null ? '' : String(x))) : [raw];
    } catch {
      arr = [raw];
    }
  } else {
    arr = [raw];
  }
  // 按 blankCount 补齐/截断，保证输入框数量与后端空位数一致
  const out = new Array(n).fill('');
  for (let i = 0; i < n; i++) out[i] = arr[i] ?? '';
  return out;
}

/**
 * 填空题标准答案的展示化 —— 把 [["伯努利"],["升力","举力"]] 渲染成
 * "① 伯努利 ② 升力 / 举力"，而不是把 JSON 原文糊到用户脸上。
 *
 * ❌ 旧实现：详情页直接 `正确答案：{revealedAnswer}`，多空题会显示
 *    `正确答案：[["伯努利"],["升力","举力"]]`。
 */
export function formatFillCorrectAnswer(correctAnswer: string | null | undefined): string {
  const raw = correctAnswer == null ? '' : String(correctAnswer);
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[')) return raw;
  try {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) return raw;
    const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
    const parts = parsed.map((blank: any, i: number) => {
      const accepts = Array.isArray(blank) ? blank.map(String) : [String(blank)];
      const mark = parsed.length > 1 ? `${CIRCLED[i] || `(${i + 1})`} ` : '';
      return `${mark}${accepts.join(' / ')}`;
    });
    return parts.join('　');
  } catch {
    return raw;
  }
}

/**
 * 按题型归一化答案。
 *
 * ⚠️ W1-3 之后本函数不再用于判分，仅保留给 isOptionSelected 做选中态比对。
 *    多选归一化口径已同步后端 server/utils/scoring.js：剔除一切非字母数字字符，
 *    使 "A,B" / "A、B" / "AB" 等价（旧实现只去空白，逗号顿号会参与排序）。
 */
export function normalizeAnswer(type: string, answer: string): string {
  const t = type || 'single';
  const s = (answer || '').trim();
  // if (t === 'multiple') return s.toUpperCase().replace(/\s+/g, '').split('').sort().join('');
  if (t === 'multiple') {
    return s.toUpperCase().replace(/[^0-9A-Z\u4E00-\u9FA5]/g, '').split('').sort().join('');
  }
  // if (t === 'fill') return s.toUpperCase().replace(/\s+/g, ' ');
  // essay 与 fill 同口径（后端 scoring.js 也是两者共用一个分支）
  if (t === 'fill' || t === 'essay') return s.toUpperCase().replace(/\s+/g, ' ');
  return s.toUpperCase();
}

/**
 * @deprecated 🔴 W1-3 起禁止使用 —— 判分权威已收归后端。
 *
 * 客户端判分的前提是后端必须把 correct_answer 下发到端上，
 * 而任何下发到端上的答案都能在 DevTools / 抓包里直接读到，
 * 判分结果也可被随意篡改。现在 GET /questions/:id 在未作答前
 * 不再返回 correct_answer，本函数已无有效输入。
 *
 * 正确做法：调用 questionService.answer()，消费后端返回的 isCorrect。
 * 保留函数体仅为避免破坏潜在的外部引用，当前项目内已无调用方。
 */
export function isAnswerCorrect(type: string, userAnswer: string, correctAnswer: string): boolean {
  return normalizeAnswer(type, userAnswer) === normalizeAnswer(type, correctAnswer);
}

/** 从存储的答案还原当前选中集合（用于多选题回显/切换） */
export function selectionFromStored(type: string, stored: string | undefined): Set<string> {
  // if (type === 'fill') return new Set(stored && stored.length ? [stored] : []);
  // essay 与 fill 一样是自由文本，不能按字符拆成"选中集合"
  if (type === 'fill' || type === 'essay') return new Set(stored && stored.length ? [stored] : []);
  return new Set((stored || '').split('').filter(Boolean));
}

/**
 * 该题型是否为「从选项中选择」。
 * ❌ 旧实现 `type !== 'fill'` —— essay 会被判定成选择题，
 *    详情页/考试页于是去渲染 question.options（空数组），最终什么都渲染不出来。
 */
export function isChoiceType(type: string): boolean {
  // return type !== 'fill';
  return type !== 'fill' && type !== 'essay';
}

/** 从选项列表中判断某 label 是否选中（单选用） */
export function isOptionSelected(type: string, stored: string | undefined, label: string): boolean {
  if (type === 'multiple') return selectionFromStored(type, stored).has(label);
  return normalizeAnswer(type, stored || '') === normalizeAnswer(type, label);
}
