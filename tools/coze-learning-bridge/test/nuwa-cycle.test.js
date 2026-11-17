import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {createAviation} from '../../original-practice-plugin/src/aviation.js';
import {diagnoseLearning} from '../../flight-principles-mcp/src/diagnosis.js';
const require=createRequire(import.meta.url);
const {fixture}=require('../../../SkyAsk/server/tests/helpers/learning-coach-fixture');
const source={id:'isolated',file:'隔离测试资料',locator:'1',locator_type:'paragraph',text:'重心力臂等于总力矩除以总重量，计算时所有重量和力臂采用一致的单位。'};
function payload(type='single'){
  const base={type,stem:'根据给出的公式，本题中重心力臂应如何计算？',options:[],answer:null,reference_answer:source.text,explanation:source.text,
    hints:['先找重量。','再找力矩。','检查公式和单位。'],citations:[{source_id:source.id,quote:source.text}],rubric:[]};
  if(type==='single')Object.assign(base,{options:[{label:'A',text:'总力矩除以总重量'},{label:'B',text:'总重量除以总力矩'}],answer:['A']});
  if(type==='short_answer')base.rubric=[{id:'r1',criterion:'说明总力矩除以总重量',points:1,source_id:source.id},{id:'r2',criterion:'说明单位一致',points:1,source_id:source.id}];
  return {subject:'weight_balance_flight_planning',topic:'测试知识点',question_type:type,sources_json:JSON.stringify([source]),question_json:JSON.stringify(base),review_json:JSON.stringify({approved:true,reason:'隔离审题'})};
}
function setup(t){
  const dir=mkdtempSync(join(tmpdir(),'nuwa-loop-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const clock=()=>Date.parse('2026-10-23T03:00:00Z');
  const service=createAviation({key:randomBytes(32),stateDirectory:dir,now:clock});
  const f=fixture(undefined,{status:async token=>service.status({exercise_token:token})});
  return {f,service,create:type=>service.start(payload(type))};
}
test('real Nuwa generation engine → bind → grade → writeback → next diagnosis; replay is idempotent',async t=>{
  const {f,service,create}=setup(t),q=create();const input={topic_id:10,exercise_token:q.exercise_token};
  await assert.rejects(f.service.syncExternal(1,input),e=>e.statusCode===404);
  const bound=await f.service.bindExternal(1,input);assert.equal(bound.personal_record_saved,false);assert.equal(bound.reference_answer,'');
  await assert.rejects(f.service.bindExternal(2,input),e=>e.statusCode===409);
  service.respond({exercise_token:q.exercise_token,answer:'A',reason:'总力矩除以总重量'});
  const results=await Promise.all([f.service.syncExternal(1,input),f.service.syncExternal(1,input)]);
  assert.equal(results[0].personal_record_saved,true);assert.equal(results[0].id,results[1].id);assert.equal(f.sessions.size,1);
  await assert.rejects(f.service.syncExternal(2,input),e=>e.statusCode===404);
  const ev=await f.service.evidence(1),topic=ev.topics[0];assert.equal(topic.independent_attempts,1);assert.equal(topic.independent_correct,1);
  const diagnosis=diagnoseLearning({practice_budget:2,topics:[{topic_id:String(topic.topic_id),topic_name:topic.topic_name,attempted:topic.independent_attempts,correct:topic.independent_correct}]});
  assert.equal(diagnosis.topics[0].status,'needs_evidence');
});
test('assisted, duplicate and uncertain short answers never inflate independent evidence',async t=>{
  const {f,service,create}=setup(t);
  for(let i=0;i<2;i++){
    const q=create(),input={topic_id:10,exercise_token:q.exercise_token};await f.service.bindExternal(1,input);
    if(i===0)service.respond({exercise_token:q.exercise_token,action:'hint'});
    service.respond({exercise_token:q.exercise_token,answer:'A'});await f.service.syncExternal(1,input);
  }
  const q=create('short_answer'),input={topic_id:10,exercise_token:q.exercise_token};await f.service.bindExternal(1,input);
  service.respond({exercise_token:q.exercise_token,answer:'总力矩除以总重量'});
  await assert.rejects(f.service.syncExternal(1,input),e=>e.statusCode===409);
  service.assess({exercise_token:q.exercise_token,assessment_json:JSON.stringify({summary:'单位需要复核',items:[{id:'r1',status:'met',evidence:'总力矩除以总重量',feedback:'公式正确'},{id:'r2',status:'uncertain',evidence:'',feedback:'未说明单位'}]})});
  const synced=await f.service.syncExternal(1,input);assert.equal(synced.result.correct,null);
  const ev=await f.service.evidence(1);assert.equal(ev.topics[0].assisted_attempts,1);assert.equal(ev.topics[0].review_attempts,1);assert.equal(ev.topics[0].pending_review,1);assert.equal(ev.topics[0].independent_attempts,0);
});
test('binding rejects answered, mismatched and tampered exercises; write failure rolls back for retry',async t=>{
  const {f,service,create}=setup(t),q=create(),input={topic_id:10,exercise_token:q.exercise_token};
  f.topic.name='其他知识点';await assert.rejects(f.service.bindExternal(1,input),e=>e.statusCode===422);f.topic.name='测试知识点';
  await f.service.bindExternal(1,input);service.respond({exercise_token:q.exercise_token,answer:'A'});
  const save=f.repo.saveSession;f.repo.saveSession=async()=>{throw Error('isolated write failure');};
  await assert.rejects(f.service.syncExternal(1,input),/write failure/);assert.equal((await f.service.session(1,(await f.repo.sessions(1,[...f.plans.values()][0].id,[...f.plans.values()][0].tasks[0].id))[0].id)).personal_record_saved,false);
  f.repo.saveSession=save;assert.equal((await f.service.syncExternal(1,input)).personal_record_saved,true);
  const late=create();service.respond({exercise_token:late.exercise_token,answer:'A'});await assert.rejects(f.service.bindExternal(1,{topic_id:10,exercise_token:late.exercise_token}),e=>e.statusCode===409);
  await assert.rejects(f.service.bindExternal(1,{topic_id:10,exercise_token:'invalid'}),e=>e.statusCode===400);
});
