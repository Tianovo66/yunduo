const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createKnowledge}=require('../services/localKnowledge');
const {createLocalAgent}=require('../services/localAgent');
const {liftRequest,recallLiftConditions}=require('../services/liftCalculation');
const {createLocalPractice}=require('../services/localPractice');
const {fixture}=require('./helpers/learning-coach-fixture');
const quote='升力方向垂直于相对气流，阻力方向平行于相对气流。';
const source={id:'s1',file:'隔离测试.md',locator:'第1行',locator_type:'markdown_lines',text:quote};
const question={type:'single',stem:'在本题给出的条件下，升力方向与相对气流是什么关系？',options:[{label:'A',text:'垂直'},{label:'B',text:'平行'}],answer:['A'],reference_answer:'A，垂直。',explanation:'升力按垂直于相对气流的分力定义。',hints:['核对定义','考虑力的分解','区分垂直与平行'],citations:[{source_id:'s1',quote}],rubric:[]};
test('Markdown retrieval uses actual content and subject filters; excludes symlink escapes',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'flyask-kb-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.mkdir(path.join(root,'飞行原理'));await fs.mkdir(path.join(root,'民航法规'));
 await fs.writeFile(path.join(root,'飞行原理','升力.md'),quote);
 await fs.writeFile(path.join(root,'民航法规','规则.md'),'本片段说明另一个法规术语，与空气动力无关。');
 const kb=createKnowledge({root});const result=await kb.search('升力 相对气流',{subject:'flight_principles'});
 assert.equal(result.length,1);assert.equal(result[0].text,quote);assert.equal(result[0].file,'飞行原理/升力.md');assert.equal(kb.stats().files,2);
 await assert.rejects(kb.search(''),e=>e.statusCode===400);
});

test('a named abbreviation outranks unrelated generic principles',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'flyask-acronym-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 await fs.writeFile(path.join(root,'设备.md'),'最低设备清单（MEL）允许在批准条件下运行。');
 await fs.writeFile(path.join(root,'原则.md'),'原则 原则 原则 其他原则，通用原则与原则介绍。');
 const result=await createKnowledge({root}).search('MEL 原则',{limit:3});
 assert.equal(result.length,1);assert.equal(result[0].file,'设备.md');
});
function runtime(model,practice={}) {
 const states=new Map();let releases=0;
 return {states,get releases(){return releases;},execute:createLocalAgent({model,knowledge:{search:async()=>[source]},practice,calculationRegistry:{tools:[]},repository:{async acquire(user,thread,mode){const key=[user,thread,mode].join(':');if(!states.has(key))states.set(key,{});return {key,state:states.get(key)};},async save(){},async release(){releases++;}}})};
}
const call=(name,args)=>({content:null,tool_calls:[{id:'call_1',type:'function',function:{name,arguments:JSON.stringify(args)}}]});

test('explicit lift conditions come from user statements, preserve units, and reject missing or invalid values',()=>{
 const initial='给定ρ=1.2kg/m³、V=10m/s、S=2m²、CL=0.5，请计算升力。';
 const history=[{role:'user',content:initial},{role:'assistant',content:'资料算例ρ=9.9，V=999m/s，S=99m²，CL=99。'}];
 const p=liftRequest(history,'其余条件保持不变，只将速度加倍，请重算。');
 assert.deepEqual(p.missing,[]);assert.equal(p.inputs.true_airspeed,20);assert.equal(p.inputs.density_kg_m3,1.2);
 assert.ok(liftRequest(history,'真空速10m/s，面积2m²，升力系数0.5。请直接给出唯一升力，不另补条件。').missing.some(s=>s.includes('密度')));
 assert.ok(liftRequest([], '计算升力：ρ=-1kg/m³，V=10m/s，S=2m²，CL=0.5').missing.some(s=>s.includes('密度')));
 assert.ok(liftRequest([], '计算升力：ρ=1.2g/cm³，V=10，S=2m²，CL=0.5').missing.length>=2);
 assert.equal(liftRequest([], 'ρ=1.2、V=10、S=2、CL=0.5，按SI单位计算升力').inputs.airspeed_unit,'m/s');
 const knots=liftRequest([], '计算升力：ρ=1.2kg/m³，V=20kt，S=2m²，CL=0.5');
 assert.deepEqual(knots.missing,[]);assert.equal(knots.inputs.airspeed_unit,'kt');
 for(const msg of ['升力的计算公式是什么？','帮我计算升力并出题','根据升力求密度','当前密度、面积、CL分别是什么'])assert.equal(liftRequest(history,msg),null);
 const corrected=liftRequest([...history,{role:'user',content:'更正V=20m/s，CL=0.25，其他不变。'}], '现在重算升力');
 assert.equal(corrected.inputs.true_airspeed,20);assert.equal(corrected.inputs.lift_coefficient,0.25);
 assert.ok(liftRequest(history,'把速度减半，其余不变，重算升力').missing.some(s=>s.includes('真空速')));
 assert.ok(liftRequest(history,'新题，重算升力：V=20m/s，S=2m²，CL=0.5').missing.some(s=>s.includes('密度')));
 assert.ok(liftRequest([], '计算升力：ρ=1.2kg/m³，V=20m/s²，S=2m²，CL=0.5').missing.some(s=>s.includes('真空速')));
 assert.ok(liftRequest([], '不要用示例ρ=1.2kg/m³，计算升力：V=20m/s，S=2m²，CL=0.5').missing.some(s=>s.includes('密度')));
 assert.ok(liftRequest([], '按SI单位计算升力：ρ=1.2g/cm³，V=10m/s，S=2m²，CL=0.5').missing.some(s=>s.includes('密度')));
 assert.ok(liftRequest([], '计算升力：ρ=1.2kg/m³，地面速度10m/s，S=2m²，CL=0.5').missing.some(s=>s.includes('真空速')));
 assert.ok(liftRequest([], '按SI单位计算升力：ρ=1.2，V=10m/s²，S=2，CL=50%').missing.length>=2);
 assert.equal(liftRequest([], '计算升力和阻力：ρ=1.2kg/m³，V=10m/s，S=2m²，CL=0.5'),null);
 assert.equal(liftRequest(history, '现在重算升力，是否仍是最初的四倍？'),null);
});

test('lift requests use the existing calculator even when model skips it or invents example defaults',async()=>{
 const registry=await import('../../../tools/flight-principles-mcp/src/tools.js');
 let releases=0,modelCalls=0;const tools=[];
 const execute=createLocalAgent({calculationRegistry:registry,practice:{},
  knowledge:{search:async()=>[{...source,text:'简化升力公式L=0.5×ρ×V²×S×CL，条件完整且单位一致。'}]},
  repository:{acquire:async()=>({state:{}}),save:async()=>{throw Error('no business write');},release:async()=>{releases++;}},
  model:{complete:async()=>{modelCalls++;return call('calculate_lift',{solve_for:'lift_n',density_kg_m3:9.9,true_airspeed:999,airspeed_unit:'m/s',wing_area_m2:99,lift_coefficient:99});},
   object:async()=>({answer:'L=120 N',citations:[]})}});
 const base={user:1,thread:'lift',mode:'speed',onTool:name=>tools.push(name)};
 const missing=await execute({...base,message:'真空速10m/s，面积2m²，升力系数0.5。请直接给出唯一升力，不另补条件。'});
 assert.match(missing.text,/缺少.*密度/);assert.doesNotMatch(missing.text,/60\s*N/);assert.deepEqual(tools,[]);
 const initial='给定ρ=1.2kg/m³、V=10m/s、S=2m²、CL=0.5，请计算升力。';
 const answer=await execute({...base,message:'其余条件保持不变，只将速度加倍，请重算。',messages:[{role:'user',content:initial},{role:'assistant',content:'错误旧回答120 N'},{role:'user',content:'其余条件保持不变，只将速度加倍，请重算。'}]});
 assert.match(answer.text,/240 N/);assert.doesNotMatch(answer.text,/120 N|999/);assert.match(answer.text,/V=20 m\/s/);
 assert.deepEqual(tools,['calculate_lift']);assert.equal(modelCalls,2);assert.equal(releases,2);
});

test('recalling student lift conditions does not require a textbook citation or trust assistant values',async()=>{
 const registry=await import('../../../tools/flight-principles-mcp/src/tools.js');
 let searched=0,generated=0;
 const execute=createLocalAgent({calculationRegistry:registry,practice:{},repository:{acquire:async()=>({state:{}}),release:async()=>{}},
  knowledge:{search:async()=>{searched++;return [source];}},model:{complete:async()=>({content:'ready'}),
   object:async()=>{generated++;return {answer:'刚才ρ=1.2，S=2，CL=0.5保持不变。',citations:[]};}}});
 const message='刚才有哪些条件保持不变？请明确列出。';
 const result=await execute({user:1,thread:'recall',mode:'guide',message,messages:[
  {role:'user',content:'给定ρ=1.2kg/m³、V=10m/s、S=2m²、CL=0.5，请计算升力。'},
  {role:'assistant',content:'错误历史：ρ=9.9，V=999m/s。'},
  {role:'user',content:'其余条件保持不变，只将速度加倍，请重算。'},
  {role:'assistant',content:'240 N'}, {role:'user',content:message}]});
 assert.match(result.text,/ρ=1\.2 kg\/m³/);assert.match(result.text,/V=20 m\/s/);assert.match(result.text,/S=2 m²/);assert.match(result.text,/CL=0\.5/);
 assert.match(result.text,/保持不变/);assert.doesNotMatch(result.text,/9\.9|999/);
 assert.deepEqual(result.sources,[]);assert.equal(searched,0);assert.equal(generated,0);
 const known=[{role:'user',content:'计算升力：ρ=1.2kg/m³，V=10m/s，S=2m²，CL=0.5'}];
 for(const q of ['当前升力系数的含义是什么','当前气象条件是什么','现在请解释升力原理'])assert.equal(recallLiftConditions(known,q),null);
 assert.equal(recallLiftConditions([{role:'assistant',content:known[0].content}],message),null);
 assert.match(recallLiftConditions([{role:'user',content:'计算升力，真空速10m/s'}],message).text,/缺少/);
});

test('answer generation keeps the user half of a retained correction turn',async()=>{
 let payload;
 const r=runtime({complete:async()=>({content:'ready'}),object:async(_system,input)=>{payload=input;return {answer:'当前速度为10 m/s。',citations:[{source_id:source.id,quote}]};}});
 const turns=[{role:'user',content:'把速度恢复10m/s，其他不变，重算'},{role:'assistant',content:'升力30 N。'},
  {role:'user',content:'解释固定参数时的平方关系'},{role:'assistant',content:'升力与速度平方成正比。'},
  {role:'user',content:'当前密度、面积和CL分别是什么'},{role:'assistant',content:'当前条件不变。'}];
 const message='我刚才的真空速现在是多少';
 await r.execute({user:1,thread:'conditions',mode:'guide',message,messages:[...turns,{role:'user',content:message}]});
 assert.deepEqual(payload.conversation,turns);
});
test('personal records denied without consent; model cannot pass userId',async()=>{
 for(const args of [{},{userId:2}]){
  let reads=0;const r=runtime({complete:async()=>call('learning_review',args)},{evidence:async()=>{reads++;}});
  await assert.rejects(r.execute({user:1,thread:'one',mode:'guide',message:'查看我的记录'}),e=>e.statusCode===403);
  assert.equal(reads,0);assert.equal(r.releases,1);
 }
});
test('practice submission preserves raw student answer and hides token and reference before answer',async()=>{
 let submitted;
 const r=runtime({complete:async()=>call('respond_practice',{action:'answer'})},{respond:async x=>{submitted=x.input.answer;return {status:'graded',correct:true,feedback:'隔离评价',reference_answer:'A',explanation:'隔离解释',personal_record_saved:false};}});
 await r.execute({user:1,thread:'one',mode:'guide',message:'我选A，因为升力垂直相对气流'});
 assert.equal(submitted,'我选A，因为升力垂直相对气流');
 const s=runtime({complete:async()=>call('start_practice',{topic:'升力'})},{start:async()=>({exercise_token:'PRIVATE',assessment_context:'PRIVATE',status:'awaiting_answer',stem:question.stem,options:question.options,topic:'升力',question_type:'single',difficulty:'basic',sources:[]})});
 const answer=await s.execute({user:1,thread:'one',mode:'guide',message:'出题'});
 assert.equal(JSON.stringify(answer).includes('PRIVATE'),false);assert.equal(answer.text.includes('参考答案'),false);
});
test('invented source quote is rejected rather than shown as knowledge conclusion',async()=>{
 const r=runtime({complete:async()=>({content:'回答'}),object:async()=>({answer:'错误引用',citations:[{source_id:'s1',quote:'资料不存在的文字'}]})});
 await assert.rejects(r.execute({user:1,thread:'one',mode:'speed',message:'升力是什么'}),e=>e.statusCode===422&&e.agentFailureReason==='citation_invalid');assert.equal(r.releases,1);
});

test('knowledge search expands an empty model-selected subject to actual mounted sources',async()=>{
 const queries=[];let calls=0;
 const execute=createLocalAgent({model:{complete:async()=>++calls===1?call('search_knowledge',{query:'MEL',subject:'aircraft_systems'}):{content:'ready'},object:async()=>({answer:'依据检索原文进行讲解。',citations:[{source_id:source.id,quote}]})},knowledge:{search:async(q,opts)=>{queries.push(opts);return opts.subject?[]:[source];}},practice:{},calculationRegistry:{tools:[]},repository:{acquire:async()=>({state:{}}),save:async()=>{},release:async()=>{}}});
 const result=await execute({user:1,thread:'scope',mode:'guide',message:'查询 MEL 原则'});
 assert.equal(queries.length,2);assert.equal(queries[0].subject,'aircraft_systems');assert.equal(queries[1].subject,undefined);assert.match(result.text,/《隔离测试》/);assert.equal(calls,1);
});
test('explicit answer to an active question is deterministically graded without a model reply',async()=>{
 let seen;
 const r=runtime({complete:async()=>{throw Error('must not use language model for an objective submission');}},{current:()=>({status:'awaiting_answer',awaiting_answer:true,question_type:'single'}),respond:async input=>{seen=input.input;return {status:'graded',correct:false,reference_answer:'B',feedback:'规则判分',explanation:'原文依据',personal_record_saved:true};}});
 const value=await r.execute({user:1,thread:'one',mode:'speed',message:'A',consent:true});
 assert.deepEqual(seen,{action:'answer',answer:'A'});assert.match(value.text,/已写入飞问/);
});
test('generated exercise → first answer → sync → new evidence; repeat sync remains idempotent',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'flyask-practice-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const f=fixture(),now=()=>Date.parse('2026-10-23T03:00:00Z');
 const {createAviation}=await import('../../../tools/original-practice-plugin/src/aviation.js');
 const engine=createAviation({key:Buffer.alloc(32,7),stateDirectory:dir,now,contentOrigin:'flyask_local_knowledge_agent'});
 let generated=false;
 const service=createLocalPractice({engine,repo:f.repo,now,knowledge:{search:async()=>[source]},model:{async object(){if(!generated){generated=true;return structuredClone(question);}return {approved:true,reason:'隔离审题通过'};}}});
 const state={};const q=await service.start({user:1,state,input:{topic_id:10,topic:'测试知识点',subject:'flight_principles'},consent:true});
 assert.equal(q.status,'awaiting_answer');assert.equal(q.reference_answer,'');assert.equal(state.exercise.bound,true);
 const before=await service.evidence(1);assert.equal(before.topics[0].independent_attempts,0);
 const a=await service.respond({user:1,state,input:{action:'answer',answer:'A'},consent:true});assert.equal(a.correct,true);assert.equal(a.personal_record_saved,true);
 await service.respond({user:1,state,input:{action:'status'},consent:true});
 const after=await service.evidence(1);assert.equal(after.topics[0].independent_attempts,1);assert.equal(after.topics[0].independent_correct,1);
 await assert.rejects(service.respond({user:1,state,input:{action:'answer',answer:'B'},consent:true}));
});
test('model generation failure leaves no fake exercise or personal record',async()=>{
 const f=fixture(),state={};let writes=0;
 const s=createLocalPractice({engine:{start(){writes++;}},repo:f.repo,knowledge:{search:async()=>[source]},model:{object:async()=>{throw Object.assign(Error('模型402'),{statusCode:503});}}});
 await assert.rejects(s.start({user:1,state,input:{topic:'升力'},consent:false}));assert.equal(writes,0);assert.equal(state.exercise,undefined);assert.equal(f.sessions.size,0);
});

test('clear concept explanation uses one grounded generation and still verifies the real quote',async()=>{
 let generated=0;
 const r=runtime({complete:async()=>{throw Error('unnecessary planning');},object:async()=>{generated++;return {answer:'升力垂直于相对气流。',citations:[{source_id:source.id,quote}]};}});
 const result=await r.execute({user:1,thread:'concept',mode:'guide',message:'升力的方向与相对气流是什么关系？'});
 assert.equal(generated,1);assert.match(result.text,/《隔离测试》/);assert.equal(r.releases,1);
 const {isDirectKnowledgeQuestion}=require('../services/localAgent');
 for(const message of ['根据我的记录解释薄弱点','帮我讲讲MEL并出题','解释这道题','MEL怎么算限制？','给我提示'])assert.equal(isDirectKnowledgeQuestion(message,null),false);
 assert.equal(isDirectKnowledgeQuestion('帮我讲讲MEL原则',{awaiting_answer:true}),false);
});
