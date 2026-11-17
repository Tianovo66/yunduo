const test=require('node:test');
const assert=require('node:assert/strict');
const jwt=require('jsonwebtoken');
const express=require('express');
function mock(path,exports){const id=require.resolve(path);require.cache[id]={id,filename:id,loaded:true,exports};}
const config={nuwa:{nativeAgentEnabled:true,nativeAgentApiKey:'isolated-published-agent-key',nativeGuideId:'33295753',nativeSpeedId:'33301418',usePlatformSystemPrompt:true,defaultMode:'guide'},jwtSecret:'isolated-native-http-test-secret-long-enough'};
const saved=[],bindings=new Map(),calls=[];let next=900;
mock('../config/env',config);mock('../config/logger',{error(){},info(){},warn(){}});
mock('../db/queries',{isTokenRevoked:async()=>false,getUserWeakPoints:async()=>[],getAiConversations:async()=>[],saveAiMessage:async x=>saved.push(x)});
mock('../db/platformConversations',{createConversationRepository:()=>({async acquire(user,thread,mode,agentId,create){const key=[user,thread,mode,agentId].join(':');if(!bindings.has(key))bindings.set(key,await create());return {conversationId:bindings.get(key)};},async release(){}})});
mock('../middleware/aiBudget',{startTokenBudget:async(_req,_res,messages)=>({messages,maxTokens:2048})});
const {chat}=require('../controllers/aiController');
const auth=require('../middleware/auth');
test('website JWT → native published Agent → website SSE keeps accounts isolated without iframe or student platform login',async t=>{
  const originalFetch=global.fetch;
  global.fetch=async(url,init)=>{
    if(typeof url==='string'&&url.startsWith('https://agent.nuwax.com/')){
      calls.push({url,init});assert.equal(init.headers.Authorization,'Bearer isolated-published-agent-key');
      if(url.endsWith('/conversation/add'))return Response.json({code:'0000',data:next++});
      if(url.endsWith('/stop'))return Response.json({code:'0000'});
      const input=JSON.parse(init.body);assert.equal(input.debug,false);assert.equal(input.variableParams.learning_code,'x'.repeat(32));
      return new Response('data: '+JSON.stringify({eventType:'FINAL_RESULT',completed:true,data:{success:true,outputText:'隔离测试：飞问原生智能体回复',totalTokens:20}})+'\n\n');
    }
    if(typeof url==='string'&&url.startsWith('http://127.0.0.1:3473/'))return Response.json({code:0,data:url.endsWith('/authorize')?{learning_code:'x'.repeat(32)}:{revoked:true}});
    return originalFetch(url,init);
  };
  const app=express();app.use(express.json());app.post('/chat',auth,chat);
  const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  t.after(()=>{global.fetch=originalFetch;server.closeAllConnections();server.close();});
  const request=async user=>{
    const token=jwt.sign({id:user,username:'isolated-'+user,jti:'isolated-jti-'+user},config.jwtSecret,{expiresIn:'10m'});
    return originalFetch(`http://127.0.0.1:${server.address().port}/chat`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({thread_id:'same-local-thread',mode:'guide',message:'根据我的做题记录给个建议',learning_consent:true})});
  };
  const one=await request(1),two=await request(2);assert.equal(one.status,200);assert.equal(two.status,200);
  const body=await one.text();await two.text();assert.match(body,/'?chunk'?/);assert.match(body,/飞问原生智能体回复/);assert.match(body,/"type":"done"/);
  assert.equal(bindings.size,2);assert.equal(new Set(bindings.values()).size,2);
  assert.equal(saved.filter(x=>x.role==='user').length,2);assert.equal(saved.some(x=>x.content.includes('x'.repeat(32))),false);
  assert.equal(calls.filter(x=>x.url.endsWith('/conversation/add')).length,2);
});
