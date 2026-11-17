const test=require('node:test');
const assert=require('node:assert/strict');
const {createCozeLearningWorkflow}=require('../services/cozeLearningWorkflow');
const {fixture}=require('./helpers/learning-coach-fixture');
const {randomUUID}=require('node:crypto');
const env={FLYASK_COZE_WORKFLOW_URL:'https://isolated.invalid/run',FLYASK_COZE_API_TOKEN:'isolated-token',FLYASK_COZE_CONTENT_ALLOWED:'true',FLYASK_COZE_DAILY_CALL_LIMIT:'12'};
const source={id:'test-source',file:'隔离测试材料',locator:'测试第1节',text:'这是仅用于自动化测试的依据，甲条件满足时结果成立，乙条件不满足时结果不成立。'};
function payload(type){return {review:{approved:true,reason:'隔离测试审查记录'},sources:[source],question:{type,stem:'仅用于隔离测试，请根据给定条件作答。',options:[],answer:null,
  reference_answer:'甲条件满足时结果成立',explanation:'隔离测试解析',hints:['核对条件','核对关系','写出步骤'],citations:[{source_id:source.id,quote:source.text}],rubric:[],
  ...(['single','multiple'].includes(type)?{options:[{label:'A',text:'甲'},{label:'B',text:'乙'}],answer:type==='single'?['A']:['A','B']}:{}),
  ...(type==='judge'?{answer:true}:{}),...(type==='numeric'?{answer:2,unit:'m',tolerance:.01}:{}),...(type==='fill'?{accepted_answers:['甲条件']}:{}),
  ...(type==='short_answer'?{rubric:[{id:'r1',criterion:'明确前提条件',points:2,source_id:source.id},{id:'r2',criterion:'解释条件与结果关系',points:2,source_id:source.id}]}:{})}};}
function gateway(type,transform=v=>v,legacy=false){let calls=0;const requests=[];
  const generator=createCozeLearningWorkflow({env:{...env,...(legacy?{FLYASK_COZE_WORKFLOW_ID:'isolated-workflow'}:{})},fetchImpl:async(url,init)=>{
    calls++;requests.push({url,...init});const input=JSON.parse(JSON.parse(init.body)[legacy?'parameters':'input']?.input || JSON.parse(init.body).input);
    const value=input.operation==='assess'?{items:input.question.rubric.map(r=>({id:r.id,status:'met',evidence:'甲条件满足',feedback:'依据可核对'})),summary:'隔离评价'}:transform(payload(type));
    return new Response(JSON.stringify(legacy?{code:0,data:JSON.stringify({output:JSON.stringify(value)})}:{output:JSON.stringify(value)}));
  }});return {generator,requests,calls:()=>calls};}
for(const [type,answer] of [['single','A'],['multiple','B、A'],['judge','正确'],['fill','甲条件'],['numeric','2 m'],['short_answer','甲条件满足，结果成立']]){
  test(`six-type personal cycle: ${type}, citation validation, hidden answer and saved feedback`,async()=>{
    const g=gateway(type),f=fixture(g.generator);let reservations=0;f.repo.reserveWorkflowCall=async limit=>{assert.equal(limit,12);reservations++;};
    const p=await f.service.preview(1,{subject_id:1,source:'generated',question_types:[type],days:1,minutes_per_day:10,request_key:randomUUID()});
    await f.service.confirm(1,p.id);const s=await f.service.start(1,p.id,p.tasks[0].id);assert.equal(s.reference_answer,'');assert.equal(s.sources.length,0);
    const saved=await f.service.respond(1,s.id,{answer_raw:answer});assert.equal(saved.result.correct,true);assert.equal(saved.personal_record_saved,true);
    assert.equal(saved.sources[0].file,source.file);assert.equal(f.writes(),0);assert.equal(reservations,type==='short_answer'?2:1);
    await f.service.respond(1,s.id,{answer_raw:answer});assert.equal(g.calls(),type==='short_answer'?2:1);
    assert.equal(g.requests[0].headers.Authorization,'Bearer isolated-token');assert.equal(g.requests[0].redirect,'error');
  });
}
test('legacy workflow envelope is explicit and content-review/citation errors never produce a question',async()=>{
  const legacy=gateway('single',v=>v,true);assert.equal((await legacy.generator.generate({question_type:'single'})).type,'single');
  assert.equal(JSON.parse(legacy.requests[0].body).workflow_id,'isolated-workflow');
  for(const change of [v=>({...v,review:{approved:false,reason:'拒绝'}}),v=>({...v,sources:[]}),v=>({...v,question:{...v.question,citations:[{source_id:source.id,quote:'这不是检索到的原文片段'}]}})]){
    await assert.rejects(gateway('single',change).generator.generate({question_type:'single'}));
  }
});
test('daily call cap must be explicit; failures, redirects and oversized outputs fail honestly',async()=>{
  let calls=0;const make=(overrides,fetchImpl)=>createCozeLearningWorkflow({env:{...env,...overrides},fetchImpl});
  await assert.rejects(make({FLYASK_COZE_DAILY_CALL_LIMIT:''},async()=>{calls++;}).generate({}),e=>e.statusCode===503);assert.equal(calls,0);
  for(const response of [new Response('{}',{status:401}),new Response('{broken'),new Response('x'.repeat(130000))])await assert.rejects(make({},async()=>response).generate({}));
  await assert.rejects(make({},async()=>{throw Error('isolated network failure');}).generate({}),e=>e.statusCode===503);
});
test('uncertain semantic evaluation remains unscored and fabricated evidence is rejected',async()=>{
  const q=payload('short_answer').question;
  for(const fabricated of [false,true]){
    const generator=createCozeLearningWorkflow({env,fetchImpl:async()=>new Response(JSON.stringify({items:q.rubric.map(r=>({id:r.id,status:fabricated?'met':'uncertain',evidence:fabricated?'学生未说过的话':'',feedback:'需要进一步核对'})),summary:'待核对'}))});
    if(fabricated)await assert.rejects(generator.assess(q,'甲条件满足',''));
    else{const result=await generator.assess(q,'甲条件满足','');assert.equal(result.status,'needs_review');assert.equal(result.score,null);assert.equal(result.correct,null);}
  }
});
