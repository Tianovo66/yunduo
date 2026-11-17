const db = require('./pool');
const { toUtcSqlStr } = require('../utils/dateTime');
const { parse } = require('../services/learningEvidence');
const sqlTime = value => toUtcSqlStr(value);
function plan(row) { return row ? { ...row, config: parse(row.config_json), evidence: parse(row.evidence_json), tasks: parse(row.tasks_json),events:parse(row.events_json) || [] } : null; }
function session(row) { return row ? { ...row, question: parse(row.question_json), state: parse(row.state_json) } : null; }
const getPlan = async (user, id, lock = false) => plan(await db.one(`SELECT * FROM learning_plans WHERE user_id=? AND id=?${lock ? ' FOR UPDATE' : ''}`, [user, id]));
const getSession = async (user, id, lock = false) => session(await db.one(`SELECT * FROM learning_exercise_sessions WHERE user_id=? AND id=?${lock ? ' FOR UPDATE' : ''}`, [user, id]));
module.exports = {
  tx: db.tx, getPlan, getSession,
  async getTopic(id) { return db.one(`SELECT kp.id,kp.name,ch.name AS chapter_name,s.id AS subject_id,s.name AS subject_name
    FROM knowledge_points kp JOIN chapters ch ON ch.id=kp.chapter_id JOIN subjects s ON s.id=ch.subject_id WHERE kp.id=?`, [id]); },
  async reserveWorkflowCall(limit) {
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10),bucket='coze:learning:global';
    await db.tx(async()=>{
      await db.run('INSERT INTO security_daily_usage (bucket,usage_day,used) VALUES (?,?,0) ON DUPLICATE KEY UPDATE used=used',[bucket,day]);
      const row=await db.one('SELECT used FROM security_daily_usage WHERE bucket=? AND usage_day=? FOR UPDATE',[bucket,day]);
      if(Number(row.used)>=limit)throw Object.assign(new Error('今日知识库命题与评价调用已达到配置上限'),{statusCode:429});
      await db.run('UPDATE security_daily_usage SET used=used+1 WHERE bucket=? AND usage_day=?',[bucket,day]);
    });
  },
  async evidence(user, options, now) {
    const filter = options.subject_id == null ? '' : ' AND s.id=?';
    const params = options.subject_id == null ? [] : [options.subject_id];
    const topics = await db.q(`SELECT kp.id,kp.name,ch.name AS chapter_name,s.id AS subject_id,s.name AS subject_name,
      (SELECT COUNT(*) FROM questions q WHERE q.knowledge_point_id=kp.id AND q.review_status='approved') AS available_questions,
      (SELECT GROUP_CONCAT(DISTINCT q.question_type ORDER BY q.question_type) FROM questions q WHERE q.knowledge_point_id=kp.id AND q.review_status='approved') AS available_types,
      (SELECT COUNT(*) FROM mistake_book mb JOIN questions mq ON mq.id=mb.question_id WHERE mb.user_id=? AND mq.knowledge_point_id=kp.id AND mb.mastered=0 AND mb.next_review_at<=?) AS due_questions
      FROM knowledge_points kp JOIN chapters ch ON ch.id=kp.chapter_id JOIN subjects s ON s.id=ch.subject_id WHERE 1=1${filter} ORDER BY s.id,ch.id,kp.id LIMIT 1001`,
    [user, sqlTime(now), ...params]);
    const counts=await db.q(`SELECT q.knowledge_point_id AS topic_id,q.question_type,COUNT(*) AS n FROM questions q
      JOIN knowledge_points kp ON kp.id=q.knowledge_point_id JOIN chapters ch ON ch.id=kp.chapter_id JOIN subjects s ON s.id=ch.subject_id
      WHERE q.review_status='approved'${filter} GROUP BY q.knowledge_point_id,q.question_type`,params);
    for(const topic of topics)topic.type_counts=Object.fromEntries(counts.filter(c=>Number(c.topic_id)===Number(topic.id)).map(c=>[c.question_type,Number(c.n)]));
    const start = sqlTime(now - options.window_days * 86400000);
    const legacy = await db.q(`SELECT ur.id,ur.question_id,ur.is_correct,ur.created_at,q.updated_at,q.question_type,q.knowledge_point_id AS topic_id
      FROM user_records ur JOIN questions q ON q.id=ur.question_id JOIN knowledge_points kp ON kp.id=q.knowledge_point_id
      JOIN chapters ch ON ch.id=kp.chapter_id JOIN subjects s ON s.id=ch.subject_id
      WHERE ur.user_id=? AND ur.created_at>=?${filter}
      AND NOT EXISTS (SELECT 1 FROM user_records prior WHERE prior.user_id=ur.user_id AND prior.question_id=ur.question_id
        AND (prior.created_at<ur.created_at OR (prior.created_at=ur.created_at AND prior.id<ur.id)))
      AND NOT EXISTS (SELECT 1 FROM learning_exercise_sessions es WHERE es.user_id=ur.user_id AND es.record_id=ur.id)
      ORDER BY ur.created_at DESC,ur.id DESC LIMIT 10001`, [user, start, ...params]);
    const sessions = await db.q(`SELECT es.id,es.topic_id,es.question_id,es.question_version,es.state_json FROM learning_exercise_sessions es
      JOIN knowledge_points kp ON kp.id=es.topic_id JOIN chapters ch ON ch.id=kp.chapter_id JOIN subjects s ON s.id=ch.subject_id
      WHERE es.user_id=? AND es.updated_at>=?${filter} ORDER BY es.created_at DESC LIMIT 10001`, [user, start, ...params]);
    const checks = await db.one('SELECT COUNT(*) AS n FROM learning_checks WHERE user_id=? AND graded_at>=?', [user, start]);
    return { topics: topics.slice(0, 1000), legacy: legacy.slice(0, 10000), sessions: sessions.slice(0, 10000),
      unmappedChecks: checks.n, truncated: topics.length > 1000 || legacy.length > 10000 || sessions.length > 10000 };
  },
  async lockLearner(user) { await db.one('SELECT id FROM users WHERE id=? FOR UPDATE',[user]); },
  async list(user) { return (await db.q("SELECT * FROM learning_plans WHERE user_id=? AND status<>'draft' ORDER BY updated_at DESC LIMIT 20", [user])).map(plan); },
  async byRequest(user, key) { return plan(await db.one('SELECT * FROM learning_plans WHERE user_id=? AND request_key=?', [user, key])); },
  async insertPlan(p) {
    await db.run(`INSERT INTO learning_plans (id,user_id,request_key,request_hash,config_json,evidence_json,tasks_json,events_json,status,version,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, [p.id,p.user_id,p.request_key,p.request_hash,JSON.stringify(p.config),JSON.stringify(p.evidence),JSON.stringify(p.tasks),JSON.stringify(p.events),p.status,p.version,sqlTime(p.created_at),sqlTime(p.updated_at)]);
    return p;
  },
  async savePlan(p) { await db.run('UPDATE learning_plans SET tasks_json=?,events_json=?,status=?,version=?,updated_at=? WHERE user_id=? AND id=?',
    [JSON.stringify(p.tasks),JSON.stringify(p.events),p.status,p.version,sqlTime(p.updated_at),p.user_id,p.id]); },
  async sessions(user, planId, taskId) { return (await db.q('SELECT * FROM learning_exercise_sessions WHERE user_id=? AND plan_id=? AND task_id=? ORDER BY sequence_no', [user,planId,taskId])).map(session); },
  async chooseQuestion(user, p, task) {
    const types = p.config.question_types.map(t => t === 'short_answer' ? 'essay' : t).filter(t => t !== 'numeric');
    if (!types.length) return null;
    const row = await db.one(`SELECT q.* FROM questions q WHERE q.knowledge_point_id=? AND q.review_status='approved'
      AND q.question_type IN (${types.map(() => '?').join(',')})
      AND NOT EXISTS (SELECT 1 FROM learning_exercise_sessions es WHERE es.user_id=? AND es.plan_id=? AND es.question_id=q.id)
      ORDER BY (EXISTS (SELECT 1 FROM mistake_book mb WHERE mb.user_id=? AND mb.question_id=q.id AND mb.mastered=0 AND mb.next_review_at<=UTC_TIMESTAMP())) DESC,
      (EXISTS (SELECT 1 FROM user_records ur WHERE ur.user_id=? AND ur.question_id=q.id)) ASC,q.id LIMIT 1`, [task.topic_id,...types,user,p.id,user,user]);
    if (!row) return null;
    row.options = await db.q('SELECT label,content FROM options WHERE question_id=? ORDER BY id', [row.id]);
    return row;
  },
  async hasPrevious(user, questionId, version) {
    const existing = await db.one('SELECT id FROM user_records WHERE user_id=? AND question_id=? LIMIT 1', [user,questionId]);
    const saved = await db.one('SELECT id FROM learning_exercise_sessions WHERE user_id=? AND question_version=? AND JSON_EXTRACT(state_json,\'$.answered_at\') IS NOT NULL LIMIT 1', [user,version]);
    return Boolean(existing || saved);
  },
  async insertSession(s) { await db.run(`INSERT INTO learning_exercise_sessions
    (id,user_id,plan_id,task_id,sequence_no,question_id,topic_id,question_version,question_json,state_json,created_at,updated_at,expires_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`, [s.id,s.user_id,s.plan_id,s.task_id,s.sequence_no,s.question_id,s.topic_id,s.question_version,
    JSON.stringify(s.question),JSON.stringify(s.state),sqlTime(s.created_at),sqlTime(s.updated_at),sqlTime(s.expires_at)]); return s; },
  async saveSession(s) { await db.run('UPDATE learning_exercise_sessions SET state_json=?,record_id=?,updated_at=? WHERE user_id=? AND id=?',
    [JSON.stringify(s.state),s.record_id || null,sqlTime(s.updated_at),s.user_id,s.id]); },
  async saveBankAnswer(s, input, result) {
    const Q = require('./queries');
    const written = await Q.addUserRecord({ user_id:s.user_id,question_id:s.question_id,user_answer:input.answer_raw,is_correct:result.correct ? 1 : 0,
      used_time: input.used_time || 0,client_uuid:`plan:${s.id}`,score:result.score });
    if (written.changes > 0) {
      if (result.correct) await Q.scheduleMistakeReview(s.user_id,s.question_id,5);
      else await Q.upsertMistakeBook(s.user_id,s.question_id);
    }
    const record = await db.one('SELECT id FROM user_records WHERE user_id=? AND question_id=? AND client_uuid=?', [s.user_id,s.question_id,`plan:${s.id}`]);
    return record.id;
  },
};
