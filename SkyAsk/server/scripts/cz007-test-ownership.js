const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { once } = require('node:events');
const env = require('dotenv').parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '../.env')));
if (env.DB_NAME === 'flyask_test' || (env.TEST_DB_NAME && env.TEST_DB_NAME !== 'flyask_test')) throw Error('Unexpected test configuration');
Object.assign(process.env, { DB_HOST: '127.0.0.1', DB_PORT: '13307', DB_NAME: 'flyask_test', DB_USER: env.DB_USER, DB_PASSWORD: env.DB_PASSWORD, JWT_SECRET: randomUUID(), NODE_ENV: 'test' });
const db = require('../db/pool');
const express = require('express');
const jwt = require('jsonwebtoken');
const auth = require('../middleware/auth');
const router = require('../routes/learningCoach');
const repo = require('../db/personalLearning');
const {createLearningCoach} = require('../services/learningCoach');

async function main() {
  const users = [];
  let questionId;
  let server;
  try {
    assert.equal((await db.one('SELECT DATABASE() AS name')).name, 'flyask_test');
    for (let i = 0; i < 2; i++) {
      const result = await db.run('INSERT INTO users (username,password_hash) VALUES (?,?)', ['cz007-'+randomUUID(), '!disabled']);
      users.push(result.insertId);
    }
    const [owner, other] = users;
    const plan = randomUUID(), task = randomUUID(), exercise = randomUUID();
    const bank = {question_type:'single', stem:'CZ-007 '+randomUUID(), correct_answer:'A', score:1};
    questionId = (await db.run('INSERT INTO questions (stem,question_type,correct_answer,score) VALUES (?,?,?,?)',[bank.stem,bank.question_type,bank.correct_answer,bank.score])).insertId;
    await db.run("INSERT INTO learning_plans (id,user_id,request_key,request_hash,config_json,evidence_json,tasks_json,events_json,status,created_at,updated_at) VALUES (?,?,?,?,'{}','{}',?,'[]','active',UTC_TIMESTAMP(),UTC_TIMESTAMP())", [plan,owner,plan,'0'.repeat(64),JSON.stringify([{id:task,status:'in_progress'}])]);
    await db.run("INSERT INTO learning_exercise_sessions (id,user_id,plan_id,task_id,sequence_no,topic_id,question_id,question_version,question_json,state_json,created_at,updated_at,expires_at) VALUES (?,?,?,?,1,1,?,?,?,?,UTC_TIMESTAMP(),UTC_TIMESTAMP(),DATE_ADD(UTC_TIMESTAMP(),INTERVAL 1 HOUR))", [exercise,owner,plan,task,questionId,'0'.repeat(64),JSON.stringify({type:'single',source:'reviewed_bank',stem:bank.stem,bank}),JSON.stringify({hint_level:0,solution_seen:false})]);
    const app = express();
    let failWrite = false;
    let sawRecordBeforeRollback = false;
    const faultRepo = {...repo, async saveSession(session) {
      if (!failWrite) return repo.saveSession(session);
      assert.equal(session.id, exercise);
      sawRecordBeforeRollback = Boolean(await db.one('SELECT id FROM user_records WHERE id=?',[session.record_id]));
      await db.run("SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'CZ007 injected write failure'");
    }};
    app.use(express.json());
    const faultRouter = router.createRouter(createLearningCoach({repo:faultRepo}));
    app.use('/api/learning', auth, (req,res,next) => (failWrite ? faultRouter : router)(req,res,next));
    app.use((error,_req,res,_next) => res.status(error.statusCode || error.status || 500).json({ code: error.statusCode || error.status || 500, message:error.message }));
    server = app.listen(0,'127.0.0.1');
    await once(server,'listening');
    const request = async (user, suffix, body) => {
      const token = jwt.sign({id:user,username:'cz007',jti:randomUUID()}, process.env.JWT_SECRET,{algorithm:'HS256',expiresIn:'5m'});
      const response = await fetch('http://127.0.0.1:'+server.address().port+'/api/learning'+suffix,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
      return { status:response.status, body:await response.json() };
    };
    const snapshot = () => db.one('SELECT p.status,p.version,s.state_json,s.record_id FROM learning_plans p JOIN learning_exercise_sessions s ON s.plan_id=p.id WHERE s.id=?',[exercise]);
    const before = await snapshot();
    const ownerRead = await request(owner,'/exercises/'+exercise);
    assert.equal(ownerRead.body.data?.id,exercise);
    const statuses = {
      owner_read: ownerRead.status,
      other_read: (await request(other,'/exercises/'+exercise)).status,
      other_write: (await request(other,'/exercises/'+exercise+'/respond',{answer_raw:'A'})).status,
      other_confirm: (await request(other,'/plans/'+plan+'/confirm',{})).status,
    };
    assert.deepEqual(statuses,{owner_read:200,other_read:404,other_write:404,other_confirm:404});
    assert.deepEqual(await snapshot(),before);
    const submit = () => request(owner,'/exercises/'+exercise+'/respond',{answer_raw:'A'});
    failWrite = true;
    const failed = await submit();
    failWrite = false;
    assert.equal(failed.status,503);
    assert.match(failed.body.message,/作答未能保存/);
    assert.equal(sawRecordBeforeRollback,true);
    assert.deepEqual(await snapshot(),before);
    const countAfterFailure = (await db.q('SELECT id FROM user_records WHERE user_id=? AND question_id=?',[owner,questionId])).length;
    assert.equal(countAfterFailure,0);
    const first = await submit();
    const saved = await snapshot();
    const second = await submit();
    assert.equal(first.status,200);
    assert.deepEqual(second,first);
    assert.equal(first.body.data.record_saved,true);
    assert.equal(first.body.data.result.correct,true);
    assert.ok(saved.record_id);
    assert.deepEqual(await snapshot(),saved);
    const records = await db.q('SELECT id FROM user_records WHERE user_id=? AND question_id=?',[owner,questionId]);
    assert.deepEqual(records.map(row=>row.id),[saved.record_id]);
    return { database:'flyask_test', statuses, owner_state_unchanged:true,
      write_failure:{http:failed.status,message:failed.body.message,record_seen_inside_transaction:sawRecordBeforeRollback,record_count_after_rollback:countAfterFailure,plan_and_exercise_unchanged:true},
      retry:{first_http:first.status, retry_http:second.status, same_response:true, saved:true, same_record:true, record_count:records.length} };
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    try {
      for (const id of users) await db.run('DELETE FROM users WHERE id=?',[id]);
      for (const id of users) assert.equal(await db.one('SELECT id FROM users WHERE id=?',[id]),null);
      if (questionId) await db.run('DELETE FROM questions WHERE id=?',[questionId]);
    } finally { await db.close(); }
  }
}
main().then(result=>console.log(JSON.stringify({...result,temporary_accounts_removed:true},null,2)))
  .catch(error=>{console.error(error.code || error.message);process.exitCode=1;});
