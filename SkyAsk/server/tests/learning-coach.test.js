const test=require('node:test');
const assert=require('node:assert/strict');
const {buildEvidence}=require('../services/learningEvidence');
const {createCozeLearningWorkflow}=require('../services/cozeLearningWorkflow');
const {randomUUID}=require('node:crypto');

const {fixture}=require('./helpers/learning-coach-fixture');
const config=extra=>({subject_id:1,days:2,minutes_per_day:10,question_types:['single'],request_key:randomUUID(),...extra});
async function setup(f){const p=await f.service.preview(1,config());await f.service.confirm(1,p.id);const s=await f.service.start(1,p.id,p.tasks[0].id);return {p,s};}

test('evidence separates unknown assistance, changed questions, uncertain grading and sparse first answers',()=>{
  const f=fixture(),now=Date.parse('2026-10-23T03:00:00Z');
  const ev=buildEvidence({topics:[f.topic],legacy:[
    {id:1,topic_id:10,is_correct:1,question_type:'single',created_at:'2026-10-22 00:00:00'},
    {id:2,topic_id:10,is_correct:1,question_type:'essay',created_at:'2026-10-22 00:00:00'},
    {id:3,topic_id:10,is_correct:1,question_type:'single',created_at:'2026-10-22 00:00:00',updated_at:'2026-10-23 00:00:00'},
  ],sessions:[{id:'x',topic_id:10,question_version:'v1',state_json:{answered_at:'2026-10-22T01:00:00Z',first_for_question:true,first_hint_level:1,result:{status:'graded',correct:true}}}]},{subject_id:1,window_days:30},now);
  assert.equal(ev.topics[0].historical_attempts,1);assert.equal(ev.topics[0].pending_review,1);assert.equal(ev.topics[0].changed_questions,1);
  assert.equal(ev.topics[0].assisted_attempts,1);assert.equal(ev.topics[0].independent_attempts,0);assert.equal(ev.topics[0].accuracy,null);assert.equal(ev.topics[0].status,'needs_evidence');
});
test('plan is bounded by real supply, time and subject, with persisted draft and explicit confirmation',async()=>{
  const f=fixture(),p=await f.service.preview(1,config());assert.equal(p.status,'draft');assert.equal(p.tasks.length,3);
  for(const date of new Set(p.tasks.map(t=>t.scheduled_date)))assert.ok(p.tasks.filter(t=>t.scheduled_date===date).reduce((n,t)=>n+t.estimated_minutes,0)<=10);
  await assert.rejects(f.service.start(1,p.id,p.tasks[0].id),e=>e.statusCode===409);
  assert.equal((await f.service.confirm(1,p.id)).status,'active');assert.equal((await f.service.overview(1)).plans.length,1);
  assert.equal((await f.service.evidence(2)).topics[0].historical_attempts,0);
});
test('retries reuse plan, task and first answer; hints and raw reasoning remain distinct',async()=>{
  const f=fixture(),input=config(),p=await f.service.preview(1,input);
  assert.equal((await f.service.preview(1,input)).id,p.id);
  await assert.rejects(f.service.preview(1,{...input,goal:'changed'}),e=>e.statusCode===409);
  await f.service.confirm(1,p.id);const s=await f.service.start(1,p.id,p.tasks[0].id);
  assert.equal((await f.service.start(1,p.id,p.tasks[0].id)).id,s.id);
  assert.equal(s.reference_answer,'');assert.equal(JSON.stringify(s).includes('correct_answer'),false);
  const hinted=await f.service.respond(1,s.id,{answer_raw:'不会'});assert.equal(hinted.result,null);assert.equal(hinted.hint_level,1);
  const answer={answer_raw:' A ',reason_raw:'我的依据\n保留原文'};
  const graded=await f.service.respond(1,s.id,answer);assert.equal(graded.result.correct,true);assert.equal(graded.answer_raw,' A ');assert.equal(graded.personal_record_saved,true);
  assert.equal((await f.service.respond(1,s.id,answer)).id,s.id);assert.equal(f.writes(),1);
  await assert.rejects(f.service.respond(1,s.id,{answer_raw:'B'}),e=>e.statusCode===409);
  assert.equal((await f.service.evidence(1)).topics[0].assisted_attempts,1);
});
test('identity selectors and cross-account object access are rejected before mutation',async()=>{
  const f=fixture(),{p,s}=await setup(f);
  await assert.rejects(f.service.preview(1,config({userId:2})),e=>e.statusCode===400);
  for(const action of [()=>f.service.get(2,p.id),()=>f.service.confirm(2,p.id),()=>f.service.session(2,s.id),()=>f.service.respond(2,s.id,{answer_raw:'A'}),()=>f.service.start(2,p.id,p.tasks[0].id)])await assert.rejects(action,e=>e.statusCode===404);
  assert.equal(f.writes(),0);
});
test('expired and skipped tasks fail honestly, simultaneous submissions are idempotent',async()=>{
  const f=fixture(),{p,s}=await setup(f);
  const results=await Promise.all([f.service.respond(1,s.id,{answer_raw:'A'}),f.service.respond(1,s.id,{answer_raw:'A'})]);
  assert.equal(results[0].result.correct,true);assert.equal(f.writes(),1);
  const other=p.tasks[1],s2=await f.service.start(1,p.id,other.id);
  await f.service.changeTask(1,p.id,other.id,{action:'skip'});
  await assert.rejects(f.service.respond(1,s2.id,{answer_raw:'A'}),e=>e.statusCode===409);
  const s3=await f.service.start(1,p.id,p.tasks[2].id);f.advance(8*86400000);
  await assert.rejects(f.service.respond(1,s3.id,{answer_raw:'A'}),e=>e.statusCode===410);
});
test('essay keyword rubric does not become definitive semantic evidence',async()=>{
  const f=fixture();for(const q of f.bank){q.question_type='essay';q.correct_answer='明确的参考答案';q.scoring_rubric={keywords:['关键词']};}
  f.topic.available_types='essay';f.topic.type_counts={essay:3};
  const p=await f.service.preview(1,config({question_types:['short_answer'],minutes_per_day:16}));await f.service.confirm(1,p.id);
  const s=await f.service.start(1,p.id,p.tasks[0].id),r=await f.service.respond(1,s.id,{answer_raw:'关键词但是因果相反'});
  assert.equal(r.result.status,'needs_review');assert.equal(r.result.correct,null);assert.equal(r.result.score,null);assert.equal(f.writes(),0);
  assert.equal((await f.service.get(1,p.id)).tasks[0].status,'submitted_review');assert.equal((await f.service.evidence(1)).topics[0].pending_review,1);
});
test('unconfigured generation does not silently switch to bank or make network calls',async()=>{
  const f=fixture();await assert.rejects(f.service.preview(1,config({source:'generated'})),e=>e.statusCode===503);
  let calls=0;const g=createCozeLearningWorkflow({env:{FLYASK_COZE_WORKFLOW_URL:'https://example.test/run',FLYASK_COZE_API_TOKEN:'isolated-test-token'},fetchImpl:async()=>{calls++;}});
  await assert.rejects(g.generate({topic:'test'}),e=>e.statusCode===503);assert.equal(calls,0);
});
test('budget constraints and request errors never produce fabricated successful plans',async()=>{
  const f=fixture();await assert.rejects(f.service.preview(1,config({minutes_per_day:0})),e=>e.statusCode===400);
  await assert.rejects(f.service.preview(1,config({question_types:['numeric']})),e=>e.statusCode===422);
  const {p}=await setup(f);
  await assert.rejects(f.service.changeTask(1,p.id,p.tasks[2].id,{action:'postpone',userId:1}),e=>e.statusCode===400);
  const firstDate=p.tasks[0].scheduled_date;const last=p.tasks.find(t=>t.scheduled_date!==firstDate);
  if(last){await f.service.changeTask(1,p.id,p.tasks[0].id,{action:'postpone'});await assert.rejects(f.service.changeTask(1,p.id,p.tasks[1].id,{action:'postpone'}),e=>e.statusCode===409);}
});

test('exam deadlines, linked replans and version history preserve original decisions',async()=>{
  const f=fixture(),p=await f.service.preview(1,config({exam_date:'2026-10-23'}));
  assert.ok(p.tasks.every(t=>t.scheduled_date==='2026-10-23'));
  const active=await f.service.confirm(1,p.id);assert.deepEqual(active.events.map(e=>e.action),['preview','confirm']);
  await assert.rejects(f.service.preview(1,config({exam_date:'2026-02-30'})),e=>e.statusCode===400);
  await assert.rejects(f.service.preview(2,config({base_plan_id:p.id})),e=>e.statusCode===404);
  const next=await f.service.preview(1,config({base_plan_id:p.id}));assert.equal(next.config.base_plan_id,p.id);
  assert.equal((await f.service.get(1,p.id)).status,'active');
});

test('a failed atomic save rolls back record and task; retry preserves the first answer',async()=>{
  const f=fixture(),{p,s}=await setup(f),save=f.repo.saveSession;
  f.repo.saveSession=async()=>{throw Error('isolated write failure');};
  await assert.rejects(f.service.respond(1,s.id,{answer_raw:'A'}),/write failure/);
  assert.equal(f.writes(),0);assert.equal((await f.service.session(1,s.id)).result,null);
  assert.equal((await f.service.get(1,p.id)).tasks[0].status,'in_progress');
  f.repo.saveSession=save;await f.service.respond(1,s.id,{answer_raw:'A'});assert.equal(f.writes(),1);
});

test('an expired session is replaced while its original question snapshot is retained',async()=>{
  const f=fixture(),{p,s}=await setup(f);f.advance(8*86400000);
  const next=await f.service.start(1,p.id,p.tasks[0].id);assert.notEqual(next.id,s.id);assert.notEqual(next.stem,s.stem);
  assert.equal((await f.service.session(1,s.id)).stem,s.stem);assert.equal(f.sessions.size,2);
});

