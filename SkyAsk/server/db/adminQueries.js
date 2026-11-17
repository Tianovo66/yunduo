/**
 * 题目管理（后台）数据访问层 —— MySQL 版。
 *
 * 与 queries.js 的分工：
 *   - queries.js     面向 C 端学员，一律不下发 correct_answer（除非已作答）
 *   - adminQueries.js 面向管理员，需要完整读写答案与评分标准
 * 拆成两个模块是为了让"泄露答案"这件事在代码层面就有明确边界 ——
 * C 端控制器永远不会 require 本模块。
 *
 * 所有写操作都在事务内完成（tx(fn) / tx(fn, args)），保证 questions 与 options 不会出现半写状态。
 * 迁移说明（2026-10 SQLite→RDS MySQL）：全部函数 async；db.transaction(fn)(args) → tx(fn, args)。
 */
const { q, one, run, tx, toInt } = require('./pool');

const { hasOptions, TYPE_META } = require('../constants/questionTypes');

// ============================================================
// 内部工具
// ============================================================

/** 题目可写字段白名单，防止请求体里混入 id / created_at 等被覆写 */
const QUESTION_WRITABLE = [
  'stem',
  'question_type',
  'difficulty',
  'correct_answer',
  'explanation',
  'knowledge_point_id',
  'scoring_rubric',
  'blank_count',
  'score',
];

/**
 * 把选项数组落库。会先清空该题旧选项再整体重建。
 * 只对有选项的题型（单选/多选/判断）执行；填空/大题传入选项会被忽略。
 * 注意：SQLite 版是逐条 prepare+run（同步），此处保持逐条 run（单次插入量 ≤10 条，无需批量）。
 */
async function replaceOptions(questionId, questionType, options) {
  await run('DELETE FROM options WHERE question_id = ?', [questionId]);
  if (!hasOptions(questionType)) return 0;
  if (!Array.isArray(options) || options.length === 0) return 0;
  let n = 0;
  for (const opt of options) {
    if (!opt) continue;
    const label = String(opt.label == null ? '' : opt.label).trim();
    const content = String(opt.content == null ? '' : opt.content).trim();
    if (!label || !content) continue;
    await run('INSERT INTO options (question_id, label, content) VALUES (?, ?, ?)', [questionId, label, content]);
    n += 1;
  }
  return n;
}

/** 归一化写入载荷：补默认分值、序列化 rubric、推导填空空位数 */
function normalizePayload(payload) {
  const out = {};
  for (const k of QUESTION_WRITABLE) {
    if (Object.prototype.hasOwnProperty.call(payload, k)) out[k] = payload[k];
  }

  // scoring_rubric 允许传对象，统一序列化为 TEXT 存储
  if (out.scoring_rubric != null && typeof out.scoring_rubric === 'object') {
    out.scoring_rubric = JSON.stringify(out.scoring_rubric);
  }
  // correct_answer 允许传数组（填空多空），统一序列化
  if (Array.isArray(out.correct_answer)) {
    out.correct_answer = JSON.stringify(out.correct_answer);
  }
  if (out.correct_answer != null) out.correct_answer = String(out.correct_answer);

  // 分值缺省按题型默认
  const meta = TYPE_META[out.question_type];
  const sc = Number(out.score);
  if (!Number.isFinite(sc) || sc <= 0) {
    out.score = meta ? meta.defaultScore : 1;
  } else {
    out.score = sc;
  }

  // 填空题空位数：未显式指定时从 correct_answer 的 JSON 数组长度推导
  if (out.question_type === 'fill') {
    const bc = Number(out.blank_count);
    if (!Number.isFinite(bc) || bc <= 0) {
      let derived = 1;
      try {
        const parsed = JSON.parse(out.correct_answer);
        if (Array.isArray(parsed)) derived = parsed.length || 1;
      } catch {
        derived = 1;
      }
      out.blank_count = derived;
    } else {
      out.blank_count = bc;
    }
  } else {
    out.blank_count = 0;
  }

  const diff = Number(out.difficulty);
  out.difficulty = Number.isFinite(diff) && diff >= 1 && diff <= 5 ? Math.round(diff) : 1;

  if (out.knowledge_point_id != null && out.knowledge_point_id !== '') {
    const kp = Number(out.knowledge_point_id);
    out.knowledge_point_id = Number.isFinite(kp) ? kp : null;
  } else {
    out.knowledge_point_id = null;
  }

  if (out.stem != null) out.stem = String(out.stem).trim();
  if (out.explanation != null) out.explanation = String(out.explanation);

  return out;
}

// ============================================================
// 题目 CRUD
// ============================================================

/**
 * 管理端题目列表（含答案）。支持题型/难度/知识点/关键词过滤与分页。
 */
async function adminListQuestions(filters = {}) {
  const { type, difficulty, kp_id, chapter_id, subject_id, keyword, page = 1, size = 20 } = filters;
  const conditions = [];
  const params = [];

  if (type) {
    conditions.push('q.question_type = ?');
    params.push(type);
  }
  if (difficulty) {
    conditions.push('q.difficulty = ?');
    params.push(difficulty);
  }
  if (kp_id) {
    conditions.push('q.knowledge_point_id = ?');
    params.push(kp_id);
  }
  if (chapter_id) {
    conditions.push('q.knowledge_point_id IN (SELECT id FROM knowledge_points WHERE chapter_id = ?)');
    params.push(chapter_id);
  }
  if (subject_id) {
    conditions.push(
      'q.knowledge_point_id IN (SELECT kp.id FROM knowledge_points kp JOIN chapters ch ON kp.chapter_id = ch.id WHERE ch.subject_id = ?)'
    );
    params.push(subject_id);
  }
  if (keyword && String(keyword).trim()) {
    const kw = `%${String(keyword).trim()}%`;
    conditions.push('(q.stem LIKE ? OR q.correct_answer LIKE ? OR q.explanation LIKE ?)');
    params.push(kw, kw, kw);
  }

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  const total = (await one(`SELECT COUNT(*) AS total FROM questions q ${where}`, params)).total;

  const safeSize = Math.min(Math.max(toInt(size, 20), 1), 100);
  const safePage = Math.max(toInt(page, 1), 1);
  const offset = (safePage - 1) * safeSize;

  const rows = await q(
    `SELECT q.*, kp.name AS knowledge_point_name
     FROM questions q
     LEFT JOIN knowledge_points kp ON q.knowledge_point_id = kp.id
     ${where}
     ORDER BY q.id DESC
     LIMIT ? OFFSET ?`,
    [...params, safeSize, offset]
  );

  // 批量取选项，避免 N+1
  const ids = rows.map((r) => r.id);
  const optionsMap = {};
  if (ids.length > 0) {
    const ph = ids.map(() => '?').join(',');
    for (const o of await q(`SELECT * FROM options WHERE question_id IN (${ph}) ORDER BY id`, ids)) {
      (optionsMap[o.question_id] = optionsMap[o.question_id] || []).push(o);
    }
  }

  return {
    list: rows.map((r) => ({ ...r, options: optionsMap[r.id] || [] })),
    total,
    page: safePage,
    size: safeSize,
  };
}

/** 管理端单题详情（含答案与选项） */
async function adminGetQuestion(id) {
  const question = await one(
    `SELECT q.*, kp.name AS knowledge_point_name
     FROM questions q LEFT JOIN knowledge_points kp ON q.knowledge_point_id = kp.id
     WHERE q.id = ?`,
    [id]
  );
  if (!question) return null;
  const options = await q('SELECT * FROM options WHERE question_id = ? ORDER BY id', [id]);
  return { ...question, options };
}

/** 新建题目（题干 + 选项一次性入库，事务保证一致性） */
async function adminCreateQuestion(payload) {
  const data = normalizePayload(payload);
  const newId = await tx(async () => {
    const info = await run(
      `INSERT INTO questions
         (stem, question_type, difficulty, correct_answer, explanation,
          knowledge_point_id, scoring_rubric, blank_count, score, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
      [
        data.stem,
        data.question_type,
        data.difficulty,
        data.correct_answer,
        data.explanation || null,
        data.knowledge_point_id,
        data.scoring_rubric || null,
        data.blank_count,
        data.score,
      ]
    );
    const id = info.insertId;
    await replaceOptions(id, data.question_type, payload.options);
    return id;
  });
  return adminGetQuestion(newId);
}

/** 更新题目（部分字段更新；传了 options 才重建选项） */
async function adminUpdateQuestion(id, payload) {
  const existing = await one('SELECT * FROM questions WHERE id = ?', [id]);
  if (!existing) return null;

  // 合并后再归一化：允许只传部分字段，未传的沿用旧值
  const merged = normalizePayload({ ...existing, ...payload });

  await tx(async () => {
    await run(
      `UPDATE questions SET
         stem = ?, question_type = ?, difficulty = ?, correct_answer = ?,
         explanation = ?, knowledge_point_id = ?, scoring_rubric = ?,
         blank_count = ?, score = ?, updated_at = UTC_TIMESTAMP()
       WHERE id = ?`,
      [
        merged.stem,
        merged.question_type,
        merged.difficulty,
        merged.correct_answer,
        merged.explanation || null,
        merged.knowledge_point_id,
        merged.scoring_rubric || null,
        merged.blank_count,
        merged.score,
        id,
      ]
    );
    // 只有显式传了 options 才动选项；题型改为无选项类型时强制清空
    if (Object.prototype.hasOwnProperty.call(payload, 'options')) {
      await replaceOptions(id, merged.question_type, payload.options);
    } else if (!hasOptions(merged.question_type)) {
      await run('DELETE FROM options WHERE question_id = ?', [id]);
    }
  });
  return adminGetQuestion(id);
}

/**
 * 统计删除某题会连带清除多少数据（只读，不做任何修改）。
 * 供控制器在二次确认前把影响面告知调用方。
 */
async function adminGetDeleteImpact(id) {
  const impact = {};
  impact.options = (await one('SELECT COUNT(*) AS c FROM options WHERE question_id = ?', [id])).c;
  impact.user_records = (await one('SELECT COUNT(*) AS c FROM user_records WHERE question_id = ?', [id])).c;
  impact.mistake_book = (await one('SELECT COUNT(*) AS c FROM mistake_book WHERE question_id = ?', [id])).c;
  impact.favorites = (await one('SELECT COUNT(*) AS c FROM favorites WHERE question_id = ?', [id])).c;
  return impact;
}

/**
 * 删除题目。
 * ⚠️ options / user_records / mistake_book / favorites 均为 ON DELETE CASCADE，
 *    会连带删除学员的作答历史与错题记录 —— 这是不可逆的。
 *    控制器层要求显式 confirm 参数才放行。
 */
async function adminDeleteQuestion(id) {
  const exists = await one('SELECT id FROM questions WHERE id = ?', [id]);
  if (!exists) return { deleted: 0, impact: null };
  // 先统计连带影响（必须在 DELETE 之前查，否则级联删完就查不到了）
  const impact = await adminGetDeleteImpact(id);
  const info = await run('DELETE FROM questions WHERE id = ?', [id]);
  return { deleted: info.affectedRows, impact };
}

/**
 * 批量导入题目。整批放在一个事务里：任一条失败则全批回滚，
 * 避免题库出现"导入了一半"的不确定状态。
 * @returns {Promise<{ inserted: number, ids: number[] }>}
 */
async function adminBulkCreateQuestions(items) {
  const ids = await tx(async (list) => {
    const out = [];
    for (const item of list) {
      const data = normalizePayload(item);
      const info = await run(
        `INSERT INTO questions
           (stem, question_type, difficulty, correct_answer, explanation,
            knowledge_point_id, scoring_rubric, blank_count, score, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
        [
          data.stem,
          data.question_type,
          data.difficulty,
          data.correct_answer,
          data.explanation || null,
          data.knowledge_point_id,
          data.scoring_rubric || null,
          data.blank_count,
          data.score,
        ]
      );
      const id = info.insertId;
      await replaceOptions(id, data.question_type, item.options);
      out.push(id);
    }
    return out;
  }, items);
  return { inserted: ids.length, ids };
}

// ============================================================
// 科目 / 章节 / 知识点 管理
// ============================================================

async function adminCreateSubject({ name, icon }) {
  const info = await run('INSERT INTO subjects (name, icon) VALUES (?, ?)', [String(name).trim(), icon || null]);
  return one('SELECT * FROM subjects WHERE id = ?', [info.insertId]);
}

async function adminUpdateSubject(id, { name, icon }) {
  const row = await one('SELECT * FROM subjects WHERE id = ?', [id]);
  if (!row) return null;
  await run('UPDATE subjects SET name = ?, icon = ? WHERE id = ?', [
    name != null ? String(name).trim() : row.name,
    icon !== undefined ? icon : row.icon,
    id,
  ]);
  return one('SELECT * FROM subjects WHERE id = ?', [id]);
}

async function adminDeleteSubject(id) {
  // chapters / knowledge_points 级联删除，questions.knowledge_point_id 置 NULL（题目保留）
  const info = await run('DELETE FROM subjects WHERE id = ?', [id]);
  return { deleted: info.affectedRows };
}

async function adminCreateChapter({ subject_id, name, parent_id }) {
  const info = await run('INSERT INTO chapters (subject_id, name, parent_id) VALUES (?, ?, ?)', [
    Number(subject_id),
    String(name).trim(),
    parent_id ? Number(parent_id) : null,
  ]);
  return one('SELECT * FROM chapters WHERE id = ?', [info.insertId]);
}

async function adminUpdateChapter(id, { name, parent_id }) {
  const row = await one('SELECT * FROM chapters WHERE id = ?', [id]);
  if (!row) return null;
  // 防自环：父章节不能是自己
  const nextParent = parent_id !== undefined ? (parent_id ? Number(parent_id) : null) : row.parent_id;
  if (nextParent === Number(id)) {
    throw new Error('父章节不能指向自身');
  }
  await run('UPDATE chapters SET name = ?, parent_id = ? WHERE id = ?', [
    name != null ? String(name).trim() : row.name,
    nextParent,
    id,
  ]);
  return one('SELECT * FROM chapters WHERE id = ?', [id]);
}

async function adminDeleteChapter(id) {
  const info = await run('DELETE FROM chapters WHERE id = ?', [id]);
  return { deleted: info.affectedRows };
}

async function adminCreateKnowledgePoint({ chapter_id, name }) {
  const info = await run('INSERT INTO knowledge_points (chapter_id, name) VALUES (?, ?)', [
    Number(chapter_id),
    String(name).trim(),
  ]);
  return one('SELECT * FROM knowledge_points WHERE id = ?', [info.insertId]);
}

async function adminUpdateKnowledgePoint(id, { name, chapter_id }) {
  const row = await one('SELECT * FROM knowledge_points WHERE id = ?', [id]);
  if (!row) return null;
  await run('UPDATE knowledge_points SET name = ?, chapter_id = ? WHERE id = ?', [
    name != null ? String(name).trim() : row.name,
    chapter_id != null ? Number(chapter_id) : row.chapter_id,
    id,
  ]);
  return one('SELECT * FROM knowledge_points WHERE id = ?', [id]);
}

async function adminDeleteKnowledgePoint(id) {
  const info = await run('DELETE FROM knowledge_points WHERE id = ?', [id]);
  return { deleted: info.affectedRows };
}

// ============================================================
// 统计 / 角色
// ============================================================

/** 管理端概览：题目按题型、按难度分布，以及科目树规模 */
async function adminGetOverview() {
  const byType = await q('SELECT question_type, COUNT(*) AS count FROM questions GROUP BY question_type');
  const byDifficulty = await q('SELECT difficulty, COUNT(*) AS count FROM questions GROUP BY difficulty ORDER BY difficulty');
  const countOf = async (sql) => (await one(sql)).c;
  const totals = {
    questions: await countOf('SELECT COUNT(*) c FROM questions'),
    options: await countOf('SELECT COUNT(*) c FROM options'),
    subjects: await countOf('SELECT COUNT(*) c FROM subjects'),
    chapters: await countOf('SELECT COUNT(*) c FROM chapters'),
    knowledgePoints: await countOf('SELECT COUNT(*) c FROM knowledge_points'),
    users: await countOf('SELECT COUNT(*) c FROM users'),
    records: await countOf('SELECT COUNT(*) c FROM user_records'),
  };
  // 数据健康检查：暴露明显的脏数据，便于运营发现问题
  const health = {
    // 有选项题型却没配选项
    missingOptions: await countOf(
      `SELECT COUNT(*) c FROM questions q
       WHERE q.question_type IN ('single','multiple','judge')
         AND NOT EXISTS (SELECT 1 FROM options o WHERE o.question_id = q.id)`
    ),
    // 大题没配评分标准（会落到人工复核）
    essayWithoutRubric: await countOf(
      `SELECT COUNT(*) c FROM questions
       WHERE question_type = 'essay' AND (scoring_rubric IS NULL OR TRIM(scoring_rubric) = '')`
    ),
    // 未挂知识点的孤儿题（不会出现在按科目筛选的结果里）
    orphanQuestions: await countOf('SELECT COUNT(*) c FROM questions WHERE knowledge_point_id IS NULL'),
    // 答案为空
    emptyAnswer: await countOf(
      "SELECT COUNT(*) c FROM questions WHERE correct_answer IS NULL OR TRIM(correct_answer) = ''"
    ),
  };
  return { totals, byType, byDifficulty, health };
}

async function getUserRole(userId) {
  const row = await one('SELECT role FROM users WHERE id = ?', [userId]);
  return row ? row.role || 'user' : null;
}

async function setUserRole(userId, role) {
  const info = await run('UPDATE users SET role = ? WHERE id = ?', [role, userId]);
  return info.affectedRows > 0;
}

module.exports = {
  adminListQuestions,
  adminGetQuestion,
  adminCreateQuestion,
  adminUpdateQuestion,
  adminDeleteQuestion,
  adminGetDeleteImpact,
  adminBulkCreateQuestions,
  adminCreateSubject,
  adminUpdateSubject,
  adminDeleteSubject,
  adminCreateChapter,
  adminUpdateChapter,
  adminDeleteChapter,
  adminCreateKnowledgePoint,
  adminUpdateKnowledgePoint,
  adminDeleteKnowledgePoint,
  adminGetOverview,
  getUserRole,
  setUserRole,
  // 导出供测试使用
  normalizePayload,
};
