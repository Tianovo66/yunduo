/**
 * docx 作业答案 → 知识库预设入库脚本
 * ============================================================
 * 🔴 2026-10 SQLite→MySQL 迁移后本脚本尚未移植（仍走 better-sqlite3），暂不可运行。
 *    "预设题库重灌"的现行路径：以本地 SQLite 为源、用 db/import-sqlite.js 导入 RDS；
 *    若未来要直接在 MySQL 上做幂等重灌（指纹去重），把本脚本移植到 db/pool 即可（逻辑不变）。
 *
 * 数据源：_docx_raw.txt（由 extract_docx.py 从
 *   D:\yun_duo\知识库\原始资料\飞行原理\homework_answers.docx 抽取，原文件只读不改动）
 * 产物：questions(source='preset_docx', review_status='approved')
 *        + 关联 chapters / knowledge_points / question_origins
 *
 * 题型判定：
 *   - 有选项 A-D 且有「答案：X」→ single / multiple（按答案字母数）
 *   - 仅「得分：X分」/ 无选项无答案（开放/拍照/计算题）→ essay
 *
 * 幂等：以 stem_fingerprint 唯一识别，重复运行只更新不新增；
 *       章节 / 知识点按 (subject, name) 去重。
 *
 * 运行：node db/seeds/import_homework_answers.js
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { initDatabase } = require('../init');
const { SINGLE, MULTIPLE, ESSAY } = require('../../constants/questionTypes');

const RAW = path.join(__dirname, '_docx_raw.txt');
const SUBJECT_NAME = '飞行原理';
const SOURCE_REF = 'homework_answers.docx';

const fp = (stem) => crypto.createHash('sha1').update(stem.trim()).digest('hex');

// ── 1. 解析文本 ───────────────────────────────────────────────
function parse(raw) {
  const lines = raw.split('\n');
  const chapters = [];
  let current = null;
  let curQ = null;

  const flushQ = () => {
    if (curQ && curQ.stem && curQ.stem.trim()) current.questions.push(curQ);
    curQ = null;
  };
  const flushCh = () => {
    if (current && current.questions.length) chapters.push(current);
    current = null;
  };

  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;

    // 章节标题：第X章 ...（支持 (1)/(2) 分册）
    if (/^第[一二三四五六七八九十百]+章(?:\s*.+)?$/.test(t)) {
      flushQ();
      flushCh();
      current = { heading: t, questions: [] };
      continue;
    }
    if (!current) continue; // 跳过文档标题等前言

    // 新题：数字序号开头
    const qm = t.match(/^(\d+)\.\s*(.*)$/);
    if (qm) {
      flushQ();
      let stem = qm[2].replace(/^\d+\.\s*/, ''); // 剥离可能的双重编号 1. 1.xxx
      curQ = { stem, options: [], answer: null, score: null, isScored: false };
      continue;
    }
    if (!curQ) continue;

    const om = t.match(/^\s*([A-Da-d])[.．、]\s*(.*)$/);
    if (om) {
      curQ.options.push({ label: om[1].toUpperCase(), content: om[2].trim() });
      continue;
    }
    const am = t.match(/^答案[:：]\s*(.*)$/);
    if (am) {
      curQ.answer = am[1].trim();
      continue;
    }
    const sm = t.match(/^得分[:：](\d+)分/);
    if (sm) {
      curQ.isScored = true;
      curQ.score = parseInt(sm[1], 10);
      continue;
    }
    // 其余视作题干续行
    curQ.stem += t;
  }
  flushQ();
  flushCh();
  return chapters;
}

// ── 2. 章节名 + 分册解析 ──────────────────────────────────────
function chapterNameAndSub(heading) {
  const m = heading.match(/^(第[一二三四五六七八九十百]+章)(?:\s*(.*))?$/);
  const part0 = m[1];
  const rest = (m[2] || '').trim();
  const sub = rest.match(/[（(](\d+)[）)]/);
  const subNum = sub ? sub[1] : null;
  const baseName = rest.replace(/[（(]\d+[）)]/, '').trim();
  const full = part0 + (baseName ? ' ' + baseName : '');
  return { full, subNum };
}

// ── 3. 入库 ───────────────────────────────────────────────────
function run(opts = {}) {
  if (!fs.existsSync(RAW)) {
    throw new Error(`未找到 ${RAW}，请先运行 extract_docx.py 抽取 docx 文本`);
  }
  const db = initDatabase();
  const raw = fs.readFileSync(RAW, 'utf8');
  const chapters = parse(raw);

  const getSubject = db.prepare('SELECT id FROM subjects WHERE name = ?');
  const insSubject = db.prepare('INSERT INTO subjects (name) VALUES (?)');
  let subject = getSubject.get(SUBJECT_NAME);
  if (!subject) subject = { id: Number(insSubject.run(SUBJECT_NAME).lastInsertRowid) };

  const getChapter = db.prepare('SELECT id FROM chapters WHERE subject_id = ? AND name = ?');
  const insChapter = db.prepare(
    'INSERT INTO chapters (subject_id, name, parent_id) VALUES (?, ?, ?)'
  );
  const getKp = db.prepare('SELECT id FROM knowledge_points WHERE chapter_id = ? AND name = ?');
  const insKp = db.prepare('INSERT INTO knowledge_points (chapter_id, name) VALUES (?, ?)');

  const findQ = db.prepare('SELECT id FROM questions WHERE stem_fingerprint = ?');
  const insQ = db.prepare(`
    INSERT INTO questions
      (stem, question_type, difficulty, correct_answer, explanation,
       knowledge_point_id, blank_count, score, source, review_status, stem_fingerprint)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?, 'preset_docx', 'approved', ?)
  `);
  const insOpt = db.prepare('INSERT INTO options (question_id, label, content) VALUES (?, ?, ?)');
  const insOrigin = db.prepare(`
    INSERT OR IGNORE INTO question_origins (question_id, source_type, source_ref)
    VALUES (?, 'preset_docx', ?)
  `);

  const stats = {
    chaptersCreated: 0,
    kpCreated: 0,
    choiceInserted: 0,
    essayInserted: 0,
    skipped: 0,
    optionsInserted: 0,
  };

  const ensureChapter = (name, parentId) => {
    const ex = getChapter.get(subject.id, name);
    if (ex) return ex.id;
    const id = Number(insChapter.run(subject.id, name, parentId).lastInsertRowid);
    stats.chaptersCreated += 1;
    return id;
  };
  const ensureKp = (chapterId, name) => {
    const ex = getKp.get(chapterId, name);
    if (ex) return ex.id;
    const id = Number(insKp.run(chapterId, name).lastInsertRowid);
    stats.kpCreated += 1;
    return id;
  };

  const txn = db.transaction(() => {
    if (opts.reset) {
      // 清空上一轮 preset_docx 题目（options / question_origins / daily_quiz_items
      // 均设了 ON DELETE CASCADE，会随题目一并删除），便于修正后重跑。
      db.prepare("DELETE FROM questions WHERE source = 'preset_docx'").run();
    }
    for (const ch of chapters) {
      const { full, subNum } = chapterNameAndSub(ch.heading);
      let attachId;
      if (subNum) {
        const parentId = ensureChapter(full, null);
        attachId = ensureChapter(`${full} （${subNum}）`, parentId);
      } else {
        attachId = ensureChapter(full, null);
      }
      const kpId = ensureKp(attachId, full);

      for (const q of ch.questions) {
        const fingerprint = fp(q.stem);
        if (findQ.get(fingerprint)) {
          stats.skipped += 1;
          continue;
        }

        let type;
        let correct;
        if (q.options.length > 0) {
          if (q.answer) {
            const m = q.answer.match(/^([A-Da-d]+)[.．]?\s*/);
            const letters = m ? m[1].toUpperCase() : '';
            if (letters.length > 1) {
              type = MULTIPLE;
              correct = letters;
            } else {
              type = SINGLE;
              correct = letters || q.options[0].label;
            }
          } else {
            type = SINGLE;
            correct = q.options[0].label; // 缺失答案时兜底为首项，避免空答案
          }
        } else {
          // 开放/拍照/计算题
          type = ESSAY;
          correct = '（开放题，需教师批阅）';
        }

        const score = type === ESSAY && q.score ? q.score : type === ESSAY ? 5 : 1;
        const info = insQ.run(
          q.stem.trim(),
          type,
          2,
          correct,
          null,
          kpId,
          score,
          fingerprint
        );
        const qid = Number(info.lastInsertRowid);
        for (const opt of q.options) {
          insOpt.run(qid, opt.label, opt.content);
          stats.optionsInserted += 1;
        }
        insOrigin.run(qid, SOURCE_REF);

        if (type === ESSAY) stats.essayInserted += 1;
        else stats.choiceInserted += 1;
      }
    }
  });
  txn();

  console.log('\n✅ 作业答案入库完成');
  console.log(`   章节新建:   ${stats.chaptersCreated}`);
  console.log(`   知识点新建: ${stats.kpCreated}`);
  console.log(`   选择题新增: ${stats.choiceInserted}`);
  console.log(`   大题新增:   ${stats.essayInserted}`);
  console.log(`   选项新增:   ${stats.optionsInserted}`);
  console.log(`   跳过(去重): ${stats.skipped}`);

  const dist = db
    .prepare("SELECT source, COUNT(*) AS c FROM questions WHERE source='preset_docx' GROUP BY source")
    .get();
  console.log(`   当前 preset_docx 题目总数: ${dist ? dist.c : 0}\n`);
}

if (require.main === module) {
  try {
    run({ reset: process.argv.includes('--reset') });
    process.exit(0);
  } catch (e) {
    console.error('❌ 入库失败:', e.message);
    process.exit(1);
  }
}

module.exports = { run, parse, chapterNameAndSub };
