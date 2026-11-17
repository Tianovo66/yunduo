const test=require('node:test');
const assert=require('node:assert/strict');
const calls=[];
const fake={async q(sql,p){calls.push({sql,p});return [];},async one(sql,p){calls.push({sql,p});return sql.includes('SELECT used')?{used:count}:sql.includes('COUNT(*)')?{n:0}:null;},async run(sql,p){calls.push({sql,p});if(sql.includes('used=used+1'))count++;return {affectedRows:1};},async tx(fn){return fn();}};
let count=0;const id=require.resolve('../db/pool');require.cache[id]={id,filename:id,loaded:true,exports:fake};
const repo=require('../db/personalLearning');
const {getDdlStatements}=require('../db/schema');
test('repository SQL binds owner and values, evidence has no unscoped personal reads',async()=>{
  await repo.evidence(19,{subject_id:3,window_days:30},Date.now());
  for(const call of calls){assert.equal((call.sql.match(/\?/g)||[]).length,call.p.length);if(/user_records|learning_exercise_sessions|learning_checks|mistake_book/.test(call.sql))assert.ok(call.p.includes(19));}
  const legacy=calls.find(c=>c.sql.includes('FROM user_records ur'));assert.match(legacy.sql,/NOT EXISTS[\s\S]*prior.created_at<ur.created_at/);assert.match(legacy.sql,/es.record_id=ur.id/);
  calls.length=0;await repo.getPlan(19,'isolated-id',true);await repo.getSession(19,'isolated-session',true);
  const p={id:'id',user_id:19,tasks:[],events:[],status:'active',version:2,updated_at:new Date().toISOString()};await repo.savePlan(p);
  await repo.saveSession({...p,state:{result:null},record_id:null});
  for(const call of calls){assert.match(call.sql,/WHERE user_id=\? AND id=\?/);assert.equal((call.sql.match(/\?/g)||[]).length,call.p.length);}
});
test('workflow attempts are persistent and denied at configured cap; schema is additive',async()=>{
  count=0;await repo.reserveWorkflowCall(1);assert.equal(count,1);await assert.rejects(repo.reserveWorkflowCall(1),e=>e.statusCode===429);assert.equal(count,1);
  const ddl=getDdlStatements().filter(s=>/CREATE TABLE IF NOT EXISTS learning_(plans|exercise_sessions) \(/.test(s));
  assert.equal(ddl.length,2);assert.match(ddl[0],/events_json JSON NOT NULL/);assert.match(ddl[0],/UNIQUE KEY uk_plan_request \(user_id, request_key\)/);
  assert.match(ddl[1],/question_json JSON NOT NULL/);assert.match(ddl[1],/UNIQUE KEY uk_plan_task_sequence/);
});
