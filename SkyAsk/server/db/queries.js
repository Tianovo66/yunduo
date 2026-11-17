/**
 * 数据访问层（C 端）—— MySQL 版。
 *
 * 迁移说明（2026-10 SQLite→RDS MySQL）：
 *   - 全部函数改为 async（better-sqlite3 同步 API → mysql2 异步连接池），函数名与参数签名保持不变；
 *   - 方言统一：datetime('now') → UTC_TIMESTAMP()；date(created_at,'+8 hours') →
 *     DATE(DATE_ADD(created_at, INTERVAL 8 HOUR))；INSERT OR IGNORE → INSERT IGNORE；
 *     ORDER BY RANDOM() → RANDOM() → RAND()；x IS ? → x <=> ?；MAX(0,x) → GREATEST(0,x)；
 *   - 并发语义修正：SQLite 单连接下「先查后写」天然原子，改连接池后会有竞态，
 *     原先查后写的几个函数改为原子 SQL（见各函数注释标注「并发加固」）；
 *   - run() 返回值同时带 changes/lastInsertRowid 兼容别名（见 db/pool.js），
 *     调用点 `info.changes > 0` 的幂等门控语义不变（INSERT IGNORE 重复 → 0）。
 */
const { q, one, run, tx, toInt } = require('./pool');
// 北京时间日期工具：stats/连击/趋势的「今日」日界统一走 UTC+8（与签到/每日题一致）
const { beijingDateStr, toUtcSqlStr, utcNowStr } = require('../utils/dateTime');

// ============================================================
// 用户相关
// ============================================================

/**
 * 根据用户名查找用户
 * @param {string} username
 * @returns {Promise<object|null>}
 */
async function findUserByUsername(username) {
  return one('SELECT * FROM users WHERE username = ?', [username]);
}

/**
 * 根据用户 ID 查找用户
 * @param {number} id
 * @returns {Promise<object|null>}
 */
async function findUserById(id) {
  return one('SELECT id, username, created_at FROM users WHERE id = ?', [id]);
}

/**
 * 创建新用户
 * @param {string} username
 * @param {string} passwordHash
 * @returns {Promise<{id: number, username: string}>}
 */
async function createUser(username, passwordHash) {
  const info = await run('INSERT INTO users (username, password_hash) VALUES (?, ?)', [username, passwordHash]);
  return { id: info.insertId, username };
}

// ============================================================
// 科目 / 章节 / 知识点（科目树）
// ============================================================

/**
 * 获取完整的科目树：subject -> chapters -> knowledge_points
 *
 * 性能说明：SQLite 时代每个科目/章节逐个查子节点（4 科目约 50 条查询），
 * 本地文件是 µs 级无所谓；迁移到 RDS 后（本地开发还走 SSH 隧道）每次 50 个 RTT
 * 会让缓存回源出现肉眼可见的毛刺，故改为 3 条平铺查询 + JS 组树（结果结构不变）。
 * @returns {Promise<Array>}
 */
async function getSubjectTree() {
  const [subjects, chapters, points] = await Promise.all([
    q('SELECT * FROM subjects ORDER BY id'),
    q('SELECT * FROM chapters ORDER BY id'),
    q('SELECT * FROM knowledge_points ORDER BY id'),
  ]);

  const pointsByChapter = new Map();
  for (const p of points) {
    if (!pointsByChapter.has(p.chapter_id)) pointsByChapter.set(p.chapter_id, []);
    pointsByChapter.get(p.chapter_id).push(p);
  }
  const childrenByParent = new Map();
  const topBySubject = new Map();
  for (const c of chapters) {
    if (c.parent_id) {
      if (!childrenByParent.has(c.parent_id)) childrenByParent.set(c.parent_id, []);
      childrenByParent.get(c.parent_id).push(c);
    } else {
      if (!topBySubject.has(c.subject_id)) topBySubject.set(c.subject_id, []);
      topBySubject.get(c.subject_id).push(c);
    }
  }

  function buildChapterTree(chapter) {
    return {
      ...chapter,
      children: (childrenByParent.get(chapter.id) || []).map(buildChapterTree),
      knowledge_points: pointsByChapter.get(chapter.id) || [],
    };
  }

  return subjects.map((subject) => ({
    ...subject,
    chapters: (topBySubject.get(subject.id) || []).map(buildChapterTree),
  }));
}

// ============================================================
// 题目相关
// ============================================================

/**
 * 分页查询题目列表（含选项）
 * @param {object} filters
 * @returns {Promise<{ list: Array, total: number, page: number, size: number }>}
 */
async function queryQuestions(filters = {}) {
  const {
    subject_id,
    chapter_id,
    kp_id,
    difficulty,
    type,
    keyword,
    page = 1,
    size = 20,
  } = filters;

  const conditions = [];
  const params = [];

  if (subject_id) {
    conditions.push('q.id IN (SELECT q2.id FROM questions q2 JOIN knowledge_points kp ON q2.knowledge_point_id = kp.id JOIN chapters ch ON kp.chapter_id = ch.id WHERE ch.subject_id = ?)');
    params.push(subject_id);
  }
  if (chapter_id) {
    conditions.push('q.id IN (SELECT q2.id FROM questions q2 JOIN knowledge_points kp ON q2.knowledge_point_id = kp.id WHERE kp.chapter_id = ?)');
    params.push(chapter_id);
  }
  if (kp_id) {
    conditions.push('q.knowledge_point_id = ?');
    params.push(kp_id);
  }
  if (difficulty) {
    conditions.push('q.difficulty = ?');
    params.push(difficulty);
  }
  if (type) {
    conditions.push('q.question_type = ?');
    params.push(type);
  }
  // 关键词搜索：匹配题干或选项内容
  if (keyword && String(keyword).trim()) {
    const kw = `%${String(keyword).trim()}%`;
    conditions.push('(q.stem LIKE ? OR q.id IN (SELECT oq.question_id FROM options oq WHERE oq.content LIKE ?))');
    params.push(kw, kw);
  }

  const whereClause = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';
  // 🔴 LIMIT/OFFSET 必须是 number（query() 文本协议下字符串会变成 LIMIT '20' → 1064），统一 toInt 归一
  const safeSize = Math.max(toInt(size, 20), 1);
  const safePage = Math.max(toInt(page, 1), 1);
  const offset = (safePage - 1) * safeSize;

  // 查询总数
  const countRow = await one(`SELECT COUNT(*) AS total FROM questions q ${whereClause}`, params);
  const total = countRow ? countRow.total : 0;

  // 查询分页数据
  // 🔴 排序必须确定性：created_at 存在大量同值（批量导入同秒），只按它排序时
  //    平局顺序未定义（SQLite/MySQL 表现不同、翻页可能重复或漏行），补 id 次级键。
  const rows = await q(
    `SELECT q.* FROM questions q ${whereClause} ORDER BY q.created_at DESC, q.id DESC LIMIT ? OFFSET ?`,
    [...params, safeSize, offset]
  );

  // 批量获取所有题目的选项
  const ids = rows.map((r) => r.id);
  const optionsMap = {};
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(',');
    const options = await q(`SELECT * FROM options WHERE question_id IN (${placeholders}) ORDER BY id`, ids);
    for (const opt of options) {
      if (!optionsMap[opt.question_id]) optionsMap[opt.question_id] = [];
      optionsMap[opt.question_id].push(opt);
    }
  }

  const list = rows.map((row) => ({
    ...row,
    options: optionsMap[row.id] || [],
  }));

  return { list, total, page: safePage, size: safeSize };
}

/**
 * 获取单题完整信息
 * @param {number} id
 * @returns {Promise<object|null>}
 */
async function getQuestionById(id) {
  const question = await one(
    'SELECT q.*, kp.name AS knowledge_point_name FROM questions q LEFT JOIN knowledge_points kp ON q.knowledge_point_id = kp.id WHERE q.id = ?',
    [id]
  );
  if (!question) return null;

  const options = await q('SELECT * FROM options WHERE question_id = ? ORDER BY id', [id]);
  return { ...question, options };
}

// ============================================================
// 答题记录
// ============================================================

/**
 * 添加答题记录（支持离线 client_uuid 幂等去重）
 * 若同一用户对同一题上报相同 client_uuid，INSERT IGNORE 跳过（affectedRows=0），
 * 与 SQLite 的 INSERT OR IGNORE（changes=0）语义一致，5 处调用点的幂等门控不变。
 *
 * ⚠️ 勿改为 ON DUPLICATE KEY UPDATE：mysql2 默认 CLIENT_FOUND_ROWS，
 *    ODKU 在「命中但值未变」时 affectedRows=1，会把弱网重发误判为首次写入。
 *
 * R1 变更：新增 score 列落库（填空按空、大题按关键词给部分分）。
 * @param {object} record
 */
async function addUserRecord(record) {
  const score = record.score == null ? (record.is_correct ? 1 : 0) : Number(record.score);
  return run(
    'INSERT IGNORE INTO user_records (user_id, question_id, user_answer, is_correct, used_time, client_uuid, score) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      record.user_id,
      record.question_id,
      record.user_answer,
      record.is_correct,
      record.used_time,
      record.client_uuid || null,
      Number.isFinite(score) ? score : 0,
    ]
  );
}

/**
 * 更新错题本（新增或增加错误计数）
 *
 * 并发加固（迁移 MySQL 时）：原实现「SELECT → 有则 UPDATE / 无则 INSERT」在
 * SQLite 单连接同步下天然原子，连接池并发下会撞 UNIQUE 报 500。
 * 改为单条 INSERT ... ON DUPLICATE KEY UPDATE：
 *   - 语义与原来完全一致（错误次数 +1、重置掌握状态、next_review_at = now+1天）；
 *   - 返回值无人做门控（调用点只做副作用），ODKU 的 affectedRows 语义差异无影响。
 * @param {number} userId
 * @param {number} questionId
 */
async function upsertMistakeBook(userId, questionId) {
  await run(
    `INSERT INTO mistake_book
       (user_id, question_id, wrong_count, last_wrong_time, mastered, next_review_at, ease, \`interval\`, repetitions)
     VALUES (?, ?, 1, UTC_TIMESTAMP(), 0, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY), 2.5, 0, 0)
     ON DUPLICATE KEY UPDATE
       wrong_count = wrong_count + 1,
       last_wrong_time = UTC_TIMESTAMP(),
       mastered = 0,
       next_review_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 DAY),
       repetitions = 0,
       \`interval\` = 0`,
    [userId, questionId]
  );
}

/**
 * SM-2 间隔重复调度
 *
 * 并发加固：原「SELECT ease/interval → JS 计算 → UPDATE」在连接池下会丢更新，
 * 包进事务并用 SELECT ... FOR UPDATE 锁行，保证读改写原子。
 * @param {number} userId
 * @param {number} questionId
 * @param {number} quality 0..5（用户自评掌握度；0=完全不会，5=轻松答对）
 * @returns {Promise<object|null>}
 */
async function scheduleMistakeReview(userId, questionId, quality) {
  return tx(async () => {
    const row = await one(
      'SELECT * FROM mistake_book WHERE user_id = ? AND question_id = ? FOR UPDATE',
      [userId, questionId]
    );
    if (!row) return null;
    const qq = Math.max(0, Math.min(5, quality));
    let { ease, interval, repetitions } = row;
    if (qq < 3) {
      // 答错或勉强：重置
      repetitions = 0;
      interval = 1;
    } else {
      repetitions += 1;
      if (repetitions === 1) interval = 1;
      else if (repetitions === 2) interval = 6;
      else interval = Math.round(interval * ease);
      ease = ease + (0.1 - (5 - qq) * (0.08 + (5 - qq) * 0.02));
      if (ease < 1.3) ease = 1.3;
    }
    const mastered = qq >= 4 && repetitions >= 3 ? 1 : 0;
    await run(
      'UPDATE mistake_book SET ease = ?, `interval` = ?, repetitions = ?, next_review_at = DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? DAY), mastered = ? WHERE id = ?',
      [ease, interval, repetitions, toInt(interval, 1), mastered, row.id]
    );
    return { ease, interval, repetitions, mastered: !!mastered };
  });
}

/**
 * 取到期需复习的错题（next_review_at <= now，按时间升序），优先于普通弱点专练。
 */
async function getDueMistakes(userId, limit = 20) {
  const rows = await q(
    `SELECT mb.id AS mb_id, mb.wrong_count, mb.last_wrong_time, mb.mastered, mb.next_review_at,
            q.id, q.stem, q.question_type, q.difficulty, q.correct_answer, q.explanation, q.knowledge_point_id, q.created_at, q.blank_count
     FROM mistake_book mb
     JOIN questions q ON mb.question_id = q.id
     WHERE mb.user_id = ? AND mb.mastered = 0 AND mb.next_review_at <= UTC_TIMESTAMP()
     ORDER BY mb.next_review_at ASC
     LIMIT ?`,
    [userId, Math.max(toInt(limit, 20), 1)]
  );
  const ids = rows.map((r) => r.id);
  const optionsMap = {};
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(',');
    const options = await q(`SELECT * FROM options WHERE question_id IN (${placeholders}) ORDER BY id`, ids);
    for (const opt of options) {
      if (!optionsMap[opt.question_id]) optionsMap[opt.question_id] = [];
      optionsMap[opt.question_id].push(opt);
    }
  }
  const list = rows.map((row) => ({
    mistake_id: row.mb_id, wrong_count: row.wrong_count, last_wrong_time: row.last_wrong_time,
    mastered: !!row.mastered, next_review_at: row.next_review_at,
    id: row.id, stem: row.stem, question_type: row.question_type, difficulty: row.difficulty,
    // 🔴 反作弊：到期复习走的是考试作答流程（exam/submit 服务端重取答案判分），
    //    绝不能把 correct_answer / explanation 下发到端上，否则等于直接给答案。
    knowledge_point_id: row.knowledge_point_id, created_at: row.created_at, blank_count: row.blank_count,
    options: optionsMap[row.id] || [],
  }));
  // 同时导出 list 与 questions 两个键（指向同一数组），使分页列表惯例与取题惯例都能正确消费。
  return { list, questions: list, total: rows.length };
}

// ============================================================
// 收藏
// ============================================================

/**
 * 切换收藏状态
 *
 * 并发加固：原「SELECT → 存在则 DELETE / 不存在则 INSERT」在连接池下并发会撞 UNIQUE 500。
 * 改为「先 DELETE（命中行数 >0 说明取消成功，直接返回）→ 否则 INSERT IGNORE」：
 *   两个并发 INSERT 中的一个会被 IGNORE 掉（affectedRows=0），不报错。
 * @param {number} userId
 * @param {number} questionId
 * @returns {Promise<{favorited: boolean}>}
 */
async function toggleFavorite(userId, questionId) {
  const del = await run('DELETE FROM favorites WHERE user_id = ? AND question_id = ?', [userId, questionId]);
  if (del.affectedRows > 0) return { favorited: false };
  await run('INSERT IGNORE INTO favorites (user_id, question_id) VALUES (?, ?)', [userId, questionId]);
  return { favorited: true };
}

/**
 * 查询用户是否已收藏某题（用于题目详情实时展示收藏状态）
 * @returns {Promise<boolean>}
 */
async function isQuestionFavorited(userId, questionId) {
  const row = await one('SELECT 1 AS f FROM favorites WHERE user_id = ? AND question_id = ?', [userId, questionId]);
  return !!row;
}

// ============================================================
// 收藏列表
// ============================================================

/**
 * 查询用户的收藏列表（分页 + 题目详情）
 * @returns {Promise<{ list: Array, total: number, page: number, size: number }>}
 */
async function getFavorites(userId, page = 1, size = 20) {
  const safeSize = Math.max(toInt(size, 20), 1);
  const safePage = Math.max(toInt(page, 1), 1);
  const offset = (safePage - 1) * safeSize;

  const countRow = await one('SELECT COUNT(*) AS total FROM favorites WHERE user_id = ?', [userId]);

  const rows = await q(
    `SELECT f.id AS f_id, f.created_at AS f_created_at,
            q.*
     FROM favorites f
     JOIN questions q ON f.question_id = q.id
     WHERE f.user_id = ?
     ORDER BY f.created_at DESC
     LIMIT ? OFFSET ?`,
    [userId, safeSize, offset]
  );

  // 批量加载选项
  const ids = rows.map((r) => r.id);
  const optionsMap = {};
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(',');
    const options = await q(`SELECT * FROM options WHERE question_id IN (${placeholders}) ORDER BY id`, ids);
    for (const opt of options) {
      if (!optionsMap[opt.question_id]) optionsMap[opt.question_id] = [];
      optionsMap[opt.question_id].push(opt);
    }
  }

  const list = rows.map((row) => ({
    id: row.id,
    stem: row.stem,
    question_type: row.question_type,
    difficulty: row.difficulty,
    // 补齐 correct_answer：是否下发由 favoriteController 按「是否已作答」统一门控
    correct_answer: row.correct_answer,
    explanation: row.explanation,
    knowledge_point_id: row.knowledge_point_id,
    created_at: row.created_at,
    favorited_at: row.f_created_at,
    options: optionsMap[row.id] || [],
  }));

  return { list, total: countRow ? countRow.total : 0, page: safePage, size: safeSize };
}

// ============================================================
// 考试 / 随机抽题
// ============================================================

/**
 * 根据条件随机抽取题目（不返回正确答案）
 * @param {object} params
 * @returns {Promise<{questions: Array, total: number}>}
 */
async function getRandomQuestions(params) {
  const { subject_id, question_count, difficulty, types } = params;
  const conditions = [];
  const queryParams = [];

  // 通过 knowledge_point -> chapter -> subject 关联
  conditions.push(
    'q.id IN (SELECT q2.id FROM questions q2 JOIN knowledge_points kp ON q2.knowledge_point_id = kp.id JOIN chapters ch ON kp.chapter_id = ch.id WHERE ch.subject_id = ?)'
  );
  queryParams.push(subject_id);

  // 难度筛选（支持单个数字或逗号分隔）
  if (difficulty !== undefined && difficulty !== null && difficulty !== '') {
    if (typeof difficulty === 'string' && difficulty.includes(',')) {
      const parts = difficulty.split(',').map(Number).filter((n) => !isNaN(n));
      const placeholders = parts.map(() => '?').join(',');
      conditions.push(`q.difficulty IN (${placeholders})`);
      queryParams.push(...parts);
    } else {
      const d = Number(difficulty);
      if (!isNaN(d)) {
        conditions.push('q.difficulty = ?');
        queryParams.push(d);
      }
    }
  }

  // 题型筛选（支持数组或逗号分隔字符串）
  let typeArr = [];
  if (Array.isArray(types)) {
    typeArr = types;
  } else if (typeof types === 'string' && types.trim()) {
    typeArr = types.split(',').map((t) => t.trim()).filter(Boolean);
  }
  if (typeArr.length > 0) {
    const placeholders = typeArr.map(() => '?').join(',');
    conditions.push(`q.question_type IN (${placeholders})`);
    queryParams.push(...typeArr);
  }

  const whereClause = 'WHERE ' + conditions.join(' AND ');

  // 先查符合条件的总数
  const countRow = await one(`SELECT COUNT(*) AS total FROM questions q ${whereClause}`, queryParams);
  const total = countRow ? countRow.total : 0;
  const actualCount = Math.min(toInt(question_count, 20), total);
  if (actualCount <= 0) return { questions: [], total };

  // 随机抽取：随机偏移窗口 + 批量 IN，避免 ORDER BY RAND() 全表扫描
  let rows;
  if (total <= actualCount) {
    rows = await q(`SELECT q.id FROM questions q ${whereClause} ORDER BY q.id LIMIT ?`, [...queryParams, actualCount]);
  } else {
    const offset = Math.floor(Math.random() * (total - actualCount + 1));
    rows = await q(`SELECT q.id FROM questions q ${whereClause} ORDER BY q.id LIMIT ? OFFSET ?`, [
      ...queryParams, actualCount, offset,
    ]);
  }

  const questionIds = rows.map((r) => r.id);

  // 批量 IN 加载选项（不返回正确答案）
  const optionsMap = {};
  if (questionIds.length > 0) {
    const placeholders = questionIds.map(() => '?').join(',');
    const options = await q(
      `SELECT id, question_id, label, content FROM options WHERE question_id IN (${placeholders}) ORDER BY id`,
      questionIds
    );
    for (const opt of options) {
      if (!optionsMap[opt.question_id]) optionsMap[opt.question_id] = [];
      optionsMap[opt.question_id].push(opt);
    }
    // 批量 IN 加载题目主体
    const fullRows = await q(
      `SELECT id, stem, question_type, difficulty, knowledge_point_id, blank_count FROM questions WHERE id IN (${placeholders}) ORDER BY id`,
      questionIds
    );
    const fullMap = {};
    for (const f of fullRows) fullMap[f.id] = f;
    const questions = questionIds.map((id) => ({ ...fullMap[id], options: optionsMap[id] || [] }));
    return { questions, total };
  }

  return { questions: [], total };
}

/**
 * 查询题目正确答案（用于判卷）
 * @param {number[]} questionIds
 * @returns {Promise<Map<number, object>>}
 */
async function getQuestionsAnswerMap(questionIds) {
  if (questionIds.length === 0) return new Map();
  const placeholders = questionIds.map(() => '?').join(',');
  // 取全判分所需字段：gradeAnswer 需要 score / scoring_rubric / blank_count（填空部分分、大题权重分）
  const rows = await q(
    `SELECT id, stem, correct_answer, explanation, question_type, score, scoring_rubric, blank_count FROM questions WHERE id IN (${placeholders})`,
    questionIds
  );
  const map = new Map();
  for (const row of rows) {
    map.set(row.id, row);
  }
  return map;
}

// ============================================================
// 错题本
// ============================================================

/**
 * 查询用户的错题列表（分页 + 题目详情）
 * @returns {Promise<{ list: Array, total: number, page: number, size: number }>}
 */
async function getMistakeBook(userId, kp_id, page = 1, size = 20, dueOnly = false) {
  const conditions = ['mb.user_id = ?'];
  const params = [userId];

  if (kp_id) {
    conditions.push('q.knowledge_point_id = ?');
    params.push(kp_id);
  }
  // dueOnly：仅返回到期需复习的错题（SM-2 next_review_at <= 当前；NULL 视为到期）
  if (dueOnly) {
    conditions.push('(mb.next_review_at IS NULL OR mb.next_review_at <= UTC_TIMESTAMP())');
  }

  const whereClause = 'WHERE ' + conditions.join(' AND ');
  const safeSize = Math.max(toInt(size, 20), 1);
  const safePage = Math.max(toInt(page, 1), 1);
  const offset = (safePage - 1) * safeSize;

  const countRow = await one(
    `SELECT COUNT(*) AS total FROM mistake_book mb JOIN questions q ON mb.question_id = q.id ${whereClause}`,
    params
  );

  const rows = await q(
    `SELECT mb.id AS mb_id, mb.wrong_count, mb.last_wrong_time, mb.mastered, mb.next_review_at,
            q.id, q.stem, q.question_type, q.difficulty, q.correct_answer, q.explanation, q.knowledge_point_id, q.created_at, q.blank_count
     FROM mistake_book mb
     JOIN questions q ON mb.question_id = q.id
     ${whereClause}
     ORDER BY mb.last_wrong_time DESC
     LIMIT ? OFFSET ?`,
    [...params, safeSize, offset]
  );

  // 批量加载选项
  const ids = rows.map((r) => r.id);
  const optionsMap = {};
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(',');
    const options = await q(`SELECT * FROM options WHERE question_id IN (${placeholders}) ORDER BY id`, ids);
    for (const opt of options) {
      if (!optionsMap[opt.question_id]) optionsMap[opt.question_id] = [];
      optionsMap[opt.question_id].push(opt);
    }
  }

  const list = rows.map((row) => ({
    mistake_id: row.mb_id,
    wrong_count: row.wrong_count,
    last_wrong_time: row.last_wrong_time,
    next_review_at: row.next_review_at,
    mastered: !!row.mastered,
    id: row.id,
    stem: row.stem,
    question_type: row.question_type,
    difficulty: row.difficulty,
    correct_answer: row.correct_answer,
    explanation: row.explanation,
    knowledge_point_id: row.knowledge_point_id,
    created_at: row.created_at,
    blank_count: row.blank_count,
    options: optionsMap[row.id] || [],
  }));

  return { list, total: countRow ? countRow.total : 0, page: safePage, size: safeSize };
}

/**
 * 标记错题为已掌握
 * @returns {Promise<boolean>} 是否更新成功
 */
async function masterMistake(userId, questionId) {
  const result = await run('UPDATE mistake_book SET mastered = 1 WHERE user_id = ? AND question_id = ?', [userId, questionId]);
  return result.affectedRows > 0;
}

// ============================================================
// AI 答疑
// ============================================================

/**
 * 获取题目的完整上下文（含科目、章节、知识点、选项）
 * @returns {Promise<object|null>}
 */
async function getQuestionContext(questionId) {
  const row = await one(
    `SELECT
       q.id, q.stem, q.question_type, q.difficulty, q.correct_answer, q.explanation,
       kp.id   AS kp_id,   kp.name   AS kp_name,
       ch.id   AS chapter_id, ch.name AS chapter_name,
       s.id    AS subject_id,  s.name  AS subject_name
     FROM questions q
     LEFT JOIN knowledge_points kp ON q.knowledge_point_id = kp.id
     LEFT JOIN chapters ch ON kp.chapter_id = ch.id
     LEFT JOIN subjects s ON ch.subject_id = s.id
     WHERE q.id = ?`,
    [questionId]
  );

  if (!row) return null;

  const options = await q('SELECT label, content FROM options WHERE question_id = ? ORDER BY id', [questionId]);

  return { ...row, options };
}

/**
 * 查询用户的薄弱知识点（基于错题本统计，按错误次数降序）
 * @returns {Promise<Array<{kp_id: number, kp_name: string, wrong_count: number}>>}
 */
async function getUserWeakPoints(userId, limit = 5) {
  return q(
    `SELECT kp.id AS kp_id, kp.name AS kp_name, SUM(mb.wrong_count) AS wrong_count
     FROM mistake_book mb
     JOIN questions q ON mb.question_id = q.id
     JOIN knowledge_points kp ON q.knowledge_point_id = kp.id
     WHERE mb.user_id = ? AND mb.mastered = 0
     GROUP BY kp.id, kp.name
     ORDER BY wrong_count DESC
     LIMIT ?`,
    [userId, Math.max(toInt(limit, 5), 1)]
  );
}

/**
 * 查询用户针对某题目的最近对话历史
 * @returns {Promise<Array<{ role: string, content: string }>>}
 */
async function getAiConversations(userId, questionId, limit = 5, mode, sessionKey) {
  // NULL 安全等值：SQLite 的 `IS ?` → MySQL 的 `<=>`；通用答疑（questionId 为 null/0）查 question_id IS NULL 的会话
  const qid = questionId || null;
  // Model context uses recent, unflagged messages from the same learning mode.
  // Keep the legacy history endpoint's behavior when mode is not supplied.
  if (mode === 'speed' || mode === 'guide') {
    const rows = await q(
      `SELECT role, content, created_at FROM ai_conversations
       WHERE user_id = ? AND question_id <=> ? AND mode = ? AND flagged = 0${sessionKey ? ' AND session_key = ?' : ''}
       ORDER BY created_at DESC, id DESC LIMIT ?`,
      [userId, qid, mode, ...(sessionKey ? [sessionKey] : []), Math.max(toInt(limit, 5), 1)]
    );
    return rows.reverse();
  }
  return q(
    `SELECT role, content, created_at
     FROM ai_conversations
     WHERE user_id = ? AND question_id <=> ?
     ORDER BY created_at ASC
     LIMIT ?`,
    [userId, qid, Math.max(toInt(limit, 5), 1)]
  );
}

/**
 * 查询用户最近一条答题记录（用于获取用户所选答案）
 */
async function getUserLastAnswer(userId, questionId) {
  return one(
    `SELECT user_answer, is_correct
     FROM user_records
     WHERE user_id = ? AND question_id = ?
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId, questionId]
  );
}

/**
 * 保存一条 AI 对话记录
 */
async function saveAiMessage({ userId, questionId, sessionKey, role, content, flagged = 0, mode = 'speed' }) {
  const info = await run(
    'INSERT INTO ai_conversations (user_id, question_id, session_key, role, content, flagged, mode) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [userId, questionId || null, sessionKey, role, content, flagged ? 1 : 0, mode]
  );
  return { id: info.insertId };
}

// ============================================================
// 令牌吊销（refresh token 黑名单 + 用户级哨兵）
// ============================================================

/**
 * 吊销一个 jti（写入 revoked_tokens）。
 * expires_at 经 toUtcSqlStr 归一化：迁移前 authController 传 ISO 串（带 T/Z），
 * MySQL DATETIME 严格模式下会报错，这里做最后一道兜底（写入侧也已在 authController 修正）。
 */
async function revokeToken(jti, userId, expiresAt) {
  if (!jti) throw new Error('缺少令牌标识');
  const result = await run('INSERT IGNORE INTO revoked_tokens (jti, user_id, expires_at) VALUES (?, ?, ?)', [
      jti, userId, toUtcSqlStr(expiresAt) || utcNowStr(),
    ]);
  return result.affectedRows > 0;
}

/** 用户级吊销哨兵 jti：改密/注销时写入；签发时间早于该哨兵的令牌一律失效 */
const USER_REVOKE_PREFIX = 'user:';

/**
 * 全量吊销某用户的全部未过期令牌（改密 / 注销用）。
 *
 * 原理：黑名单是 jti 级的、无法枚举已签发但未记录的 jti，
 * 因此写入一条哨兵行 `jti='user:{id}'`，其 revoked_at 即"失效分界线"：
 * isTokenRevoked 对携带该用户 id 的校验会把 token.iat < 哨兵时间的会话判为已吊销。
 * - 零新增列、零新增表（旧库 CREATE TABLE IF NOT EXISTS 加不了列，见本文件头注释）；
 * - authMiddleware 原本每请求查一次 revoked_tokens，改为 jti+sentinel 一次 IN 查询，无额外往返；
 * - expires_at 给 now+7d（= 最长 refresh 有效期）：过期后哨兵行本次会话早已全部自然失效，可由后续清理任务回收。
 */
async function revokeAllUserTokens(userId) {
  if (!userId) return;
  {
    // 🔴 revoked_at 必须由应用侧时钟显式写入（不能用默认 UTC_TIMESTAMP()）：
    //    token 的 iat 由本机时钟签发（jsonwebtoken 取 Date.now），若截止时间取自
    //    数据库时钟，两钟存在偏差时（实测本机比 RDS 慢约 3s）"刚签发的新 token"
    //    会被误判为旧会话。同一时钟写 cutoff 才能保证判定一致。
    // 🔴 cutoff 取「当前秒 + 1」：判定为 iat < cutoff，因此同一秒内签发的旧 token
    //    （iat == 当前秒）也会被吊销；配套要求——本流程换发的新 token 必须用
    //    iat = 当前秒 + 1 签发（buildTokens 的 iatOffsetSec: 1），严格晚于截止线。
    //    否则"登录与改密发生在同一秒"时旧 token 会逃逸（冒烟实测过）。
    const now = new Date();
    await run('INSERT INTO revoked_tokens (jti, user_id, revoked_at, expires_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE revoked_at=GREATEST(DATE_ADD(revoked_at, INTERVAL 1 SECOND),VALUES(revoked_at)), expires_at=GREATEST(expires_at,VALUES(expires_at))', [
      `${USER_REVOKE_PREFIX}${userId}`,
      userId,
      toUtcSqlStr(new Date(now.getTime() + 1000)), // cutoff = 当前秒 + 1（见上）
      toUtcSqlStr(new Date(now.getTime() + 7 * 86400000)), // 最长 refresh 有效期后哨兵可清理
    ]);
    return sessionIssuedAt(userId);
  }
}

async function sessionIssuedAt(userId) {
  const row = await one('SELECT revoked_at FROM revoked_tokens WHERE jti=?', [`${USER_REVOKE_PREFIX}${userId}`]);
  const cutoff = row ? Date.parse(String(row.revoked_at).replace(' ', 'T') + 'Z') / 1000 : 0;
  return Math.max(Math.floor(Date.now()/1000), Number.isFinite(cutoff) ? cutoff : 0);
}

/**
 * 判断令牌是否已吊销。
 * @param {string} jti       令牌自身的 jti（精确命中即吊销）
 * @param {number} [userId]  令牌所属用户；传入则一并检查用户级哨兵
 * @param {number} [iat]     令牌签发时间（秒，JWT 标准 iat）；早于哨兵 revoked_at 即视为已吊销
 */
async function isTokenRevoked(jti, userId = null, iat = null) {
  const sentinel = userId != null ? `${USER_REVOKE_PREFIX}${userId}` : null;
  if (!jti && !sentinel) return false;
  const rows = await q(
    'SELECT jti, revoked_at FROM revoked_tokens WHERE jti IN (?, ?)',
    [jti || '', sentinel || '']
  );
  for (const r of rows) {
    if (jti && r.jti === jti) return true; // 该令牌被精确吊销（登出等）
    if (sentinel && r.jti === sentinel && iat != null) {
      // revoked_at 为 UTC 'YYYY-MM-DD HH:MM:SS'；iat 为秒。早于分界线 → 失效。
      const cutoff = Date.parse(String(r.revoked_at).replace(' ', 'T') + 'Z');
      if (Number.isFinite(cutoff) && Number(iat) * 1000 < cutoff) return true;
    }
  }
  return false;
}

// ============================================================
// 账户管理（2026-10 新增：修改密码 / 注销账户）
// ============================================================

/** 更新密码 hash（users 表无 updated_at 列，改密时间以哨兵行 revoked_at 为准） */
async function updateUserPassword(userId, passwordHash) {
  const info = await run('UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, userId]);
  return info.affectedRows > 0;
}

/**
 * 删除用户。users 的所有外键均为 ON DELETE CASCADE：
 * 一条语句会级联清空该用户的作答/错题/收藏/对话/画像/每日题/打卡/帖子
 * （⚠️ 帖子的评论与点赞、含他人对该帖的互动也会被级联删除——前端注销确认文案已注明）。
 */
async function deleteUser(userId) {
  const info = await run('DELETE FROM users WHERE id = ?', [userId]);
  return info.affectedRows > 0;
}

// ============================================================
// 留言反馈（2026-10 新增）
// ============================================================

async function saveFeedback(userId, content, contact) {
  const info = await run('INSERT INTO user_feedback (user_id, content, contact) VALUES (?, ?, ?)', [
    userId, content, contact || null,
  ]);
  return { id: info.insertId };
}

// ============================================================
// 弱点专练 & 学习统计
// ============================================================

/**
 * 获取用户薄弱知识点的题目
 */
async function getWeaknessQuestions(userId, count = 20) {
  const weakKps = await q(
    `SELECT kp.id, SUM(mb.wrong_count) AS weight FROM mistake_book mb JOIN questions q ON mb.question_id = q.id JOIN knowledge_points kp ON q.knowledge_point_id = kp.id WHERE mb.user_id = ? AND mb.mastered = 0 GROUP BY kp.id ORDER BY weight DESC LIMIT 10`,
    [userId]
  );
  if (weakKps.length === 0) return { questions: [], total: 0 };
  const kpIds = weakKps.map((k) => k.id);
  const p = kpIds.map(() => '?').join(',');
  const rows = await q(
    `SELECT q.id FROM questions q WHERE q.knowledge_point_id IN (${p}) ORDER BY RAND() LIMIT ?`,
    [...kpIds, Math.min(toInt(count, 20), 200)]
  );
  const ids = rows.map((r) => r.id);
  if (ids.length === 0) return { questions: [], total: 0 };
  const om = {};
  const ph = ids.map(() => '?').join(',');
  const opts = await q(`SELECT id, question_id, label, content FROM options WHERE question_id IN (${ph}) ORDER BY id`, ids);
  for (const o of opts) { if (!om[o.question_id]) om[o.question_id] = []; om[o.question_id].push(o); }
  // 批量取题目主体（原实现逐条 prepare/get，属 N+1；此处合并为单条 IN 查询，输出顺序保持一致）
  const fullRows = await q(
    `SELECT id, stem, question_type, difficulty, knowledge_point_id FROM questions WHERE id IN (${ph})`,
    ids
  );
  const fullMap = new Map(fullRows.map((f) => [f.id, f]));
  const questions = rows.map((r) => ({ ...fullMap.get(r.id), options: om[r.id] || [] }));
  return { questions, total: rows.length };
}

/** 获取用户学习时长统计 */
async function getUserStats(userId) {
  // 🔴 日界统一北京时间：created_at 存 UTC，+8h 对齐北京日界（SQLite 的 date(x,'+8 hours') → DATE(DATE_ADD(x, INTERVAL 8 HOUR))）
  const today = await one(
    `SELECT COALESCE(SUM(used_time),0) AS seconds FROM user_records WHERE user_id=? AND DATE(DATE_ADD(created_at, INTERVAL 8 HOUR))=DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR))`,
    [userId]
  );
  const week = await one(
    `SELECT COALESCE(SUM(used_time),0) AS seconds FROM user_records WHERE user_id=? AND created_at>=DATE_ADD(UTC_TIMESTAMP(), INTERVAL -7 DAY)`,
    [userId]
  );
  const total = await one(`SELECT COALESCE(SUM(used_time),0) AS seconds FROM user_records WHERE user_id=?`, [userId]);
  return { today: today?.seconds || 0, week: week?.seconds || 0, total: total?.seconds || 0 };
}

/** 获取连续打卡天数 */
async function getStreakDays(userId) {
  const dates = await q(
    `SELECT DISTINCT DATE(DATE_ADD(created_at, INTERVAL 8 HOUR)) AS d FROM user_records WHERE user_id=? ORDER BY d DESC`,
    [userId]
  );
  if (dates.length === 0) return 0;
  const today = beijingDateStr(0);
  const yesterday = beijingDateStr(-1);
  if (dates[0].d !== today && dates[0].d !== yesterday) return 0;
  let streak = 1;
  for (let i = 1; i < dates.length; i++) {
    const diff = (new Date(dates[i - 1].d) - new Date(dates[i].d)) / 86400000;
    if (Math.abs(diff - 1) < 0.1) streak++; else break;
  }
  return streak;
}

/** 获取今日答题数 */
async function getDailyStats(userId) {
  const today = await one(
    `SELECT COUNT(*) AS count FROM user_records WHERE user_id=? AND DATE(DATE_ADD(created_at, INTERVAL 8 HOUR))=DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 8 HOUR))`,
    [userId]
  );
  const streak = await getStreakDays(userId);
  return { todayCount: today?.count || 0, streak };
}

/**
 * 获取近 N 天每日答题正确率趋势（无答题的日期补 0）
 * @returns {Promise<Array<{date: string, correct: number, total: number, rate: number}>>}
 */
async function getAccuracyTrend(userId, days = 7) {
  // 🔴 日界统一北京时间：日期序列与 SQL 分组均按 UTC+8
  const start = beijingDateStr(-(days - 1));
  const rows = await q(
    `SELECT DATE(DATE_ADD(created_at, INTERVAL 8 HOUR)) AS d, COALESCE(SUM(is_correct),0) AS correct, COUNT(*) AS total
     FROM user_records
     WHERE user_id = ? AND DATE(DATE_ADD(created_at, INTERVAL 8 HOUR)) >= ?
     GROUP BY d ORDER BY d ASC`,
    [userId, start]
  );
  const map = new Map(rows.map((r) => [r.d, r]));
  const result = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = beijingDateStr(-i);
    const row = map.get(d);
    result.push(row
      ? { date: d, correct: row.correct, total: row.total, rate: Math.round((row.correct / row.total) * 100) }
      : { date: d, correct: 0, total: 0, rate: 0 });
  }
  return result;
}

// ============================================================
// 社区（自 communityController 下沉：该控制器曾是全后端唯一直写裸 SQL 的地方）
// ============================================================

/** 合法标签（与路由层校验、DDL 的 CHECK 保持一致） */
const COMMUNITY_TAGS = ['求助', '笔记', '经验'];

/**
 * 帖子列表（信息流）。tag 为空 = 全量（sort=hot 按热度排序）；否则按 tag 筛选。
 */
async function listPosts(userId, { tag, page = 1, size = 20, sort = 'new' } = {}) {
  const safeSize = Math.min(Math.max(toInt(size, 20), 1), 50);
  const safePage = Math.max(toInt(page, 1), 1);
  const offset = (safePage - 1) * safeSize;

  const where = tag && COMMUNITY_TAGS.includes(tag) ? 'WHERE p.tag = ?' : '';
  const order = sort === 'hot'
    ? 'ORDER BY (p.likes + p.comments_count * 2) DESC, p.created_at DESC'
    : 'ORDER BY p.created_at DESC';
  const params = tag && COMMUNITY_TAGS.includes(tag) ? [tag] : [];

  const rows = await q(
    `SELECT p.id, p.title, p.content, p.tag, p.likes, p.comments_count,
            p.created_at, u.username AS author,
            EXISTS(SELECT 1 FROM community_likes l WHERE l.post_id = p.id AND l.user_id = ?) AS liked_by_me
     FROM community_posts p
     JOIN users u ON u.id = p.user_id
     ${where}
     ${order}
     LIMIT ? OFFSET ?`,
    [userId, ...params, safeSize, offset]
  );

  const totalRow = await one(`SELECT COUNT(*) AS n FROM community_posts p ${where}`, params);

  return { list: rows, total: totalRow ? totalRow.n : 0, page: safePage, size: safeSize };
}

/** 发帖：返回新帖 id（积分结算留在控制器，保持"业务规则在控制器、SQL 在本层"的分工） */
async function createPost(userId, { title, content, tag }) {
  const info = await run(
    'INSERT INTO community_posts (user_id, title, content, tag) VALUES (?, ?, ?, ?)',
    [userId, title, content, tag]
  );
  return { id: info.insertId };
}

/** 帖子详情（含评论列表）；帖子不存在返回 null */
async function getPostDetail(userId, postId) {
  const post = await one(
    `SELECT p.id, p.title, p.content, p.tag, p.likes, p.comments_count,
            p.created_at, u.username AS author,
            EXISTS(SELECT 1 FROM community_likes l WHERE l.post_id = p.id AND l.user_id = ?) AS liked_by_me
     FROM community_posts p
     JOIN users u ON u.id = p.user_id
     WHERE p.id = ?`,
    [userId, postId]
  );
  if (!post) return null;

  const comments = await q(
    `SELECT c.id, c.content, c.created_at, u.username AS author
     FROM community_comments c
     JOIN users u ON u.id = c.user_id
     WHERE c.post_id = ?
     ORDER BY c.created_at ASC`,
    [postId]
  );

  return { ...post, comments };
}

/**
 * 点赞 / 取消点赞（toggle）。
 * 并发加固：整段包进事务 + SELECT ... FOR UPDATE 锁帖行，
 * 避免并发下 likes 计数漂移 / UNIQUE 冲突（原 SQLite 单连接同步实现天然串行）。
 * 返回 null 表示帖子不存在；authorId 供控制器结算作者积分（自己赞自己不结算）。
 */
async function toggleLikePost(userId, postId) {
  return tx(async () => {
    const post = await one('SELECT id, user_id, likes FROM community_posts WHERE id = ? FOR UPDATE', [postId]);
    if (!post) return null;

    const existing = await one(
      'SELECT id FROM community_likes WHERE post_id = ? AND user_id = ?',
      [postId, userId]
    );

    let liked;
    if (existing) {
      // 取消点赞（GREATEST 防并发下扣成负数）
      await run('DELETE FROM community_likes WHERE post_id = ? AND user_id = ?', [postId, userId]);
      await run('UPDATE community_posts SET likes = GREATEST(0, likes - 1) WHERE id = ?', [postId]);
      liked = false;
    } else {
      await run('INSERT INTO community_likes (post_id, user_id) VALUES (?, ?)', [postId, userId]);
      await run('UPDATE community_posts SET likes = likes + 1 WHERE id = ?', [postId]);
      liked = true;
    }

    const updated = await one('SELECT likes FROM community_posts WHERE id = ?', [postId]);
    return { liked, likes: updated.likes, authorId: post.user_id };
  });
}

/**
 * 删除自己的帖子（仅作者本人；comments/likes 外键级联清理）。
 * 返回是否删除成功；不区分"不存在/非本人"（避免泄露帖子归属）。
 */
async function removePost(userId, postId) {
  const info = await run('DELETE FROM community_posts WHERE id = ? AND user_id = ?', [postId, userId]);
  return info.affectedRows > 0;
}

/** 评论：帖存在校验 + 评论入库 + 计数 +1 放同一事务；帖子不存在返回 null */
async function addPostComment(userId, postId, content) {
  return tx(async () => {
    const post = await one('SELECT id FROM community_posts WHERE id = ? FOR UPDATE', [postId]);
    if (!post) return null;
    const info = await run(
      'INSERT INTO community_comments (post_id, user_id, content) VALUES (?, ?, ?)',
      [postId, userId, content]
    );
    await run('UPDATE community_posts SET comments_count = comments_count + 1 WHERE id = ?', [postId]);
    return { id: info.insertId };
  });
}

// ============================================================
// 导出
// ============================================================
module.exports = {
  sessionIssuedAt,
  // 用户
  findUserByUsername,
  findUserById,
  createUser,
  // 科目树
  getSubjectTree,
  // 题目
  queryQuestions,
  getQuestionById,
  // 答题
  addUserRecord,
  upsertMistakeBook,
  scheduleMistakeReview,
  getDueMistakes,
  // 收藏
  toggleFavorite,
  getFavorites,
  isQuestionFavorited,
  // 考试
  getRandomQuestions,
  getQuestionsAnswerMap,
  // 错题本
  getMistakeBook,
  masterMistake,
  // AI 答疑
  getQuestionContext,
  getUserWeakPoints,
  getAiConversations,
  getUserLastAnswer,
  saveAiMessage,
  revokeToken,
  revokeAllUserTokens,
  isTokenRevoked,
  // 账户管理（2026-10）
  updateUserPassword,
  deleteUser,
  saveFeedback,
  // 弱点专练 & 统计
  getWeaknessQuestions,
  getUserStats,
  getStreakDays,
  getDailyStats,
  getAccuracyTrend,
  // 社区（自 communityController 下沉，见各函数注释）
  listPosts,
  getPostDetail,
  createPost,
  removePost,
  toggleLikePost,
  addPostComment,
};
