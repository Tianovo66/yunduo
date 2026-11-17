/**
 * 学习域数据访问层 —— MySQL 版。
 *
 * 覆盖四块能力：
 *  1) 用户画像与成长体系（每日题量自选、积分/等级/连续打卡）
 *  2) 每日题集：从「预设知识库」采样生成，幂等，不调用任何 AI 出题模型
 *  3) 学习时间线：把学习行为合成为「用户 ↔ 云朵」的对话记录
 *  4) 学习进度推测：综合对话、学习任务、刷题、章节完成度
 *
 * 迁移说明（2026-10 SQLite→RDS MySQL）：全部函数 async；方言见各函数注释；
 * 并发语义修正（原「先查后写」依赖 SQLite 单连接同步原子性）：
 *   - getOrCreateDailySet：唯一键兜底改判 ER_DUP_ENTRY；
 *   - checkin：事务 + SELECT ... FOR UPDATE（防并发重复打卡刷分）；
 *   - saveDailyAnswer：firstTime 门控改为条件 UPDATE（AND answered_at IS NULL）+ affectedRows 判定。
 */
const { q, one, run, tx, toInt } = require('./pool');
const { POINTS, levelByPoints, clampDailyQuizCount, DAILY_QUIZ_DEFAULT } = require('../utils/growth');
// 🔴 日界统一北京时间（UTC+8，与服务器 TZ 无关）
const { beijingDateStr, beijingNowStr, addDaysStr } = require('../utils/dateTime');

// ============================================================
// 日期工具（统一走北京时间，避免 UTC 跨天导致"今日"错位）
// ============================================================

/** 返回 YYYY-MM-DD 形式的北京时间日期 */
function todayStr(date = new Date()) {
  return beijingDateStr(0);
}

/**
 * 把库内 `datetime('now')` 时代落库的 UTC 字符串转成本地时间字符串。
 * 迁移后 MySQL 侧仍是 UTC DATETIME 且 dateStrings:true 返回同格式字符串，
 * 因此本函数无需变化（时间线要和"今天/昨天"这种本地语义对齐）。
 */
function utcToLocalStr(s) {
  if (!s) return null;
  const t = Date.parse(String(s).replace(' ', 'T') + 'Z');
  if (!Number.isFinite(t)) return String(s);
  const d = new Date(t);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}:${pad(d.getSeconds())}`;
}

/** 两个 YYYY-MM-DD 之间相差的天数（b - a） */
function diffDays(a, b) {
  const ta = new Date(`${a}T00:00:00`).getTime();
  const tb = new Date(`${b}T00:00:00`).getTime();
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return NaN;
  return Math.round((tb - ta) / 86400000);
}

// ============================================================
// 1. 用户画像 / 成长体系
// ============================================================

/**
 * 读取画像；不存在则按默认值建档（幂等）。
 * @param {number} userId
 */
async function getOrCreateProfile(userId) {
  let row = await one('SELECT * FROM user_learning_profiles WHERE user_id = ?', [userId]);
  if (!row) {
    await run('INSERT IGNORE INTO user_learning_profiles (user_id, daily_quiz_count) VALUES (?, ?)', [
      userId, DAILY_QUIZ_DEFAULT,
    ]);
    row = await one('SELECT * FROM user_learning_profiles WHERE user_id = ?', [userId]);
  }
  return row;
}

/**
 * 更新每日题量。
 * 若当日题集已生成但一题未答，则同步重建，让新题量立刻生效；
 * 已开始作答则保留今日题集（避免答题中途题目被抽换），次日生效。
 * @returns {Promise<{dailyQuizCount:number, appliedToday:boolean}>}
 */
async function updateDailyQuizCount(userId, count) {
  const value = clampDailyQuizCount(count);
  await getOrCreateProfile(userId);
  await run(
    'UPDATE user_learning_profiles SET daily_quiz_count = ?, updated_at = UTC_TIMESTAMP() WHERE user_id = ?',
    [value, userId]
  );

  let appliedToday = true;
  const date = todayStr();
  const set = await one('SELECT id, count FROM daily_quiz_sets WHERE user_id = ? AND quiz_date = ?', [userId, date]);
  if (set) {
    const answered = (await one(
      'SELECT COUNT(*) AS c FROM daily_quiz_items WHERE set_id = ? AND answered_at IS NOT NULL',
      [set.id]
    )).c;
    if (answered > 0) {
      appliedToday = false; // 今日已开答，改动次日生效
    } else if (set.count !== value) {
      await run('DELETE FROM daily_quiz_sets WHERE id = ?', [set.id]); // items 级联删除
    }
  }
  return { dailyQuizCount: value, appliedToday };
}

/** 追加积分（不做等级落库，等级由积分实时推导，避免两处状态不一致） */
async function addPoints(userId, delta) {
  if (!delta) return;
  await getOrCreateProfile(userId);
  await run(
    'UPDATE user_learning_profiles SET points = GREATEST(0, points + ?), updated_at = UTC_TIMESTAMP() WHERE user_id = ?',
    [Math.floor(delta), userId]
  );
  // 等级列仅作冗余快照，便于后台直接排序/统计
  const row = await one('SELECT points FROM user_learning_profiles WHERE user_id = ?', [userId]);
  await run('UPDATE user_learning_profiles SET level = ? WHERE user_id = ?', [
    levelByPoints(row.points).level,
    userId,
  ]);
}

/**
 * 每日打卡。同日重复调用不重复加分。
 *
 * 并发加固：事务 + SELECT ... FOR UPDATE 锁画像行，
 * 防并发双请求同时通过「今天未打卡」判断、重复加分（原 SQLite 单连接同步下天然串行）。
 * @returns {Promise<{alreadyCheckedIn:boolean, streak:number, gained:number, points:number}>}
 */
async function checkin(userId) {
  await getOrCreateProfile(userId);
  const date = todayStr();
  return tx(async () => {
    const profile = await one('SELECT * FROM user_learning_profiles WHERE user_id = ? FOR UPDATE', [userId]);
    if (profile.last_checkin_date === date) {
      return {
        alreadyCheckedIn: true,
        streak: profile.streak,
        gained: 0,
        points: profile.points,
      };
    }

    const gap = profile.last_checkin_date ? diffDays(profile.last_checkin_date, date) : null;
    const streak = gap === 1 ? profile.streak + 1 : 1; // 断签归 1

    let gained = POINTS.CHECKIN;
    if (streak > 0 && streak % 7 === 0) gained += POINTS.STREAK_WEEK_BONUS;

    await run(
      'UPDATE user_learning_profiles SET streak = ?, last_checkin_date = ?, updated_at = UTC_TIMESTAMP() WHERE user_id = ?',
      [streak, date, userId]
    );
    // 打卡明细（2026-10 新增，日历数据源）。
    // 用普通 INSERT 而非 INSERT IGNORE：本事务已 FOR UPDATE 独占 profile 行，
    // 同日并发第二次请求会在上面 alreadyCheckedIn 分支提前返回、走不到这里；
    // 而 INSERT IGNORE 会把 FK/截断类错误降级为 warning 静默丢行（见 db/pool.js 说明）。
    await run('INSERT INTO user_checkins (user_id, checkin_date) VALUES (?, ?)', [userId, date]);
    await addPoints(userId, gained); // ALS：自动落到本事务连接

    const after = await one('SELECT points FROM user_learning_profiles WHERE user_id = ?', [userId]);
    return { alreadyCheckedIn: false, streak, gained, points: after.points, date };
  });
}

/**
 * 打卡状态 + 区间打卡明细（打卡日历数据源）。
 *
 * 数据由两部分组成：
 *   - actual   ：user_checkins 真实逐日记录（2026-10 上线后写入）
 *   - inferred ：由 profile 的 last_checkin_date + streak 精确推演的"当前连续段"
 *                （旧系统只存这两个标量，这段历史是可确定还原的，非猜测）；
 *                仅返回与请求区间相交且 actual 中没有的日期
 * 诚实边界：inferred 之前更早的历史不可还原；historyStartsAt = MIN(actual) 供前端标注。
 *
 * @param {number} userId
 * @param {string} from 'YYYY-MM-DD'（含）
 * @param {string} to   'YYYY-MM-DD'（含）
 */
async function getCheckins(userId, from, to) {
  const profile = await getOrCreateProfile(userId);
  const today = todayStr();

  const rows = await q(
    "SELECT DATE_FORMAT(checkin_date, '%Y-%m-%d') AS d FROM user_checkins WHERE user_id = ? AND checkin_date BETWEEN ? AND ? ORDER BY checkin_date",
    [userId, from, to]
  );
  const actual = rows.map((r) => r.d);
  const actualSet = new Set(actual);

  const inferred = [];
  const last = profile.last_checkin_date; // DATE 列 + dateStrings → 'YYYY-MM-DD'
  if (last && profile.streak > 0) {
    for (let i = 0; i < profile.streak; i += 1) {
      const d = addDaysStr(last, -i);
      if (d && d >= from && d <= to && !actualSet.has(d)) inferred.push(d);
    }
    inferred.reverse();
  }

  const minRow = await one('SELECT MIN(checkin_date) AS d FROM user_checkins WHERE user_id = ?', [userId]);

  return {
    today,          // 服务端认定的"今天"（北京时间）——前端不要用设备时钟点格子
    from,
    to,
    actual,
    inferred,
    streak: profile.streak || 0,     // 权威连续天数（跨月）
    checkedInToday: last === today,
    historyStartsAt: minRow && minRow.d ? String(minRow.d) : null, // actual 明细的最早日期；之前从未记录
  };
}

// ============================================================
// 2. 每日题集（预设知识库采样，无 AI）
// ============================================================

/**
 * 计算候选章节：优先学生 syllabus_progress 中"正在学 / 已学"的章节；
 * 没有学习进度记录时回退为全库（新用户冷启动）。
 * @returns {Promise<number[]>} 章节 ID 列表，空数组代表不限制
 */
async function candidateChapterIds(userId) {
  const rows = await q(
    "SELECT chapter_id FROM syllabus_progress WHERE user_id = ? AND status IN ('learning','done') ORDER BY order_index",
    [userId]
  );
  return rows.map((r) => r.chapter_id);
}

/**
 * 从题库采样题目 ID。
 * 优先级：未做过的题 > 做错过的题 > 任意题；均在候选章节内（若有）。
 */
async function sampleQuestionIds(userId, count, chapterIds) {
  const scopeSql = chapterIds.length
    ? `AND q.knowledge_point_id IN (SELECT id FROM knowledge_points WHERE chapter_id IN (${chapterIds
        .map(() => '?')
        .join(',')}))`
    : '';
  const scopeParams = chapterIds.length ? chapterIds : [];

  const picked = [];
  const seen = new Set();

  const push = (rows) => {
    for (const r of rows) {
      if (picked.length >= count) break;
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      picked.push(r.id);
    }
  };

  // 第一优先：预设知识库中该生从未作答过的题
  push(
    await q(
      `SELECT q.id FROM questions q
       WHERE q.review_status = 'approved' ${scopeSql}
         AND q.id NOT IN (SELECT question_id FROM user_records WHERE user_id = ?)
       ORDER BY (q.source = 'preset_docx') DESC, RAND() LIMIT ?`,
      [...scopeParams, userId, toInt(count, 20)]
    )
  );

  // 第二优先：错题（巩固）
  if (picked.length < count) {
    push(
      await q(
        `SELECT q.id FROM questions q
         JOIN mistake_book mb ON mb.question_id = q.id AND mb.user_id = ? AND mb.mastered = 0
         WHERE q.review_status = 'approved' ${scopeSql}
         ORDER BY mb.wrong_count DESC, RAND() LIMIT ?`,
        [userId, ...scopeParams, toInt(count - picked.length, 1)]
      )
    );
  }

  // 兜底：放宽章节限制，保证题量凑满（题库不足时自然少于目标值）
  if (picked.length < count) {
    push(
      await q(
        `SELECT q.id FROM questions q WHERE q.review_status = 'approved'
         ORDER BY (q.source = 'preset_docx') DESC, RAND() LIMIT ?`,
        [toInt(count * 2, 40)]
      )
    );
  }

  return picked.slice(0, count);
}

/**
 * 获取（必要时生成）今日题集。幂等：同一用户同一天只生成一次。
 * 并发兜底：UNIQUE(user_id, quiz_date) 抢跑失败（ER_DUP_ENTRY）则直接读已存在的那份。
 * @param {number} userId
 * @param {string} [date]
 */
async function getOrCreateDailySet(userId, date = todayStr()) {
  const existing = await one('SELECT * FROM daily_quiz_sets WHERE user_id = ? AND quiz_date = ?', [userId, date]);
  if (existing) return existing;

  const profile = await getOrCreateProfile(userId);
  const target = clampDailyQuizCount(profile.daily_quiz_count);
  const chapterIds = await candidateChapterIds(userId);
  const ids = await sampleQuestionIds(userId, target, chapterIds);

  try {
    await tx(async () => {
      const info = await run(
        `INSERT INTO daily_quiz_sets (user_id, quiz_date, chapter_ids, count, status, generated_by)
         VALUES (?, ?, ?, ?, 'ready', 'preset_sampler')`,
        [userId, date, chapterIds.length ? JSON.stringify(chapterIds) : null, ids.length]
      );
      const setId = info.insertId;
      // 多行 INSERT 一次写入（替代逐条 forEach：本地隧道下省 N 个 RTT）
      if (ids.length > 0) {
        const values = ids.map(() => '(?, ?, ?)').join(',');
        const flat = [];
        ids.forEach((qid, i) => flat.push(setId, qid, i + 1));
        await run(`INSERT INTO daily_quiz_items (set_id, question_id, seq) VALUES ${values}`, flat);
      }
    });
  } catch (e) {
    // 唯一键抢跑失败 → 读已存在的那份；其它错误原样抛出（原实现盲目 catch 会吞真实故障）
    if (e.code === 'ER_DUP_ENTRY') {
      const again = await one('SELECT * FROM daily_quiz_sets WHERE user_id = ? AND quiz_date = ?', [userId, date]);
      if (again) return again;
    }
    throw e;
  }

  return one('SELECT * FROM daily_quiz_sets WHERE user_id = ? AND quiz_date = ?', [userId, date]);
}

/**
 * 读取今日题集明细（C 端视角：未作答的题不下发 correct_answer / explanation）。
 */
async function getDailySetDetail(userId, date = todayStr()) {
  const set = await getOrCreateDailySet(userId, date);
  const items = await q(
    `SELECT i.id AS item_id, i.question_id, i.seq, i.student_answer, i.is_correct, i.answered_at,
            q.stem, q.question_type, q.difficulty, q.blank_count, q.score, q.knowledge_point_id,
            q.correct_answer, q.explanation,
            kp.name AS knowledge_point_name, ch.name AS chapter_name
     FROM daily_quiz_items i
     JOIN questions q ON q.id = i.question_id
     LEFT JOIN knowledge_points kp ON kp.id = q.knowledge_point_id
     LEFT JOIN chapters ch ON ch.id = kp.chapter_id
     WHERE i.set_id = ? ORDER BY i.seq`,
    [set.id]
  );

  const ids = items.map((i) => i.question_id);
  const optionsMap = {};
  if (ids.length) {
    const ph = ids.map(() => '?').join(',');
    const opts = await q(`SELECT id, question_id, label, content FROM options WHERE question_id IN (${ph}) ORDER BY id`, ids);
    for (const opt of opts) {
      (optionsMap[opt.question_id] ||= []).push(opt);
    }
  }

  const answered = items.filter((i) => i.answered_at).length;
  const correct = items.filter((i) => i.is_correct === 1).length;

  return {
    set,
    date,
    total: items.length,
    answered,
    correct,
    finished: items.length > 0 && answered >= items.length,
    items: items.map((i) => ({ ...i, options: optionsMap[i.question_id] || [] })),
  };
}

/**
 * 回写单题作答结果到题集明细。
 *
 * 🔴 幽灵作答防护（2026-08-08，迁移时保持）：官方答案只认首次提交。
 *    重复提交 / 「再练一遍」重答一律不覆盖 daily_quiz_items。
 *    并发加固：门控从「先读后写」改为条件 UPDATE（AND answered_at IS NULL），
 *    由 affectedRows 判定是否首次写入 —— 并发双提交时只有一个能成功写入。
 */
async function saveDailyAnswer(userId, questionId, studentAnswer, isCorrect, date = todayStr()) {
  const set = await one('SELECT id FROM daily_quiz_sets WHERE user_id = ? AND quiz_date = ?', [userId, date]);
  if (!set) return { inSet: false, firstTime: false, setFinished: false };

  const item = await one('SELECT * FROM daily_quiz_items WHERE set_id = ? AND question_id = ?', [set.id, questionId]);
  if (!item) return { inSet: false, firstTime: false, setFinished: false };

  let firstTime = false;
  if (!item.answered_at) {
    const upd = await run(
      "UPDATE daily_quiz_items SET student_answer = ?, is_correct = ?, answered_at = UTC_TIMESTAMP() WHERE id = ? AND answered_at IS NULL",
      [String(studentAnswer ?? ''), isCorrect ? 1 : 0, item.id]
    );
    firstTime = upd.affectedRows > 0;
  }

  const stat = await one(
    'SELECT COUNT(*) AS total, SUM(CASE WHEN answered_at IS NOT NULL THEN 1 ELSE 0 END) AS answered FROM daily_quiz_items WHERE set_id = ?',
    [set.id]
  );
  const setFinished = stat.total > 0 && stat.answered >= stat.total;
  return { inSet: true, firstTime, setFinished, justFinished: firstTime && setFinished };
}

// ============================================================
// 3. 学习时间线（合成"用户 ↔ 云朵"对话记录）
// ============================================================

/**
 * 汇总近期学习行为，输出可直接渲染成聊天气泡的时间线。
 * @param {number} userId
 * @param {number} [days=7] 回溯天数
 * @param {number} [limit=30] 最多返回条数（按时间正序返回最后 limit 条）
 */
async function getLearningTimeline(userId, days = 7, limit = 30) {
  const since = todayStr(new Date(Date.now() - days * 86400000));
  const events = [];

  // (a) 真实的云朵问答记录（若已有历史数据）
  // 原 `datetime('now', ?)` 的 '-N day' 字符串参数 → 带符号数字 + INTERVAL ? DAY
  for (const row of await q(
    `SELECT id, role, content, created_at FROM ai_conversations
     WHERE user_id = ? AND created_at >= DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? DAY) ORDER BY created_at DESC LIMIT 40`,
    [userId, -toInt(days, 7)]
  )) {
    events.push({
      id: `ai-${row.id}`,
      role: row.role === 'user' ? 'user' : 'agent',
      kind: 'chat',
      content: row.content,
      at: utcToLocalStr(row.created_at),
    });
  }

  // (b) 每日刷题：一问一答成对出现，读起来就是一段学习复盘
  for (const row of await q(
    `SELECT s.quiz_date, s.count,
            (SELECT COUNT(*) FROM daily_quiz_items i WHERE i.set_id = s.id AND i.answered_at IS NOT NULL) AS answered,
            (SELECT COUNT(*) FROM daily_quiz_items i WHERE i.set_id = s.id AND i.is_correct = 1) AS correct,
            (SELECT MAX(answered_at) FROM daily_quiz_items i WHERE i.set_id = s.id) AS last_at
     FROM daily_quiz_sets s
     WHERE s.user_id = ? AND s.quiz_date >= ? ORDER BY s.quiz_date DESC`,
    [userId, since]
  )) {
    if (!row.answered) continue;
    // 刷题复盘统一锚到当日晚间，保证「打卡 → 答疑 → 刷题复盘」的叙事顺序稳定
    const at = `${row.quiz_date} 20:00:00`;
    const rate = row.answered ? Math.round((row.correct / row.answered) * 100) : 0;
    events.push({
      id: `quiz-u-${row.quiz_date}`,
      role: 'user',
      kind: 'quiz',
      content: `我做完了 ${row.answered}/${row.count} 道每日题。`,
      at,
    });
    events.push({
      id: `quiz-a-${row.quiz_date}`,
      role: 'agent',
      kind: 'quiz',
      content:
        rate >= 90
          ? `${row.quiz_date} 正确率 ${rate}%，稳得很，这一块可以放心往下推进了。`
          : rate >= 60
            ? `${row.quiz_date} 正确率 ${rate}%，整体在线。错的那几道我记进错题本了，回头再碰一次就吃透了。`
            : `${row.quiz_date} 正确率 ${rate}%，这批题偏难。别慌，我们先把错题过一遍，明天题量可以调小一点。`,
      at,
    });
  }

  // (c) 章节推进（date() 本就是 MySQL 语法，原样保留）
  for (const row of await q(
    `SELECT sp.chapter_id, sp.status, sp.last_studied_at, ch.name
     FROM syllabus_progress sp JOIN chapters ch ON ch.id = sp.chapter_id
     WHERE sp.user_id = ? AND sp.last_studied_at IS NOT NULL AND date(sp.last_studied_at) >= ?
     ORDER BY sp.last_studied_at DESC LIMIT 10`,
    [userId, since]
  )) {
    events.push({
      id: `chap-${row.chapter_id}`,
      role: 'agent',
      kind: 'chapter',
      content:
        row.status === 'done'
          ? `《${row.name}》已经学完啦，我把它标成已掌握了。`
          : `你正在学《${row.name}》，今天的题我会优先从这一章里挑。`,
      at: utcToLocalStr(row.last_studied_at),
    });
  }

  // (d) 打卡连击
  const profile = await getOrCreateProfile(userId);
  if (profile.last_checkin_date && profile.last_checkin_date >= since && profile.streak > 0) {
    events.push({
      id: `checkin-${profile.last_checkin_date}`,
      role: 'agent',
      kind: 'checkin',
      content: `连续打卡 ${profile.streak} 天，积分 ${profile.points}。这个节奏保持住。`,
      at: `${profile.last_checkin_date} 08:00:00`,
    });
  }

  events.sort((a, b) => String(a.at).localeCompare(String(b.at)));
  const tail = events.slice(-limit);

  // 冷启动：没有任何学习行为时，给一句开场白，避免首页出现空白对话框
  if (tail.length === 0) {
    return [
      {
        id: 'welcome',
        role: 'agent',
        kind: 'welcome',
        content: '嗨，我是云朵。还没看到你的学习记录，先去做一组每日题吧，我会一路记着你的进度。',
        at: beijingNowStr(),
      },
    ];
  }
  return tail;
}

// ============================================================
// 4. 学习进度推测
// ============================================================

/**
 * 综合四路信号推测学习进度：
 *  章节完成度 40% + 今日刷题 30% + 学习任务(连续打卡) 20% + 对话活跃 10%
 * @param {number} userId
 */
async function inferLearningProgress(userId) {
  const profile = await getOrCreateProfile(userId);
  const date = todayStr();

  // 章节完成度
  const chapterTotalRow = await one('SELECT COUNT(*) AS c FROM chapters');
  const spRow = await one(
    `SELECT SUM(CASE WHEN status='done' THEN 1 ELSE 0 END) AS done,
            SUM(CASE WHEN status='learning' THEN 1 ELSE 0 END) AS learning,
            COUNT(*) AS tracked
     FROM syllabus_progress WHERE user_id = ?`,
    [userId]
  );
  const chapterTotal = chapterTotalRow.c || 0;
  const chapterDone = spRow.done || 0;
  const chapterLearning = spRow.learning || 0;
  // 未建立教学进度时，用"做过题的章节数"近似替代，保证新用户也有可读的进度
  let chapterRatio = 0;
  if (chapterTotal > 0) {
    if (spRow.tracked > 0) {
      chapterRatio = (chapterDone + chapterLearning * 0.5) / chapterTotal;
    } else {
      const touched = (await one(
        `SELECT COUNT(DISTINCT kp.chapter_id) AS c FROM user_records ur
         JOIN questions q ON q.id = ur.question_id
         JOIN knowledge_points kp ON kp.id = q.knowledge_point_id
         WHERE ur.user_id = ?`,
        [userId]
      )).c;
      chapterRatio = (touched * 0.5) / chapterTotal;
    }
  }

  // 今日刷题完成度
  const setRow = await one(
    `SELECT s.count,
            (SELECT COUNT(*) FROM daily_quiz_items i WHERE i.set_id = s.id AND i.answered_at IS NOT NULL) AS answered,
            (SELECT COUNT(*) FROM daily_quiz_items i WHERE i.set_id = s.id AND i.is_correct = 1) AS correct
     FROM daily_quiz_sets s WHERE s.user_id = ? AND s.quiz_date = ?`,
    [userId, date]
  );
  const quizTotal = setRow ? setRow.count : clampDailyQuizCount(profile.daily_quiz_count);
  const quizAnswered = setRow ? setRow.answered : 0;
  const quizCorrect = setRow ? setRow.correct : 0;
  const quizRatio = quizTotal > 0 ? Math.min(1, quizAnswered / quizTotal) : 0;

  // 学习任务（连续打卡，以 7 天为满）
  const taskRatio = Math.min(1, (profile.streak || 0) / 7);

  // 对话活跃（近 7 天，10 条为满）
  const chatCount = (await one(
    "SELECT COUNT(*) AS c FROM ai_conversations WHERE user_id = ? AND created_at >= DATE_ADD(UTC_TIMESTAMP(), INTERVAL -7 DAY)",
    [userId]
  )).c;
  const chatRatio = Math.min(1, chatCount / 10);

  const overall = Math.round(
    (chapterRatio * 0.4 + quizRatio * 0.3 + taskRatio * 0.2 + chatRatio * 0.1) * 100
  );

  const stage =
    overall >= 75 ? '冲刺阶段' : overall >= 45 ? '稳步推进' : overall >= 15 ? '起步爬坡' : '刚刚起步';

  // 当前章节：优先画像里显式指定，其次取最近学习的一章
  let currentChapter = null;
  if (profile.current_chapter_id) {
    currentChapter = await one('SELECT id, name FROM chapters WHERE id = ?', [profile.current_chapter_id]);
  }
  if (!currentChapter) {
    currentChapter = await one(
      `SELECT ch.id, ch.name FROM syllabus_progress sp JOIN chapters ch ON ch.id = sp.chapter_id
       WHERE sp.user_id = ? AND sp.status = 'learning' ORDER BY sp.last_studied_at DESC LIMIT 1`,
      [userId]
    );
  }

  const accuracy = quizAnswered > 0 ? Math.round((quizCorrect / quizAnswered) * 100) : null;

  const suggestion =
    quizRatio < 1
      ? `今天还剩 ${Math.max(0, quizTotal - quizAnswered)} 道题，趁热做完更容易记住。`
      : accuracy !== null && accuracy < 60
        ? '今日题已完成，但正确率偏低，建议先过一遍错题本。'
        : chapterRatio < 0.3
          ? '基础节奏不错，可以在「我的-学习进度」里把已学章节标一下，我出题会更贴合你的进度。'
          : '今日任务已完成，保持这个节奏就好。';

  return {
    overall,
    stage,
    currentChapter: currentChapter || null,
    accuracy,
    signals: [
      {
        key: 'chapter',
        label: '章节完成度',
        value: Math.round(chapterRatio * 100),
        detail: chapterTotal ? `${chapterDone}/${chapterTotal} 章已学完` : '暂无章节数据',
      },
      {
        key: 'quiz',
        label: '今日刷题',
        value: Math.round(quizRatio * 100),
        detail: `${quizAnswered}/${quizTotal} 题`,
      },
      {
        key: 'task',
        label: '学习任务',
        value: Math.round(taskRatio * 100),
        detail: `连续打卡 ${profile.streak || 0} 天`,
      },
      {
        key: 'chat',
        label: '答疑互动',
        value: Math.round(chatRatio * 100),
        detail: `近 7 天 ${chatCount} 条对话`,
      },
    ],
    suggestion,
  };
}

module.exports = {
  todayStr,
  diffDays,
  utcToLocalStr,
  getOrCreateProfile,
  updateDailyQuizCount,
  addPoints,
  checkin,
  getCheckins,
  getOrCreateDailySet,
  getDailySetDetail,
  saveDailyAnswer,
  getLearningTimeline,
  inferLearningProgress,
};
