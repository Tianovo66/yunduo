/**
 * 判分单一权威（Single Source of Truth）
 *
 * 🔴 全系统唯一的判分实现。Web / Flutter / 后端各处都必须消费本模块产出的
 *    is_correct，客户端不得再自行比对答案 —— 客户端判分意味着答案必须下发到端上，
 *    等于把正确答案交给了可被篡改的环境。
 *
 * 归一化规则：
 *  - multiple（多选）：剔除一切分隔符后按字符集合归一（忽略顺序），"A,C" 与 "CA" 等价
 *  - fill（填空）：大小写不敏感、全角标点归一、连续空白合并；支持多空与每空多个可接受答案
 *  - essay（大题）：关键词加权命中制，命中权重占比达 passRatio 即判通过
 *  - single / judge：去首尾空白后转大写
 */

const { MULTIPLE, FILL, ESSAY, TYPE_META } = require('../constants/questionTypes');

// ============================================================
// 基础归一化
// ============================================================

/**
 * 全角字符与常见中文标点归一为半角，降低填空/大题的误判率。
 * 例："迎　角，10°" -> "迎 角,10°"
 */
function toHalfWidth(s) {
  return String(s)
    // 全角空格
    .replace(/\u3000/g, ' ')
    // 全角 ASCII（！-～ 区间）整体平移到半角
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    // 中文标点 -> 半角等价物
    .replace(/[，、]/g, ',')
    .replace(/[。]/g, '.')
    .replace(/[；]/g, ';')
    .replace(/[：]/g, ':')
    .replace(/[""]/g, '"')
    .replace(/['']/g, "'");
}

function normalizeAnswer(questionType, answer) {
  const s = String(answer == null ? '' : answer).trim();
  if (questionType === MULTIPLE) {
    // ❌ 旧实现：只去空白，没有剔除分隔符 —— 客户端提交 "A,B,C" / "A、B" / "A|B"
    //    会被 split('') 拆出逗号顿号本身参与排序，导致与库里的 "ABC" 永不相等，
    //    多选题一律被误判为错。
    // return s.toUpperCase().replace(/\s+/g, '').split('').sort().join('');
    //
    // ✅ 新实现：先剔除一切非字母数字字符（空白、, 、 ; / | 等常见分隔符），
    //    再按字符集合归一，保证 "A,B,C" / "C A B" / "BCA" / "ABC" 全部等价。
    return s
      .toUpperCase()
      .replace(/[^0-9A-Z\u4E00-\u9FA5]/g, '')
      .split('')
      .sort()
      .join('');
  }
  if (questionType === FILL || questionType === ESSAY) {
    // ❌ 旧实现：仅 toUpperCase + 空白合并，全角逗号/中文引号会导致等价答案判错
    // return s.toUpperCase().replace(/\s+/g, ' ');
    // ✅ 新实现：先做全角/中文标点归一，再合并空白
    return toHalfWidth(s).toUpperCase().replace(/\s+/g, ' ').trim();
  }
  return s.toUpperCase();
}

// ============================================================
// 填空题：多空 + 每空多个可接受答案
// ============================================================

/**
 * 解析填空题的标准答案。
 *
 * 支持三种存储格式（按优先级尝试）：
 *   1. JSON 数组，元素为字符串        -> ["伯努利", "升力"]         每空一个标准答案
 *   2. JSON 数组，元素为字符串数组    -> [["伯努利"], ["升力","举力"]] 每空多个可接受答案
 *   3. 纯文本（兜底，向后兼容存量数据）-> "伯努利"                    视为单空
 *
 * @returns {string[][]} 二维数组：blanks[i] 是第 i 空的全部可接受答案
 */
function parseFillAnswer(correctAnswer) {
  const raw = correctAnswer == null ? '' : String(correctAnswer);
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.map((blank) => {
          if (Array.isArray(blank)) return blank.map((x) => String(x));
          return [String(blank)];
        });
      }
    } catch {
      // JSON 解析失败则落到纯文本分支，不抛错（避免脏数据导致整个接口 500）
    }
  }
  return [[raw]];
}

/**
 * 解析用户提交的填空答案。
 * 客户端可提交 JSON 数组（多空）或纯字符串（单空）。
 *
 * 🔴 已知误判修复（单空 × 合法 JSON 数组文本）：
 *    旧实现只看"是否以 '[' 开头且能 JSON.parse 成数组"，不看题目到底有几个空。
 *    于是单空题里凡是答案本身长得像数组的内容都会被拆开：
 *      标准答案 [["[0,1]"]]（1 空，答案是数学区间 "[0,1]"）
 *      学生作答 "[0,1]"  → JSON.parse 成功 → ["0","1"] → 取第 0 个 "0"
 *      → 与 "[0,1]" 不等 → 判错。答对被判成答错。
 *    反倒是 "[abc" 这种非法 JSON 因为 parse 失败走了纯文本分支，判对了。
 *    典型受害场景：数学区间 [0,1]、集合 [1,2,3]、坐标 [x,y]、数组下标写法。
 *
 *    修复口径：把"期望空位数"传进来做判据。
 *      expectedBlanks <= 1 → 单空，一律按纯文本，绝不做 JSON 拆分。
 *        （与前端 quiz.ts#encodeFillAnswer 的约定闭环：单空只提交裸字符串，
 *          永远不会提交 ["x"]，所以这里放弃解析不会误伤任何合规客户端。）
 *      expectedBlanks >= 2 → 多空，维持原有 JSON 数组解析。
 *      expectedBlanks 缺省/非数 → 维持旧行为，保证既有调用方与测试不被破坏。
 *
 * @param {*} userAnswer         用户提交的原始答案
 * @param {number} [expectedBlanks] 题目的空位数，来自 parseFillAnswer(correctAnswer).length
 * @returns {string[]}
 */
// ❌ 旧实现（单空题会把 "[0,1]" 误拆成两空）
// function parseFillUserAnswer(userAnswer) {
//   const raw = userAnswer == null ? '' : String(userAnswer);
//   const trimmed = raw.trim();
//   if (trimmed.startsWith('[')) {
//     try {
//       const parsed = JSON.parse(trimmed);
//       if (Array.isArray(parsed)) return parsed.map((x) => (x == null ? '' : String(x)));
//     } catch {
//       // 同上，脏输入按纯文本处理
//     }
//   }
//   return [raw];
// }
function parseFillUserAnswer(userAnswer, expectedBlanks) {
  const raw = userAnswer == null ? '' : String(userAnswer);
  const trimmed = raw.trim();
  const expected = Number(expectedBlanks);
  // 单空：内容整体就是答案，不做任何结构解析
  if (Number.isFinite(expected) && expected <= 1) {
    return [raw];
  }
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map((x) => (x == null ? '' : String(x)));
    } catch {
      // 同上，脏输入按纯文本处理
    }
  }
  return [raw];
}

/**
 * 单空题的「数组写法」兼容候选。
 *
 * 上面的严格口径（单空一律按纯文本）解决了 "[0,1]" 被误拆的问题，
 * 但会连带砍掉一种历史上被接受的合法输入：单空题客户端提交 ["答案"]。
 * 存量数据、非 Web 客户端（Flutter / 第三方）都可能这么发，直接判错属于过度收紧。
 *
 * 因此单空场景采用「双候选」判定：原文 与 单元素数组解包值 任一命中即算对。
 * 关键约束是 **只认长度恰为 1 的数组**：
 *   "[0,1]"    → parse 得 2 元素 → 不构成候选 → 只按原文比对 → 修复生效
 *   "[\"A,B\"]" → parse 得 1 元素 → 构成候选 "A,B" → 兼容保留
 * 两个诉求互不干扰。
 *
 * @returns {string|null} 候选答案；无候选时返回 null
 */
function parseSingleBlankAlternative(userAnswer) {
  const trimmed = (userAnswer == null ? '' : String(userAnswer)).trim();
  if (!trimmed.startsWith('[')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed) && parsed.length === 1) {
      return parsed[0] == null ? '' : String(parsed[0]);
    }
  } catch {
    // 非法 JSON：没有候选，按原文判定即可
  }
  return null;
}

/**
 * 填空题判分。全部空位都答对才算 isCorrect，同时给出逐空明细与得分比例。
 */
function gradeFill(correctAnswer, userAnswer) {
  const blanks = parseFillAnswer(correctAnswer);
  // ❌ 旧实现：const userBlanks = parseFillUserAnswer(userAnswer);
  //    不传空位数，单空题的 "[0,1]" 会被误拆。
  const userBlanks = parseFillUserAnswer(userAnswer, blanks.length);
  // 单空题的兼容候选（见 parseSingleBlankAlternative 注释）。多空场景恒为 null。
  const singleAlt = blanks.length === 1 ? parseSingleBlankAlternative(userAnswer) : null;
  const detail = blanks.map((accepts, i) => {
    const got = normalizeAnswer(FILL, userBlanks[i]);
    // 空答案一律判错，避免标准答案本身为空串时"不填也对"
    let hit = got !== '' && accepts.some((a) => normalizeAnswer(FILL, a) === got);
    // 原文没命中时，再试一次单元素数组解包值（仅单空题）
    if (!hit && i === 0 && singleAlt !== null) {
      const alt = normalizeAnswer(FILL, singleAlt);
      hit = alt !== '' && accepts.some((a) => normalizeAnswer(FILL, a) === alt);
    }
    return { index: i, userAnswer: userBlanks[i] == null ? '' : String(userBlanks[i]), correct: hit };
  });
  const hitCount = detail.filter((d) => d.correct).length;
  const ratio = blanks.length === 0 ? 0 : hitCount / blanks.length;
  return {
    isCorrect: hitCount === blanks.length && blanks.length > 0,
    ratio,
    detail: { blanks: detail, totalBlanks: blanks.length, hitBlanks: hitCount },
  };
}

// ============================================================
// 大题：关键词加权判分
// ============================================================

/**
 * 解析大题评分标准。
 *
 * scoring_rubric 存储格式（JSON）：
 * {
 *   "keywords": [
 *     { "text": "迎角", "aliases": ["攻角", "AOA"], "weight": 2 },
 *     { "text": "临界",  "weight": 1 }
 *   ],
 *   "passRatio": 0.6      // 命中权重占比达到该值即判通过，缺省 0.6
 * }
 *
 * 兼容简写：keywords 也可以直接是字符串数组 ["迎角", "临界"]（权重均为 1）。
 */
function parseRubric(scoringRubric) {
  const fallback = { keywords: [], passRatio: 0.6 };
  if (!scoringRubric) return fallback;
  let obj = scoringRubric;
  if (typeof scoringRubric === 'string') {
    const trimmed = scoringRubric.trim();
    if (!trimmed) return fallback;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      return fallback;
    }
  }
  if (!obj || typeof obj !== 'object') return fallback;
  const rawKeywords = Array.isArray(obj.keywords) ? obj.keywords : [];
  const keywords = rawKeywords
    .map((k) => {
      if (typeof k === 'string') return { text: k, aliases: [], weight: 1 };
      if (!k || typeof k !== 'object') return null;
      const text = String(k.text == null ? '' : k.text);
      if (!text) return null;
      const weight = Number(k.weight);
      return {
        text,
        aliases: Array.isArray(k.aliases) ? k.aliases.map((a) => String(a)) : [],
        // 权重必须为正有限数，否则回退 1（防止 NaN / 负数污染总权重）
        weight: Number.isFinite(weight) && weight > 0 ? weight : 1,
      };
    })
    .filter(Boolean);
  const pr = Number(obj.passRatio);
  return {
    keywords,
    passRatio: Number.isFinite(pr) && pr > 0 && pr <= 1 ? pr : 0.6,
  };
}

/**
 * 大题判分：关键词加权命中制。
 *
 * ⚠️ 这是自动化近似判分，不能替代人工评阅。设计意图是给学习者即时反馈
 *    （"你漏掉了迎角、临界这两个要点"），而非给出权威分数。
 *    真实考试场景应走人工复核，接口已返回 needsManualReview 供上层决策。
 */
function gradeEssay(question, userAnswer) {
  const rubric = parseRubric(question.scoring_rubric);
  const normUser = normalizeAnswer(ESSAY, userAnswer);

  // 没有配置评分标准：无法自动判分，直接标记需人工复核，不擅自判对或判错
  if (rubric.keywords.length === 0) {
    return {
      isCorrect: false,
      ratio: 0,
      needsManualReview: true,
      detail: {
        matched: [],
        missed: [],
        passRatio: rubric.passRatio,
        message: '该大题未配置评分关键词，需人工评阅',
      },
    };
  }

  // 用户未作答：0 分，且无需人工复核（空卷无可评之处）
  if (!normUser) {
    return {
      isCorrect: false,
      ratio: 0,
      needsManualReview: false,
      detail: {
        matched: [],
        missed: rubric.keywords.map((k) => k.text),
        passRatio: rubric.passRatio,
        message: '未作答',
      },
    };
  }

  const matched = [];
  const missed = [];
  let hitWeight = 0;
  let totalWeight = 0;
  for (const k of rubric.keywords) {
    totalWeight += k.weight;
    const candidates = [k.text, ...k.aliases];
    const hit = candidates.some((c) => {
      const n = normalizeAnswer(ESSAY, c);
      return n !== '' && normUser.includes(n);
    });
    if (hit) {
      hitWeight += k.weight;
      matched.push(k.text);
    } else {
      missed.push(k.text);
    }
  }
  const ratio = totalWeight === 0 ? 0 : hitWeight / totalWeight;
  return {
    isCorrect: ratio >= rubric.passRatio,
    ratio,
    // 命中率贴近及格线（±0.15）时判定存疑，建议人工复核
    needsManualReview: Math.abs(ratio - rubric.passRatio) < 0.15,
    detail: {
      matched,
      missed,
      hitWeight,
      totalWeight,
      passRatio: rubric.passRatio,
    },
  };
}

// ============================================================
// 对外统一入口
// ============================================================

/**
 * 简单判分（保持历史签名不变，供 exam 批量判分等既有调用方使用）。
 * ⚠️ essay 无法只凭三个参数判分（需要 scoring_rubric），此处一律返回 false，
 *    大题必须走 gradeAnswer(question, userAnswer)。
 */
function isAnswerCorrect(questionType, userAnswer, correctAnswer) {
  if (questionType === FILL) {
    return gradeFill(correctAnswer, userAnswer).isCorrect;
  }
  if (questionType === ESSAY) {
    // 缺少 rubric，无法判分。调用方应改用 gradeAnswer。
    return false;
  }
  return normalizeAnswer(questionType, userAnswer) === normalizeAnswer(questionType, correctAnswer);
}

/**
 * 结构化判分（推荐入口）。接受完整 question 行，返回统一结果结构。
 *
 * @param {object} question  至少包含 question_type / correct_answer，
 *                           essay 还需 scoring_rubric，计分需 score
 * @param {*} userAnswer     用户提交的原始答案（字符串或 JSON 字符串）
 * @returns {{
 *   isCorrect: boolean,      // 是否判对
 *   ratio: number,           // 得分比例 0~1
 *   score: number,           // 实得分 = ratio × 题目满分
 *   maxScore: number,        // 题目满分
 *   needsManualReview: boolean, // 是否建议人工复核
 *   detail: object|null      // 题型相关明细（填空逐空、大题关键词命中）
 * }}
 */
function gradeAnswer(question, userAnswer) {
  const type = question && question.question_type;
  const meta = TYPE_META[type];
  const rawScore = Number(question && question.score);
  const maxScore =
    Number.isFinite(rawScore) && rawScore > 0 ? rawScore : meta ? meta.defaultScore : 1;

  if (type === ESSAY) {
    const r = gradeEssay(question, userAnswer);
    return {
      isCorrect: r.isCorrect,
      ratio: r.ratio,
      score: round2(r.ratio * maxScore),
      maxScore,
      needsManualReview: r.needsManualReview,
      detail: r.detail,
    };
  }

  if (type === FILL) {
    const r = gradeFill(question.correct_answer, userAnswer);
    return {
      isCorrect: r.isCorrect,
      ratio: r.ratio,
      // 填空按空位比例给分（部分对给部分分），与 isCorrect 的全对口径互补
      score: round2(r.ratio * maxScore),
      maxScore,
      needsManualReview: false,
      detail: r.detail,
    };
  }

  const correct = isAnswerCorrect(type, userAnswer, question.correct_answer);
  return {
    isCorrect: correct,
    ratio: correct ? 1 : 0,
    score: correct ? maxScore : 0,
    maxScore,
    needsManualReview: false,
    detail: null,
  };
}

/** 金额/分值统一保留两位小数，避免 0.1+0.2 型浮点噪声进入 DB 与响应体 */
function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

// ============================================================
// 自由文本判分（变式题 / 云朵现编题，无 DB id）
// ============================================================

/**
 * 通用分词：中文字符按单字、拉丁/数字按词。
 * 用于变式题自由作答的关键词命中比对（与标准答案的字符/词重叠）。
 */
function tokenize(s) {
  const str = toHalfWidth(String(s == null ? '' : s)).toLowerCase();
  const tokens = [];
  const latin = str.match(/[a-z0-9]+/g);
  if (latin) tokens.push(...latin);
  const cjk = str.match(/[一-龥]/g);
  if (cjk) tokens.push(...cjk);
  return tokens;
}

/**
 * 自由文本判分（无标准题库 id 的变式题）。
 *
 * 以标准答案（correctAnswer）的词元集合为基准，计算用户答案的命中率：
 *   ratio = |命中词元| / |标准答案词元|
 *   isCorrect = ratio >= threshold（默认 0.6）
 * 适合云朵「举一反三变式题」即时反馈，不写入题库、不影响错题本/积分。
 *
 * ⚠️ 这是关键词近似判分，不是语义判分；仅用于学习反馈，权威判分仍以 gradeAnswer 为准。
 */
function gradeFreeText(userAnswer, correctAnswer, threshold = 0.6) {
  const corrTok = tokenize(correctAnswer);
  if (corrTok.length === 0) {
    return { isCorrect: false, ratio: 0, matched: [], missed: [], note: '参考答案为空，无法判分' };
  }
  const userSet = new Set(tokenize(userAnswer));
  const matched = corrTok.filter((t) => userSet.has(t));
  const missed = corrTok.filter((t) => !userSet.has(t));
  const ratio = matched.length / corrTok.length;
  const isCorrect = ratio >= threshold;
  return {
    isCorrect,
    ratio: round2(ratio),
    matched,
    missed,
    note: isCorrect
      ? `命中率 ${Math.round(ratio * 100)}% 达标`
      : `命中率 ${Math.round(ratio * 100)}% 不足 ${Math.round(threshold * 100)}%，建议对照参考答案`,
  };
}

module.exports = {
  normalizeAnswer,
  isAnswerCorrect,
  gradeAnswer,
  gradeFreeText,
  // 以下导出供测试与管理端校验复用
  parseFillAnswer,
  parseFillUserAnswer,
  parseRubric,
  toHalfWidth,
  tokenize,
};
