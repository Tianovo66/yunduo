const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createLocalAgent}=require('../services/localAgent');
const {createLocalPractice}=require('../services/localPractice');
const {fixture}=require('./helpers/learning-coach-fixture');
const quote='升力方向垂直于相对气流，阻力方向平行于相对气流。';
const source={id:'s1',file:'隔离测试.md',locator:'第1行',locator_type:'markdown_lines',text:quote};
const call=(name,args)=>({tool_calls:[{id:'call1',type:'function',function:{name,arguments:JSON.stringify(args)}}]});
const input={user:1,thread:'isolated',mode:'guide',message:'出一道题',consent:true};
function runtime({model,practice={},knowledge={search:async()=>[source]},registry={tools:[]},repository}={}) {
  const states=new Map(),events=[];let released=0,saved=0;
  const repo=repository||{async acquire(user,thread,mode){const key=[user,thread,mode].join(':');if(!states.has(key))states.set(key,{});return {state:states.get(key)};},async save(){saved++;},async release(){released++;}};
  const execute=createLocalAgent({model,practice,knowledge,calculationRegistry:registry,repository:repo});
  return {run:values=>execute({...input,onGraphEvent:e=>events.push(e),...values}),states,events,get released(){return released;},get saved(){return saved;}};
}

test('framework executes grounded generation → raw answer → saved evidence without model regrading',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'flyask-graph-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const {createAviation}=await import('../../../tools/original-practice-plugin/src/aviation.js');
  const f=fixture(),engine=createAviation({key:Buffer.alloc(32,7),stateDirectory:dir,contentOrigin:'flyask_local_knowledge_agent'});
  const question={type:'single',stem:'根据给定原文，升力与相对气流的方向关系是什么？',options:[{label:'A',text:'垂直'},{label:'B',text:'平行'}],answer:['A'],reference_answer:'A，垂直。',explanation:quote,hints:['核对定义','考虑力的分解','区分垂直与平行'],citations:[{source_id:'s1',quote}],rubric:[]};
  let plans=0;
  const model={complete:async()=>{plans++;return call('start_practice',{topic:'测试知识点',topic_id:10});},object:async(_prompt,_input,options)=>options.purpose==='review'?{approved:true,reason:'隔离审题'}:structuredClone(question)};
  const knowledge={search:async()=>[source]};
  const practice=createLocalPractice({engine,repo:f.repo,model,knowledge});
  const respond=practice.respond;let received;
  practice.respond=async value=>{received=value.input.answer;return respond(value);};
  const r=runtime({model,practice,knowledge});
  const q=await r.run();assert.equal(q.practice.status,'awaiting_answer');assert.equal(q.practice.exercise_token,undefined);
  const graded=await r.run({message:' A '});assert.equal(graded.practice.correct,true);assert.equal(graded.practice.personal_record_saved,true);
  assert.equal(received,' A '); // The graph preserves the exact message; the existing engine trims its stored answer.
  assert.equal(engine.status({exercise_token:r.states.get('1:isolated:guide').exercise.token}).first_answer,'A');
  const ev=await practice.evidence(1);assert.equal(ev.topics[0].independent_attempts,1);
  assert.equal(plans,1);assert.equal(r.released,2);
  assert.deepEqual(r.events.filter(e=>e.state==='running').map(e=>e.node),['dispatch','plan','tools','dispatch','respond']);
  assert.ok(r.events.every(e=>Object.keys(e).every(k=>['run_id','framework','node','state','round','elapsed_ms'].includes(k))));
  assert.equal(new Set(r.events.map(e=>e.run_id)).size,2);
});

test('five planning rounds remain bounded and release the session on exhaustion',async()=>{
  let calls=0;
  const r=runtime({model:{complete:async()=>{calls++;return call('search_knowledge',{query:'升力'});}}});
  await assert.rejects(r.run({message:'检索相关资料'}),e=>e.statusCode===422&&/步骤已达上限/.test(e.message));
  assert.equal(calls,5);assert.equal(r.released,1);
});

test('failed practice write is not retried by the framework or converted to success',async()=>{
  let writes=0;
  const r=runtime({model:{complete:async()=>call('start_practice',{topic:'升力'})},practice:{start:async()=>{writes++;throw Object.assign(Error('isolated write failed'),{statusCode:503});}}});
  await assert.rejects(r.run(),/isolated write failed/);
  assert.equal(writes,1);assert.equal(r.saved,0);assert.equal(r.released,1);
  assert.equal(r.events.filter(e=>e.node==='tools'&&e.state==='error').length,1);
});

test('oversized tool batches and unknown tools fail before business side effects',async()=>{
  for(const decision of [{tool_calls:Array.from({length:4},()=>call('start_practice',{topic:'升力'}).tool_calls[0])},call('delete_everything',{})]) {
    let writes=0;
    const r=runtime({model:{complete:async()=>decision},practice:{start:async()=>{writes++;}}});
    await assert.rejects(r.run(),e=>e.statusCode===422);assert.equal(writes,0);assert.equal(r.released,1);
  }
});

test('cancel during an in-flight business operation waits for settlement before releasing lease',async()=>{
  const controller=new AbortController();let entered,finish;
  const started=new Promise(r=>{entered=r;}),pending=new Promise(r=>{finish=r;});
  const r=runtime({model:{complete:async()=>call('start_practice',{topic:'升力'})},practice:{start:async()=>{entered();await pending;return {status:'awaiting_answer',question_type:'single',stem:'隔离题目',sources:[]};}}});
  const task=r.run({signal:controller.signal});const rejection=assert.rejects(task,/cancelled/);
  await started;controller.abort(Error('cancelled'));await new Promise(r=>setImmediate(r));
  assert.equal(r.released,0);finish();await rejection;assert.equal(r.released,1);
});

test('already cancelled request never calls model or tools and still releases acquired lease',async()=>{
  const controller=new AbortController();controller.abort(Error('cancelled'));
  const r=runtime({model:{complete:async()=>{assert.fail('model must not run');}}});
  await assert.rejects(r.run({signal:controller.signal}),/cancelled/);assert.equal(r.released,1);
});

test('concurrent graph invocations keep source evidence and answers separate',async()=>{
  const knowledge={search:async query=>{await new Promise(r=>setImmediate(r));return [{...source,id:query,text:query+'隔离原文依据'}];}};
  const model={object:async(_prompt,value)=>({answer:value.question,citations:[{source_id:value.sources[0].id,quote:value.sources[0].text}]}),complete:async()=>({content:null})};
  const r=runtime({model,knowledge});
  const [a,b]=await Promise.all([r.run({user:1,message:'解释甲方条件'}),r.run({user:2,message:'解释乙方条件'})]);
  assert.equal(a.sources[0].id,'解释甲方条件');assert.equal(b.sources[0].id,'解释乙方条件');assert.equal(r.released,2);
});

test('host tracing flags fail closed before cloud uploads; local observer failures do not fail an answer',async()=>{
  const keys=['LANGSMITH_TRACING','LANGCHAIN_TRACING_V2','LANGCHAIN_TRACING'];
  const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));const previousFetch=global.fetch;let requests=0;
  try {
    for(const key of keys)process.env[key]='true';
    global.fetch=async()=>{requests++;throw Error('no external tracing allowed');};
    const r=runtime({model:{object:async()=>({answer:'升力解释',citations:[{source_id:'s1',quote}]})}});
    await assert.rejects(r.run({message:'解释升力'}),e=>e.statusCode===503&&/本地脱敏/.test(e.message));
    assert.equal(requests,0);assert.equal(r.released,1);
    for(const key of keys)delete process.env[key];
    const value=await r.run({message:'解释升力',onGraphEvent:()=>{throw Error('observer failed');}});
    assert.match(value.text,/升力解释/);assert.equal(requests,0);
  } finally {global.fetch=previousFetch;for(const key of keys){if(old[key]===undefined)delete process.env[key];else process.env[key]=old[key];}}
});
