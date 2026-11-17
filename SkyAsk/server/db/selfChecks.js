const db = require('./pool');
const { toUtcSqlStr } = require('../utils/dateTime');
const { fail, timestamp } = require('../utils/selfChecks');
// New evidence timestamps keep milliseconds so fast consecutive attempts don't reorder by UUID.
const sqlDate = value => value ? `${toUtcSqlStr(new Date(timestamp(value)))}.${String(new Date(timestamp(value)).getUTCMilliseconds()).padStart(3, '0')}` : null;
const get = (userId, id) => db.one('SELECT * FROM learning_checks WHERE id=? AND user_id=?', [id, userId]);
module.exports = {
  get,
  async create(row, now) {
    return db.tx(async () => {
      if (row.parent_id) {
        await db.one('SELECT id FROM learning_checks WHERE id=? AND user_id=? FOR UPDATE', [row.parent_id, row.user_id]);
        const child = await db.one('SELECT * FROM learning_checks WHERE parent_id=? AND user_id=? AND purpose=? ORDER BY created_at DESC, sequence_no DESC LIMIT 1', [row.parent_id, row.user_id, row.purpose]);
        if (child?.result_json) throw fail(409, '这次关联自测已完成，请从最新记录继续');
        if (child && timestamp(child.expires_at) > now) return child;
      }
      await db.run(`INSERT INTO learning_checks
        (id,user_id,topic,purpose,difficulty,parent_id,stem,question_token,tool_question_id,hint_text,answer_unit,assumptions_json,expires_at,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [row.id, row.user_id, row.topic, row.purpose, row.difficulty, row.parent_id,
        row.stem, row.question_token, row.tool_question_id, row.hint_text, row.answer_unit, JSON.stringify(row.assumptions_json), sqlDate(row.expires_at), sqlDate(row.created_at)]);
      return row;
    });
  },
  async lock(userId, id, fn) {
    return db.tx(async () => {
      const row = await db.one('SELECT * FROM learning_checks WHERE id=? AND user_id=? FOR UPDATE', [id, userId]);
      if (!row) throw fail(404, '未找到当前账号的这道自测');
      return fn(row);
    });
  },
  saveHint: row => db.run('UPDATE learning_checks SET hint_used=1 WHERE id=? AND user_id=?', [row.id, row.user_id]),
  saveResult: (row, result) => db.run(`UPDATE learning_checks SET result_json=?,evidence_code=?,graded_at=?,review_due_at=? WHERE id=? AND user_id=?`,
    [JSON.stringify(result), result.evidence_code, sqlDate(result.graded_at), sqlDate(result.review_due_at), row.id, row.user_id]),
  async list(userId) {
    const [recent, counts] = await Promise.all([
      db.q('SELECT * FROM learning_checks WHERE user_id=? ORDER BY created_at DESC, sequence_no DESC LIMIT 20', [userId]),
      db.q('SELECT evidence_code,COUNT(*) AS total FROM learning_checks WHERE user_id=? AND graded_at IS NOT NULL GROUP BY evidence_code', [userId]),
    ]);
    return { recent, counts: Object.fromEntries(counts.map(r => [r.evidence_code, Number(r.total)])) };
  },
  latestGraded: userId => db.q(`SELECT c.* FROM learning_checks c WHERE c.user_id=? AND c.graded_at IS NOT NULL AND NOT EXISTS
    (SELECT 1 FROM learning_checks n WHERE n.user_id=c.user_id AND n.topic=c.topic AND n.graded_at IS NOT NULL
      AND (n.graded_at>c.graded_at OR (n.graded_at=c.graded_at AND n.sequence_no>c.sequence_no)))`, [userId]),
};
