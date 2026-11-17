const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {randomBytes}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {createLocalAgent}=require('../../SkyAsk/server/services/localAgent');
const {createLocalPractice}=require('../../SkyAsk/server/services/localPractice');
const {groundedGeneration}=require('../../SkyAsk/server/services/groundedGeneration');
const {structuredModelObject}=require('../../SkyAsk/server/utils/structuredModel');
const {createExternalPractice}=require('../../SkyAsk/server/services/nuwaExternalPractice');
const {publicSession}=require('../../SkyAsk/server/services/learningCoach');
const {fixture}=require('../../SkyAsk/server/tests/helpers/learning-coach-fixture');
let createAviation,calculateLift,InputError;
before(async()=>{
 ({createAviation}=await import(pathToFileURL(path.resolve(__dirname,'../original-practice-plugin/src/aviation.js'))));
 ({calculateLift,InputError}=await import(pathToFileURL(path.resolve(__dirname,'../flight-principles-mcp/src/calculations.js'))));
});
const now=()=>Date.parse('2026-10-23T03:00:00Z');
const quote='升力方向垂直于相对气流。简化模型L=0.5×ρ×V²×S×CL；ρ=1.2 kg/m³、V=10 m/s、S=2 m²、CL=0.5时，L=60 N。';
const source={id:'contract-source',file:'隔离契约.md',locator:'1',locator_type:'markdown_lines',text:quote};
const common={stem:'根据隔离依据，升力与相对气流的方向是什么？',reference_answer:'升力垂直于相对气流。',explanation:quote,hints:['核对定义。','考虑方向。','核对给定条件。'],citations:[{source_id:source.id,quote}],rubric:[]};
const single={...common,type:'single',options:[{label:'A',text:'平行'},{label:'B',text:'垂直'}],answer:['B']};
const numeric={...common,type:'numeric',stem:'在题中给出的全部简化参数下计算升力，请以N作答。',options:[],answer:60,unit:'N',tolerance:0.05,answer_expression:'0.5*1.2*10^2*2*0.5',reference_answer:'60 N'};
const call=(name,args)=>({tool_calls:[{id:'contract-call',type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const questionModel={object:async(_prompt,value,options)=>options.purpose==='review'?{approved:true,reason:'自编隔离参考'}:structuredClone(value.type==='numeric'?numeric:single)};
const knowledge={search:async()=>[source]};
async function practiceFixture(t,{model=questionModel}={}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cz005-remaining-'));
 t.after(async()=>{assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('cz005-remaining-'));await fs.rm(dir,{recursive:true,force:true});});
 const engine=createAviation({key:randomBytes(32),stateDirectory:dir,now}),f=fixture();
 const service=createLocalPractice({engine,repo:f.repo,model,knowledge,now});
 return {engine,f,service,state:{},dir};
}
function runtime({model,practice={},kb=knowledge}={}){
 const states=new Map(),tools=[],events=[];let saves=0,releases=0;
 const execute=createLocalAgent({model,practice,knowledge:kb,calculationRegistry:{tools:[]},repository:{
  acquire:async(user,thread,mode)=>{const key=[user,thread,mode].join(':');if(!states.has(key))states.set(key,{});return {state:states.get(key)};},
  save:async()=>{saves++;},release:async()=>{releases++;}}});
 return {run:input=>execute({user:1,thread:'remaining',mode:'guide',message:'出一道升力方向single题',consent:false,onTool:n=>tools.push(n),onGraphEvent:e=>events.push(e),...input}),states,tools,events,get saves(){return saves;},get releases(){return releases;}};
}

test('[CZ005:F018] numeric references require independent calculation and explicit valid tolerance',async()=>{
 for(const variant of [{...numeric,answer:61},{...numeric,tolerance:undefined},{...numeric,tolerance:-0.01},{...numeric,tolerance:4}]){
  let generations=0,reviews=0;const activities=[];
  const model={object:async(_p,_v,options)=>{if(options.purpose==='review'){reviews++;return {approved:true,reason:'must not reach review'};}generations++;return structuredClone(variant);}};
  await assert.rejects(groundedGeneration({model,sources:[source],topic:'升力',type:'numeric',onActivity:e=>activities.push(e)}),e=>e.statusCode===422||e.status===502);
  assert.equal(reviews,0);assert.equal(generations,variant.answer===61?1:2);
  assert.equal(activities.some(e=>e.stage==='question_review'&&e.state==='done'),false);
 }
});
test('[CZ005:T002] registered single-practice dispatch rejects generation and review failures',async t=>{
 for(const failure of [null,'generation','review']){
  let planned=0;const model={complete:async options=>{
   planned++;const declaration=options.tools.find(x=>x.function.name==='start_practice');assert.ok(declaration);assert.ok(declaration.function.parameters.required.includes('topic'));
   return call('start_practice',{topic:'升力方向',question_type:'single'});
  },object:async(_p,value,options)=>{
   if(failure==='generation')throw Object.assign(Error('synthetic generation failure'),{statusCode:503});
   if(options.purpose==='review')return {approved:failure!=='review',reason:'隔离审题结果'};
   assert.equal(value.type,'single');return structuredClone(single);
  }};
  const p=await practiceFixture(t,{model}),r=runtime({model,practice:p.service});
  if(failure){await assert.rejects(r.run(),e=>e.statusCode===503||e.statusCode===422);assert.equal(r.tools.includes('start_practice'),false);assert.equal((await fs.readdir(p.dir)).length,0);assert.equal(r.saves,0);}
  else {const result=await r.run();assert.equal(result.practice.status,'awaiting_answer');assert.equal(result.practice.question_type,'single');assert.deepEqual(r.tools,['start_practice']);assert.equal((await fs.readdir(p.dir)).length,1);}
  assert.equal(planned,1);assert.equal(r.releases,1);
 }
});
test('[CZ005:T004] practice budget accepts endpoints and rejects values outside them',async()=>{
 for(const budget of [1,50,0,51]){
  let plans=0,reads=0;let captured;
  const model={complete:async()=>++plans===1?call('learning_review',{practice_budget:budget}):{content:'ready'},object:async(_p,value)=>{captured=value.verified_tools[0];return {answer:'隔离回顾完成，当前没有可靠独立作答可供诊断。',citations:[]};}};
  const r=runtime({model,practice:{evidence:async()=>{reads++;return {topics:[]};}}});
  if([1,50].includes(budget)){const result=await r.run({message:'读取本人学习记录',consent:true});assert.ok(result.text);assert.equal(captured.can_diagnose,false);assert.equal(captured.diagnosis,null);assert.deepEqual(r.tools,['learning_review']);}
  else {await assert.rejects(r.run({message:'读取本人学习记录',consent:true}),e=>e.statusCode===400);assert.equal(captured,undefined);assert.deepEqual(r.tools,[]);}
  assert.equal(reads,1);assert.equal(r.saves,0);assert.equal(r.releases,1);
 }
});
test('[CZ005:T005] solved lift value cannot also be supplied as an input',()=>{
 const input={solve_for:'lift_n',density_kg_m3:1.2,true_airspeed:180,airspeed_unit:'km/h',wing_area_m2:20,lift_coefficient:0.8};
 assert.equal(calculateLift(input).result.value,24000);
 assert.throws(()=>calculateLift({...input,lift_n:24000}),e=>e instanceof InputError&&e.fields.includes('lift_n'));
});
test('[CZ005:T008] string topic ID cannot bind an integer topic from authorized evidence',async t=>{
 const p=await practiceFixture(t);let reads=0,starts=0,binds=0;
 const evidence=p.f.repo.evidence,insert=p.f.repo.insertSession,engineStart=p.engine.start;
 p.f.repo.evidence=async(...args)=>{reads++;return evidence(...args);};p.f.repo.insertSession=async(...args)=>{binds++;return insert(...args);};p.engine.start=(...args)=>{starts++;return engineStart(...args);};
 const model={complete:async()=>call('start_practice',{topic:'测试知识点',topic_id:'10',question_type:'single'})};
 const r=runtime({model,practice:p.service});
 await assert.rejects(r.run({consent:true}),e=>e.statusCode===422);assert.equal(reads,1);assert.equal(starts,0);assert.equal(binds,0);assert.equal(p.f.sessions.size,0);assert.equal(r.saves,0);
});
test('[CZ005:T011] a timed-out business call is attempted once and never reported successful',async()=>{
 const times=[];let calls=0;const r=runtime({model:{complete:async()=>call('start_practice',{topic:'升力'})},practice:{start:async()=>{calls++;times.push({start:performance.now()});await new Promise(resolve=>setTimeout(resolve,3));times[0].end=performance.now();throw Object.assign(Error('synthetic tool timeout'),{name:'TimeoutError',statusCode:504});}}});
 await assert.rejects(r.run(),e=>e.statusCode===504);assert.equal(calls,1);assert.ok(times[0].end>=times[0].start);assert.equal(r.saves,0);assert.equal(r.releases,1);assert.deepEqual(r.tools,[]);assert.equal(r.events.filter(e=>e.node==='tools'&&e.state==='error').length,1);
});
test('[CZ005:T013] current consent overrides earlier consent for evidence and writeback',async t=>{
 const model={...questionModel,complete:async({messages})=>messages.at(-1).role==='tool'?{content:'ready'}:/记录/.test(messages.at(-1).content)?call('learning_review',{}):call('start_practice',{topic:'测试知识点',topic_id:10,question_type:'single'}),
 object:async(prompt,value,options)=>options.purpose==='answer'?{answer:'按本次授权读取隔离记录，不代表掌握。',citations:[]}:questionModel.object(prompt,value,options)};
 const p=await practiceFixture(t,{model});let reads=0,saves=0;const evidence=p.f.repo.evidence,save=p.f.repo.saveSession;
 p.f.repo.evidence=async(...args)=>{reads++;return evidence(...args);};p.f.repo.saveSession=async(...args)=>{saves++;return save(...args);};
 const r=runtime({model,practice:p.service}),reviewMessage='请依据本轮已经给出的授权读取本人学习记录并生成只读建议';await r.run({consent:true});await r.run({message:reviewMessage,consent:true});const beforeReads=reads;
 await assert.rejects(r.run({message:reviewMessage,consent:false}),e=>e.statusCode===403);assert.equal(reads,beforeReads);
 const result=await r.run({message:'我选B',consent:false});assert.equal(result.practice.first_answer,'我选B');assert.equal(result.practice.personal_record_saved,false);assert.ok(result.practice.sync_feedback);assert.equal(saves,0);assert.equal(p.f.sessions.size,1);assert.equal([...p.f.sessions.values()][0].state.result,undefined);
});
test('[CZ005:T015] external sync cannot move a bound exercise to another user',async t=>{
 const p=await practiceFixture(t);await p.service.start({user:1,state:p.state,input:{topic:'测试知识点',topic_id:10,question_type:'single'},consent:true});
 const token=p.state.exercise.token,beforeSessions=structuredClone([...p.f.sessions]),beforePlans=structuredClone([...p.f.plans]);let verified=0;
 const external=createExternalPractice({repo:p.f.repo,now,publicSession,practiceVerifier:{status:async value=>{verified++;return p.engine.status({exercise_token:value});}}});
 await assert.rejects(external.syncExternal(2,{topic_id:10,exercise_token:token}),e=>e.statusCode===404);assert.equal(verified,0);assert.deepEqual([...p.f.sessions],beforeSessions);assert.deepEqual([...p.f.plans],beforePlans);assert.equal([...p.f.sessions.values()].some(s=>s.user_id===2),false);
});
test('[CZ005:M004] unfinished practice must end before a new type can be created and graded',async t=>{
 const p=await practiceFixture(t),start=type=>p.service.start({user:1,state:p.state,input:{topic:'升力',question_type:type},consent:false});
 const first=await start('single'),oldToken=p.state.exercise.token;assert.equal(first.question_type,'single');
 await assert.rejects(start('numeric'),e=>e.statusCode===409);assert.equal(p.state.exercise.token,oldToken);
 await p.service.respond({user:1,state:p.state,input:{action:'give_up'},consent:false});
 const second=await start('numeric');assert.equal(second.question_type,'numeric');assert.notEqual(p.state.exercise.token,oldToken);
 const graded=await p.service.respond({user:1,state:p.state,input:{action:'answer',answer:'60 N'},consent:false});assert.equal(graded.correct,true);assert.equal(graded.score,1);assert.equal(graded.first_answer,'60 N');assert.equal(p.engine.status({exercise_token:oldToken}).status,'solution_shown');
});
test('[CZ005:B004] malformed model objects have a bounded repair count and no fake response',async()=>{
 for(const content of ['{broken','{}']){
  let calls=0;const model={object:async(system,input,options)=>structuredModelObject(async()=>{calls++;return {content};},system,input,options)};
  const r=runtime({model});await assert.rejects(r.run({message:'升力是什么？'}),e=>e.statusCode===502);assert.equal(calls,content==='{broken'?2:1);assert.equal(r.saves,0);assert.equal(r.releases,1);assert.equal(r.tools.includes('start_practice'),false);assert.equal(r.tools.includes('respond_practice'),false);
 }
});
test('[CZ005:B007] writeback failure preserves grading and status retries once without duplicate evidence',async t=>{
 const p=await practiceFixture(t);let attempts=0;const original=p.f.repo.saveSession;
 p.f.repo.saveSession=async(...args)=>{attempts++;if(attempts===1)throw Object.assign(Error('synthetic personal write failure'),{statusCode:503});return original(...args);};
 await p.service.start({user:1,state:p.state,input:{topic:'测试知识点',topic_id:10,question_type:'single'},consent:true});
 const failed=await p.service.respond({user:1,state:p.state,input:{action:'answer',answer:'我选B'},consent:true});
 assert.equal(failed.first_answer,'我选B');assert.equal(failed.score,1);assert.equal(failed.correct,true);assert.equal(failed.personal_record_saved,false);assert.ok(failed.sync_feedback);assert.equal([...p.f.sessions.values()][0].state.result,undefined);
 const recovered=await p.service.respond({user:1,state:p.state,input:{action:'status'},consent:true});assert.equal(recovered.personal_record_saved,true);assert.equal(recovered.first_answer,'我选B');assert.equal(recovered.score,1);
 await p.service.respond({user:1,state:p.state,input:{action:'status'},consent:true});assert.equal(attempts,2);assert.equal(p.f.sessions.size,1);assert.equal((await p.service.evidence(1)).topics[0].independent_attempts,1);
});
