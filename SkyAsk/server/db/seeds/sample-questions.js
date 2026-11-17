/**
 * 示例题库种子数据（占位数据）
 * ============================================================
 *
 * 🔴 2026-10 SQLite→MySQL 迁移后本脚本尚未移植（仍走 better-sqlite3），暂不可运行。
 *    需要给新环境灌数据时，请改用：db/import-sqlite.js（从本地 SQLite 快照导入 RDS 的 flyask/flyask_test）。
 *    若未来确实需要"纯 SQL 种样例题"，再把本脚本移植到 db/pool（约 60 行语句）。
 *
 * ⚠️ 这是占位数据，不是真实知识库。
 *
 * 【为什么存在】
 *   当前数据库为空，前端 / APP 需要能跑通完整链路（列表 → 详情 → 作答 → 判分 → 错题本），
 *   因此在此提供覆盖全部 5 种题型的最小可用样本：
 *     single（单选） / multiple（多选） / judge（判断） / fill（填空） / essay（大题）
 *
 * 【替换为真实知识库的方式】—— 三选一：
 *
 *   方式 A（推荐，无需改代码）：走后台管理接口批量导入
 *     POST /api/admin/questions/bulk
 *     Body: { "items": [ <与下方 SAMPLE_QUESTIONS 完全相同的对象结构>, ... ] }
 *     要求：请求方需为 admin 角色（users.role = 'admin'）。
 *     单次上限 500 条，事务内全成功或全回滚。
 *     导入前可用 POST /api/admin/questions/preview-grade 验证评分标准是否符合预期。
 *
 *   方式 B：替换本文件的 SAMPLE_QUESTIONS 数组，然后执行
 *     node db/seeds/sample-questions.js --reset
 *     （--reset 会先删除本种子写入过的题目，再重新写入；不影响非种子题目）
 *
 *   方式 C：直接写 SQL 入库，字段契约见下方「数据模型契约」。
 *     必须同时满足：questions.question_type ∈ constants/questionTypes.ALL_TYPES，
 *     且有选项的题型必须在 options 表补齐记录。
 *
 * ============================================================
 * 【数据模型契约】questions 表
 * ------------------------------------------------------------
 *   stem                TEXT     题干，必填
 *   question_type       TEXT     题型，必填，取值见 constants/questionTypes.js
 *   difficulty          INTEGER  难度 1-5
 *   correct_answer      TEXT     标准答案，语义随题型而变（见下）
 *   explanation         TEXT     解析，可空
 *   knowledge_point_id  INTEGER  关联知识点，可空（题目与分类树的唯一关联点）
 *   scoring_rubric      TEXT     评分标准 JSON，仅 essay 使用
 *   blank_count         INTEGER  填空数，仅 fill 使用，由 correct_answer 自动推导
 *   score               REAL     本题满分，缺省取 TYPE_META[type].defaultScore
 *
 * 【correct_answer 的语义（按题型）】
 *   single    "A"                       —— 单个选项标签
 *   judge     "A" / "B"                 —— 对应 options 里的「正确」「错误」两项
 *   multiple  "ABD"                     —— 多个选项标签拼接，判分时排序后比对，与顺序无关
 *   fill      JSON 数组，两种写法：
 *               ["伯努利", "压强"]                        每空一个标准答案
 *               [["伯努利","Bernoulli"], ["压强","静压"]]  每空多个可接受答案（命中任一即算对）
 *             判分按空给部分分：ratio = 命中空数 / 总空数
 *   essay     参考答案全文（TEXT）。实际判分不比对全文，而是走 scoring_rubric 的关键词命中。
 *
 * 【scoring_rubric 结构（仅 essay）】
 *   {
 *     "keywords": [
 *       { "text": "迎角",   "aliases": ["攻角", "AOA"], "weight": 2 },
 *       { "text": "临界",   "aliases": [],              "weight": 1 }
 *     ],
 *     "passRatio": 0.6      // 加权命中率 ≥ 该值判为正确，缺省 0.6
 *   }
 *   - weight 缺省 1；非法值（负数 / NaN）回退为 1
 *   - passRatio 超出 (0,1] 回退为 0.6
 *   - 未提供 scoring_rubric 的 essay 题：自动标记 needsManualReview = true，不进错题本
 *   - 加权命中率与 passRatio 相差 < 0.15 时也标记 needsManualReview（机器判定不可靠区间）
 *
 * 【options 表契约】
 *   question_id  INTEGER  外键
 *   label        TEXT     选项标签，如 "A"，同题内不得重复
 *   content      TEXT     选项正文
 *   仅 single / multiple / judge 需要；fill / essay 不写 options。
 * ============================================================
 */
const { initDatabase } = require('../init');
const {
  SINGLE, MULTIPLE, JUDGE, FILL, ESSAY,
  hasOptions,
  TYPE_META,
} = require('../../constants/questionTypes');

/**
 * 种子题目标记。
 * 所有本文件写入的题目，explanation 末尾都会带这个隐形标记，
 * 用于 --reset 时精确识别「哪些是种子数据」，避免误删用户真实录入的题目。
 */
const SEED_TAG = '\u200b[sample-seed]';

// ============================================================
// 示例题目（占位数据 —— 替换真实知识库时整体替换本数组）
// ============================================================
const SAMPLE_QUESTIONS = [
  // ---------- 单选题 ----------
  {
    question_type: SINGLE,
    stem: '根据伯努利定律，当流管截面积减小时，气流速度和静压的变化是：',
    difficulty: 2,
    correct_answer: 'B',
    explanation: '连续性方程决定截面积减小时流速增大；伯努利方程决定流速增大时静压减小。二者共同构成机翼升力产生的经典解释。',
    knowledge_point_id: 1, // 伯努利定律
    score: 1,
    options: [
      { label: 'A', content: '速度减小，静压减小' },
      { label: 'B', content: '速度增大，静压减小' },
      { label: 'C', content: '速度增大，静压增大' },
      { label: 'D', content: '速度不变，静压增大' },
    ],
  },
  {
    question_type: SINGLE,
    stem: '国际标准大气（ISA）在海平面的标准温度是：',
    difficulty: 1,
    correct_answer: 'C',
    explanation: 'ISA 海平面标准值：温度 15℃（288.15K），气压 1013.25 hPa，密度 1.225 kg/m³。',
    knowledge_point_id: 4, // 标准大气
    score: 1,
    options: [
      { label: 'A', content: '0 ℃' },
      { label: 'B', content: '10 ℃' },
      { label: 'C', content: '15 ℃' },
      { label: 'D', content: '20 ℃' },
    ],
  },

  // ---------- 多选题 ----------
  {
    question_type: MULTIPLE,
    stem: '下列哪些因素会直接影响机翼产生的升力大小？（多选）',
    difficulty: 3,
    // 多选答案：标签拼接，判分时会排序后比对，"ABD" 与 "BAD" 等价
    correct_answer: 'ABD',
    explanation: '升力公式 L = ½ρV²SCL：空气密度 ρ、真空速 V、机翼面积 S 均直接进入公式；升力系数 CL 由迎角与翼型决定。座舱高度不属于升力方程的自变量。',
    knowledge_point_id: 2, // 升力产生原理
    score: 2,
    options: [
      { label: 'A', content: '空气密度' },
      { label: 'B', content: '真空速' },
      { label: 'C', content: '座舱高度' },
      { label: 'D', content: '机翼面积' },
      { label: 'E', content: '机上乘客人数' },
    ],
  },
  {
    question_type: MULTIPLE,
    stem: '关于失速，下列说法正确的是：（多选）',
    difficulty: 4,
    correct_answer: 'AC',
    explanation: '失速由迎角超过临界迎角引起，与速度、重量、载荷因数无直接因果关系——任何速度、任何姿态下都可能失速。失速速度会随载荷因数增大而增大，但触发条件始终是临界迎角。',
    knowledge_point_id: 3, // 失速特性
    score: 2,
    options: [
      { label: 'A', content: '失速的直接原因是迎角超过临界迎角' },
      { label: 'B', content: '只有在低速时才会发生失速' },
      { label: 'C', content: '在任何空速和任何姿态下都可能发生失速' },
      { label: 'D', content: '增大发动机推力一定能立即改出失速' },
    ],
  },

  // ---------- 判断题 ----------
  {
    question_type: JUDGE,
    stem: '飞机的失速速度会随载荷因数的增大而增大。',
    difficulty: 2,
    correct_answer: 'A',
    explanation: '失速速度 Vs 与载荷因数 n 的关系为 Vs(n) = Vs(1) × √n。做 2G 盘旋时失速速度约为平飞失速速度的 1.41 倍。',
    knowledge_point_id: 3,
    score: 1,
    options: [
      { label: 'A', content: '正确' },
      { label: 'B', content: '错误' },
    ],
  },

  // ---------- 填空题（单空，每空多个可接受答案）----------
  {
    question_type: FILL,
    stem: '在国际标准大气中，海平面标准气压为 ______ hPa。',
    difficulty: 1,
    // 单空 + 多个可接受写法：命中任一即算对
    correct_answer: JSON.stringify([['1013.25', '1013.2', '1013']]),
    explanation: 'ISA 海平面标准气压为 1013.25 hPa，即 29.92 inHg。实际考试中 1013 亦可接受。',
    knowledge_point_id: 4,
    score: 2,
  },

  // ---------- 填空题（多空，按空给部分分）----------
  {
    question_type: FILL,
    stem: '升力公式 L = ½ρV²SCL 中，ρ 表示 ______，V 表示 ______，S 表示 ______。',
    difficulty: 3,
    // 三个空，每空可接受多种写法。判分 ratio = 命中空数 / 3
    correct_answer: JSON.stringify([
      ['空气密度', '大气密度', '密度'],
      ['真空速', '空速', '速度', 'TAS'],
      ['机翼面积', '翼面积', '机翼参考面积'],
    ]),
    explanation: '本题为多空填空，按空给部分分：答对两空得 2/3 分。答案比对时会做全角转半角与大小写归一。',
    knowledge_point_id: 2,
    score: 3,
  },

  // ---------- 大题 / 简答题（关键词加权判分）----------
  {
    question_type: ESSAY,
    stem: '简述失速的成因、征兆与标准改出程序。',
    difficulty: 4,
    // essay 的 correct_answer 存参考答案全文，供作答后对照展示；判分不比对全文
    correct_answer:
      '成因：迎角超过临界迎角，机翼上表面气流分离，升力急剧下降。\n' +
      '征兆：抖振、操纵响应变迟钝、失速警告响起、掉高度、机头下沉。\n' +
      '改出：立即柔和推杆减小迎角（首要动作），同时加满油门增速，改平坡度，'
      + '待空速恢复、气流重新附着后柔和拉起改出，全程避免大坡度与粗猛操纵。',
    explanation: '判分要点集中在「减小迎角」这一首要动作上，权重最高。仅答「加油门」不构成正确改出。',
    knowledge_point_id: 3,
    score: 5,
    scoring_rubric: {
      keywords: [
        { text: '迎角', aliases: ['攻角', 'AOA'], weight: 3 },
        { text: '临界', aliases: ['临界迎角', '失速迎角'], weight: 2 },
        { text: '气流分离', aliases: ['分离', '附面层分离'], weight: 2 },
        { text: '推杆', aliases: ['低头', '减小迎角', '松杆'], weight: 3 },
        { text: '加油门', aliases: ['加推力', '加功率', '增速'], weight: 2 },
        { text: '改平', aliases: ['改平坡度', '保持机翼水平'], weight: 1 },
        { text: '抖振', aliases: ['抖动', '失速警告'], weight: 1 },
      ],
      passRatio: 0.6,
    },
  },
  {
    question_type: ESSAY,
    stem: '什么是国际标准大气（ISA）？请说明其设立目的及海平面基准值。',
    difficulty: 2,
    correct_answer:
      'ISA 是国际民航组织规定的一套理想化大气模型，用于统一飞机性能计算与仪表校准的基准。\n'
      + '海平面基准值：温度 15℃、气压 1013.25 hPa、密度 1.225 kg/m³；'
      + '对流层内温度递减率为每千米 6.5℃。',
    explanation: '本题的评分标准要求同时覆盖「定义」「目的」「三项基准值」三个维度。',
    knowledge_point_id: 4,
    score: 5,
    scoring_rubric: {
      keywords: [
        { text: '标准大气', aliases: ['ISA', '国际标准大气'], weight: 2 },
        { text: '15', aliases: ['15℃', '15度', '288'], weight: 2 },
        { text: '1013', aliases: ['1013.25', '29.92'], weight: 2 },
        { text: '1.225', aliases: ['密度'], weight: 1 },
        { text: '递减率', aliases: ['6.5', '温度递减'], weight: 1 },
        { text: '基准', aliases: ['统一', '校准', '性能计算'], weight: 2 },
      ],
      passRatio: 0.6,
    },
  },
  {
    question_type: ESSAY,
    stem: '（无评分标准示例）请论述航空器适航审定的基本流程。',
    difficulty: 5,
    correct_answer: '型号合格审定 → 生产许可审定 → 适航证颁发 → 持续适航管理。',
    explanation: '本题刻意不提供 scoring_rubric，用于演示：无评分标准的大题会被自动标记为待人工复核（needs_manual_review = true），不计入错题本。',
    knowledge_point_id: 6, // 航空法规基本概念
    score: 10,
    // scoring_rubric 缺省 —— 触发人工复核分支
  },
];

// ============================================================
// 写入逻辑
// ============================================================

/**
 * 校验单条种子数据是否符合数据模型契约。
 * 种子数据写错了不该静默入库，否则前端会拿到脏数据却查不到原因。
 */
function validateSeed(item, idx) {
  const where = `第 ${idx + 1} 条（${String(item.stem || '').slice(0, 20)}…）`;
  if (!TYPE_META[item.question_type]) return `${where} 题型非法: ${item.question_type}`;
  if (!item.stem || !String(item.stem).trim()) return `${where} 题干为空`;
  if (!item.correct_answer || !String(item.correct_answer).trim()) return `${where} 答案为空`;

  if (hasOptions(item.question_type)) {
    if (!Array.isArray(item.options) || item.options.length < 2) {
      return `${where} ${TYPE_META[item.question_type].label}至少需要 2 个选项`;
    }
    const labels = item.options.map((o) => String(o.label).trim().toUpperCase());
    if (new Set(labels).size !== labels.length) return `${where} 选项标签重复`;
    // 答案必须是选项标签的子集
    const answerLabels = String(item.correct_answer).toUpperCase().split('');
    for (const a of answerLabels) {
      if (!labels.includes(a)) return `${where} 答案 "${a}" 不在选项标签中`;
    }
    if (item.question_type === MULTIPLE && answerLabels.length < 2) {
      return `${where} 多选题答案至少 2 个选项`;
    }
    if (item.question_type !== MULTIPLE && answerLabels.length !== 1) {
      return `${where} ${TYPE_META[item.question_type].label}答案必须恰好 1 个选项`;
    }
  } else if (Array.isArray(item.options) && item.options.length > 0) {
    return `${where} ${TYPE_META[item.question_type].label}不应携带 options`;
  }

  if (item.question_type === FILL) {
    let parsed;
    try {
      parsed = JSON.parse(item.correct_answer);
    } catch {
      return `${where} 填空题 correct_answer 必须是合法 JSON 数组`;
    }
    if (!Array.isArray(parsed) || parsed.length === 0) return `${where} 填空题答案数组为空`;
    for (const blank of parsed) {
      const accepts = Array.isArray(blank) ? blank : [blank];
      if (accepts.length === 0 || accepts.some((a) => !String(a).trim())) {
        return `${where} 填空题存在空白答案项`;
      }
    }
  }

  if (item.question_type === ESSAY && item.scoring_rubric) {
    const r = item.scoring_rubric;
    if (!Array.isArray(r.keywords) || r.keywords.length === 0) {
      return `${where} 大题 scoring_rubric.keywords 不能为空`;
    }
    if (r.passRatio != null && !(r.passRatio > 0 && r.passRatio <= 1)) {
      return `${where} 大题 passRatio 需在 (0, 1]`;
    }
  }
  return null;
}

/** 推导填空题空位数 */
function deriveBlankCount(item) {
  if (item.question_type !== FILL) return 0;
  try {
    const parsed = JSON.parse(item.correct_answer);
    return Array.isArray(parsed) ? parsed.length : 1;
  } catch {
    return 1;
  }
}

/**
 * 执行种子写入。
 * @param {object} opts
 * @param {boolean} opts.reset 是否先清除既有种子数据（仅清除带 SEED_TAG 的题目）
 * @param {boolean} opts.silent 静默模式（供测试调用）
 */
function seed(opts = {}) {
  const { reset = false, silent = false } = opts;
  const db = initDatabase();
  const log = silent ? () => {} : (...a) => console.log(...a);

  // 先整体校验，任何一条不合法就不写入 —— 避免写一半留下脏数据
  const errors = [];
  SAMPLE_QUESTIONS.forEach((item, i) => {
    const err = validateSeed(item, i);
    if (err) errors.push(err);
  });
  if (errors.length > 0) {
    throw new Error(`种子数据校验失败:\n  - ${errors.join('\n  - ')}`);
  }

  const insertQuestion = db.prepare(`
    INSERT INTO questions
      (stem, question_type, difficulty, correct_answer, explanation,
       knowledge_point_id, scoring_rubric, blank_count, score)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertOption = db.prepare('INSERT INTO options (question_id, label, content) VALUES (?, ?, ?)');
  const findSeeded = db.prepare("SELECT id FROM questions WHERE explanation LIKE '%' || ? || '%'");
  const deleteOptions = db.prepare('DELETE FROM options WHERE question_id = ?');
  const deleteQuestion = db.prepare('DELETE FROM questions WHERE id = ?');

  let removed = 0;
  let inserted = 0;

  const txn = db.transaction(() => {
    if (reset) {
      const old = findSeeded.all(SEED_TAG);
      for (const row of old) {
        deleteOptions.run(row.id);
        deleteQuestion.run(row.id);
        removed += 1;
      }
    }

    for (const item of SAMPLE_QUESTIONS) {
      // 幂等：同题干的种子题已存在则跳过，避免重复执行造成题库膨胀
      const dup = db
        .prepare('SELECT id FROM questions WHERE stem = ? AND question_type = ?')
        .get(item.stem, item.question_type);
      if (dup) continue;

      const score = item.score != null
        ? Number(item.score)
        : (TYPE_META[item.question_type].defaultScore || 1);

      const info = insertQuestion.run(
        item.stem,
        item.question_type,
        item.difficulty || 1,
        item.correct_answer,
        // 追加隐形标记，供 --reset 精确识别种子数据
        (item.explanation || '') + SEED_TAG,
        item.knowledge_point_id || null,
        item.scoring_rubric ? JSON.stringify(item.scoring_rubric) : null,
        deriveBlankCount(item),
        score
      );
      const qid = Number(info.lastInsertRowid);
      if (hasOptions(item.question_type) && Array.isArray(item.options)) {
        for (const opt of item.options) {
          insertOption.run(qid, String(opt.label).trim(), String(opt.content).trim());
        }
      }
      inserted += 1;
    }
  });
  txn();

  const stats = db
    .prepare('SELECT question_type, COUNT(*) AS c FROM questions GROUP BY question_type')
    .all();
  log(`\n✅ 示例数据写入完成`);
  if (reset) log(`   清除旧种子: ${removed} 条`);
  log(`   新增题目:   ${inserted} 条`);
  log(`   当前题库分布: ${stats.map((s) => `${TYPE_META[s.question_type]?.label || s.question_type}=${s.c}`).join('  ')}`);
  log(`   总计: ${stats.reduce((a, b) => a + b.c, 0)} 题\n`);

  return { removed, inserted, stats };
}

// 直接执行时运行
if (require.main === module) {
  const reset = process.argv.includes('--reset');
  try {
    seed({ reset });
    process.exit(0);
  } catch (e) {
    console.error('❌ 种子写入失败:', e.message);
    process.exit(1);
  }
}

module.exports = { seed, SAMPLE_QUESTIONS, SEED_TAG, validateSeed };
