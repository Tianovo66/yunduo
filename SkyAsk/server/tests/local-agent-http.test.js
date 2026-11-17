// Real Express/auth/controller/graph/model-adapter/SSE, isolated model + storage.
const test=require('node:test');
const assert=require('node:assert/strict');
const express=require('express');
const jwt=require('jsonwebtoken');
const mock=(name,exports)=>{const id=require.resolve(name);require.cache[id]={id,filename:id,loaded:true,exports};};
const config={localAgent:{enabled:true,endpoint:'https://isolated.example/v1',apiKey:'isolated',model:'isolated'},nuwa:{},jwtSecret:'isolated-local-http-secret-123456789012345'};
const saved=[],bindings=[],diagnostics=[],settled=[];
mock('../config/env',config);
mock('../config/logger',{error(){},info(){},warn(){},debug:e=>diagnostics.push(e)});
mock('../db/queries',{isTokenRevoked:async()=>false,getAiConversations:async()=>[],saveAiMessage:async value=>saved.push(value)});
mock('../db/personalLearning',{});
mock('../db/localAgentThreads',{acquire:async(user,thread,mode)=>{bindings.push({user,thread,mode});return {state:{}};},release:async()=>{},save:async()=>{}});
mock('../db/securityBudgets',{budgets:()=>({usage:async()=>({remaining:20000}),reserve:async()=>({settle:async(...args)=>settled.push(args)})})});
const quote='升力方向垂直于相对气流。';
mock('../services/localKnowledge',{knowledge:()=>({search:async()=>[{id:'s1',file:'隔离测试.md',text:quote}]})});
const practice=require('../services/localPractice');mock('../services/localPractice',{...practice,localEngine:async()=>({})});
const direct=require('../utils/directModel');
mock('../utils/directModel',{createDirectModel:cfg=>direct.createDirectModel({...cfg,fetchImpl:async(_url,init)=>{
  const body=JSON.parse(init.body);
  const message=body.response_format?{content:JSON.stringify({answer:quote,citations:[{source_id:'s1',quote}]})}:{tool_calls:[{id:'call1',function:{name:'learning_review',arguments:'{}'}}]};
  return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',...message}}],usage:{total_tokens:20}});
}})});
const {chat}=require('../controllers/aiController');
const auth=require('../middleware/auth');
test('JWT → LangGraph → existing SSE contract keeps users isolated and authorization failures explicit',async t=>{
  const app=express();app.use(express.json());app.post('/chat',auth,chat);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>{server.closeAllConnections();server.close();});
  async function request(user,message){
    const token=jwt.sign({id:user,username:'isolated',jti:'isolated-'+user},config.jwtSecret,{expiresIn:'10m'});
    const response=await fetch(`http://127.0.0.1:${server.address().port}/chat`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({thread_id:'shared-name',mode:'guide',message,reduce_motion:true})});
    assert.equal(response.status,200);assert.match(response.headers.get('content-type'),/text\/event-stream/);
    return (await response.text()).split('\n').filter(l=>l.startsWith('data: ')).map(l=>JSON.parse(l.slice(6)));
  }
  for(const user of [1,2]) {
    const events=await request(user,'解释升力');
    assert.equal(events.find(e=>e.type==='session').session_key,`${user}_thread_shared-name`);
    assert.ok(events.some(e=>e.type==='tool_result'&&e.tool==='search_knowledge'));
    assert.ok(events.some(e=>e.type==='chunk'&&e.content.includes('升力')));
    assert.equal(events.find(e=>e.type==='usage').tokens,20);
    assert.ok(events.some(e=>e.type==='done'));assert.ok(!events.some(e=>e.type==='error'));
    assert.equal(JSON.stringify(events).includes('exercise_token'),false);
  }
  const denied=await request(1,'读取我的学习记录');
  assert.ok(denied.some(e=>e.type==='error'&&e.message.includes('授权')));
  assert.ok(!denied.some(e=>e.type==='done'));
  assert.equal(saved.length,4);assert.equal(new Set(bindings.map(b=>b.thread)).size,2);
  assert.equal(settled.length,3);assert.ok(settled.every(([success,tokens])=>success&&tokens===20));
  assert.ok(diagnostics.some(e=>e.node==='answer'&&e.framework==='langgraph'));
  assert.ok(diagnostics.every(e=>!('conversation' in e)&&!('sources' in e)));
});
