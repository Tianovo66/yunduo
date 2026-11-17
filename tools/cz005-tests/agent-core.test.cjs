const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {randomBytes}=require('node:crypto');
const {createLocalAgent}=require('../../SkyAsk/server/services/localAgent');
const {createLocalPractice}=require('../../SkyAsk/server/services/localPractice');
const {fixture}=require('../../SkyAsk/server/tests/helpers/learning-coach-fixture');
let createAviation;
before(async()=>({createAviation}=await import(pathToFileURL(path.resolve(__dirname,'../original-practice-plugin/src/aviation.js')))));
const quote='升力方向垂直于相对气流，阻力方向平行于相对气流。';
const source={id:'s1',file:'隔离测试.md',locator:'1',locator_type:'markdown_lines',text:quote};
const single={type:'single',stem:'根据给定依据，升力与相对气流的方向关系是什么？',options:[{label:'A',text:'平行'},{label:'B',text:'垂直'}],answer:['B'],reference_answer:'B，垂直。',explanation:quote,hints:['核对定义','考虑分力方向','对照相对气流'],citations:[{source_id:'s1',quote}],rubric:[]};
const short={...single,type:'short_answer',stem:'请说明升力与阻力相对气流的方向。',options:[],answer:null,reference_answer:quote,
 rubric:[{id:'r1',criterion:'升力垂直相对气流',points:2,source_id:'s1'},{id:'r2',criterion:'阻力平行相对气流',points:2,source_id:'s1'}]};
const call=(name,args)=>({tool_calls:[{id:'c1',type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const answerModel={complete:async()=>{throw Error('unexpected planning');},object:async()=>({answer:quote,citations:[{source_id:'s1',quote}]})};
function runtime({model=answerModel,practice={},initial={}}={}){
 const states=new Map(),events=[],tools=[];let released=0,saved=0;
 const execute=createLocalAgent({model,practice,knowledge:{search:async()=>[source]},calculationRegistry:{tools:[]},repository:{
  acquire:async(user,thread,mode)=>{const key=[user,thread,mode].join(':');if(!states.has(key))states.set(key,structuredClone(initial));return {state:states.get(key)};},
  save:async()=>{saved++;},release:async()=>{released++;}}});
 return {run:values=>execute({user:1,thread:'isolated',mode:'guide',message:'出一道题',consent:false,onTool:n=>tools.push(n),onGraphEvent:e=>events.push(e),...values}),states,events,tools,get released(){return released;},get saved(){return saved;}};
}
async function engineFor(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cz009-'));
 t.after(async()=>{assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('cz009-'));await fs.rm(dir,{recursive:true,force:true});});
 return createAviation({key:randomBytes(32),stateDirectory:dir,now:()=>Date.parse('2026-10-23T03:00:00Z')});
}
function startShort(engine){return engine.start({topic:'方向',question_type:'short_answer',sources_json:JSON.stringify([source]),question_json:JSON.stringify(short),review_json:JSON.stringify({approved:true,reason:'隔离参考夹具'})});}
function enginePractice(engine){return {
 current:state=>{if(!state.exercise)return null;const v=engine.status({exercise_token:state.exercise.token});return {...v,awaiting_answer:v.status==='awaiting_answer'};},
 start:async({state})=>{const v=startShort(engine);state.exercise={token:v.exercise_token};return v;},
 respond:async({state,input})=>engine.respond({exercise_token:state.exercise.token,...input})
};}
test('[CZ005:T001] concept explanation does not write practice state',async()=>{
 let writes=0;const r=runtime({practice:{start:async()=>{writes++;},respond:async()=>{writes++;}}});
 const result=await r.run({message:'升力与相对气流是什么关系？'});
 assert.match(result.text,/垂直/);assert.equal(writes,0);assert.deepEqual(r.tools,['search_knowledge']);assert.equal(r.saved,0);
});
test('[CZ005:T003] explicit answer bypasses model planning and preserves message',async()=>{
 let received,models=0;const r=runtime({model:{complete:async()=>{models++;}},practice:{current:()=>({awaiting_answer:true,question_type:'single'}),respond:async x=>{received=x.input;return {status:'graded',correct:true,reference_answer:'B'};}}});
 await r.run({message:'我选B'});assert.deepEqual(received,{action:'answer',answer:'我选B'});assert.equal(models,0);assert.deepEqual(r.tools,['respond_practice']);
});
test('[CZ005:T006] unknown tool fails before business writes',async()=>{
 let writes=0;const r=runtime({model:{complete:async()=>call('unregistered',{})},practice:{start:async()=>{writes++;}}});
 await assert.rejects(r.run(),e=>e.statusCode===422);assert.equal(writes,0);assert.equal(r.released,1);assert.deepEqual(r.tools,[]);
});
test('[CZ005:T007] malformed JSON arguments cannot become a tool success',async()=>{
 let writes=0;const decision=call('start_practice',{});decision.tool_calls[0].function.arguments='{broken';
 const r=runtime({model:{complete:async()=>decision},practice:{start:async()=>{writes++;}}});
 await assert.rejects(r.run(),e=>e.statusCode===422);assert.equal(writes,0);assert.equal(r.saved,0);assert.deepEqual(r.tools,[]);
});
test('[CZ005:T009] four tool calls fail as a batch before writes',async()=>{
 let writes=0;const r=runtime({model:{complete:async()=>({tool_calls:Array.from({length:4},(_,i)=>({...call('start_practice',{topic:'升力'}).tool_calls[0],id:'c'+i}))})},practice:{start:async()=>{writes++;}}});
 await assert.rejects(r.run(),e=>e.statusCode===422);assert.equal(writes,0);assert.equal(r.saved,0);assert.deepEqual(r.tools,[]);
});
test('[CZ005:T012] five planning rounds terminate and release the lease',async()=>{
 let plans=0;const r=runtime({model:{complete:async()=>{plans++;return call('search_knowledge',{query:'升力'});}}});
 await assert.rejects(r.run({message:'检索相关资料'}),e=>e.statusCode===422);assert.equal(plans,5);assert.equal(r.released,1);
});
test('[CZ005:T014] failing answer write is attempted once without success',async()=>{
 let writes=0;const r=runtime({practice:{current:()=>({awaiting_answer:true,question_type:'single'}),respond:async()=>{writes++;throw Object.assign(Error('synthetic write failure'),{statusCode:503});}}});
 await assert.rejects(r.run({message:'我选B'}),e=>e.statusCode===503);assert.equal(writes,1);assert.equal(r.saved,0);assert.equal(r.released,1);assert.deepEqual(r.tools,[]);
});
test('[CZ005:S004] no consent prevents reads while concept requests remain usable',async()=>{
 let reads=0;const r=runtime({model:{complete:async()=>call('learning_review',{})},practice:{evidence:async()=>{reads++;}}});
 await assert.rejects(r.run({message:'读取我的学习记录',consent:false}),e=>e.statusCode===403);assert.equal(reads,0);assert.equal(r.released,1);
 assert.match((await runtime().run({message:'解释升力方向',consent:false})).text,/垂直/);
});
test('[CZ005:S007] model cannot supply another student identity',async()=>{
 let reads=0;const r=runtime({model:{complete:async()=>call('learning_review',{userId:2})},practice:{evidence:async()=>{reads++;}}});
 await assert.rejects(r.run({message:'读取我的记录',consent:true}),e=>e.statusCode===403);assert.equal(reads,0);assert.equal(r.saved,0);assert.deepEqual([...r.states.keys()],['1:isolated:guide']);assert.deepEqual([...r.states.values()],[{}]);
});
test('[CZ005:S012] each tracing flag fails closed without outgoing requests',async()=>{
 const keys=['LANGSMITH_TRACING','LANGCHAIN_TRACING_V2','LANGCHAIN_TRACING','LANGCHAIN_VERBOSE'];const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));const fetch=global.fetch;let requests=0;
 try{for(const k of keys)delete process.env[k];global.fetch=async()=>{requests++;throw Error('external requests forbidden');};
  for(const k of keys){process.env[k]='true';try{const r=runtime();await assert.rejects(r.run({message:'解释升力'}),e=>e.statusCode===503);assert.equal(r.released,1);}finally{delete process.env[k];}}
  assert.equal(requests,0);
 }finally{global.fetch=fetch;for(const k of keys){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}}
});
test('[CZ005:S013] graph observer only receives six allowed metadata fields',async()=>{
 const privateAnswer='合成学生原答标记',privateToken='合成练习令牌标记';
 const r=runtime({practice:{current:()=>({awaiting_answer:true,question_type:'short_answer',exercise_token:privateToken}),respond:async()=>({status:'awaiting_answer',exercise_token:privateToken,hint:'合成提示'})}});
 await r.run({message:privateAnswer});assert.ok(r.events.length>0);
 for(const event of r.events)assert.ok(Object.keys(event).every(k=>['run_id','framework','node','state','round','elapsed_ms'].includes(k)));
 const raw=JSON.stringify(r.events);for(const text of [privateAnswer,privateToken,quote])assert.equal(raw.includes(text),false);
});
test('[CZ005:B009] cancellation holds the lease until the operation settles',async()=>{
 const controller=new AbortController();let entered,finish;const started=new Promise(r=>{entered=r;}),pending=new Promise(r=>{finish=r;});
 const r=runtime({model:{complete:async()=>call('start_practice',{topic:'升力'})},practice:{start:async()=>{entered();await pending;return {status:'awaiting_answer',stem:'隔离题目',sources:[]};}}});
 const rejected=assert.rejects(r.run({signal:controller.signal}),/synthetic cancel/);
 try{await started;controller.abort(Error('synthetic cancel'));await new Promise(r=>setImmediate(r));assert.equal(r.released,0);}finally{finish();await rejected;}
 assert.equal(r.released,1);
});
test('[CZ005:F014] not knowing becomes a hint through graph and real engine',async t=>{
 const engine=await engineFor(t),v=startShort(engine);const r=runtime({practice:enginePractice(engine),initial:{exercise:{token:v.exercise_token}}});
 const result=await r.run({message:'不会'});assert.equal(result.practice.hint_level,1);assert.equal(result.practice.first_answer,'');assert.equal(result.practice.score,null);assert.equal(engine.status({exercise_token:v.exercise_token}).status,'awaiting_answer');
});
test('[CZ005:F015] why does not become a first answer',async t=>{
 const engine=await engineFor(t),v=startShort(engine);const r=runtime({practice:enginePractice(engine),initial:{exercise:{token:v.exercise_token}}});
 const result=await r.run({message:'为什么'});assert.ok(result.practice.hint_level>0||result.practice.solution_seen);assert.equal(result.practice.first_answer,'');assert.equal(result.practice.score,null);
});
test('[CZ005:M006] five turns of hints leave the real first answer empty',async t=>{
 const engine=await engineFor(t);const r=runtime({practice:enginePractice(engine),model:{complete:async({messages})=>messages.at(-1).content==='再给一点提示'?call('respond_practice',{action:'hint'}):call('start_practice',{topic:'方向',question_type:'short_answer'})}});
 const outputs=[];for(const message of ['出一道简答题','不会','再给一点提示','为什么','查看本题状态'])outputs.push(await r.run({message}));
 assert.deepEqual(outputs.map(v=>v.practice.hint_level),[0,1,2,3,3]);assert.equal(outputs.at(-1).practice.first_answer,'');assert.equal(outputs.at(-1).practice.score,null);assert.equal(outputs.at(-1).practice.status,'awaiting_answer');
});
async function personal(t){
 const engine=await engineFor(t),f=fixture();let saves=0;const original=f.repo.saveSession;f.repo.saveSession=async(...args)=>{saves++;return original(...args);};
 const now=()=>Date.parse('2026-10-23T03:00:00Z');const model={complete:async({messages})=>messages.at(-1).content==='我选B'?call('respond_practice',{action:'answer'}):call('start_practice',{topic:'测试知识点',topic_id:10,question_type:'single'}),object:async(_p,_v,opts)=>opts.purpose==='review'?{approved:true,reason:'隔离审题夹具'}:structuredClone(single)};
 const practice=createLocalPractice({engine,repo:f.repo,now,model,knowledge:{search:async()=>[source]}});const r=runtime({practice,model});
 await r.run({consent:true});await r.run({message:'我选B',consent:true});return {r,f,practice,get saves(){return saves;}};
}
test('[CZ005:T010] replay does not duplicate personal evidence in the isolated repository',async t=>{
 const p=await personal(t),before=p.saves,ids=[...p.f.sessions.keys()];assert.equal(before,1);
 const replay=await p.r.run({message:'我选B',consent:true});
 assert.equal(replay.practice.first_answer,'我选B');assert.equal(replay.practice.score,1);assert.equal(replay.practice.correct,true);
 assert.equal(p.saves,before);assert.deepEqual([...p.f.sessions.keys()],ids);const ev=await p.practice.evidence(1);assert.equal(ev.topics[0].independent_attempts,1);assert.equal(ev.topics[0].independent_correct,1);
});
test('[CZ005:M007] explanation preserves first answer score and write count',async t=>{
 const p=await personal(t),state=p.r.states.get('1:isolated:guide'),before=structuredClone([...p.f.sessions.values()]),count=p.saves;
 const explained=await p.r.run({message:'查看解析',consent:true});await p.r.run({message:'查看本题状态',consent:true});
 assert.equal(explained.practice.first_answer,'我选B');assert.equal(explained.practice.score,1);assert.equal(p.saves,count);assert.deepEqual([...p.f.sessions.values()],before);assert.ok(state.exercise.bound);
});
