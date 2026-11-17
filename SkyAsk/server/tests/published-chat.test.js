const test=require('node:test');
const assert=require('node:assert/strict');
const {createPublishedChat}=require('../services/publishedAgentChat');
test('maintenance prevents remote calls and grant creation',async()=>{
  const execute=createPublishedChat({settings:{nativeMaintenance:true},repository:{acquire(){throw Error('must not acquire');}},clientFactory(){throw Error('must not call');},grantCall(){throw Error('must not grant');}});
  await assert.rejects(execute({req:{user:{id:1},headers:{},body:{}},thread:'isolated',mode:'guide',message:'你好'}),e=>e.statusCode===503&&e.publicMessage.includes('维护'));
});
test('initial client and binding errors have safe public messages, no invalid release',async()=>{
  for(const step of ['client','binding']){
    const failure=Object.assign(new Error('隔离服务暂不可用'),{statusCode:503});
    const execute=createPublishedChat({settings:{nativeAgentApiKey:'isolated',nativeGuideId:'33295753'},repository:{async acquire(){throw failure;},release(){throw Error('must not release');}},clientFactory(){if(step==='client')throw failure;return {};}});
    await assert.rejects(execute({req:{user:{id:1},headers:{},body:{}},thread:'isolated',mode:'guide',message:'你好'}),e=>e===failure&&e.publicMessage==='隔离服务暂不可用');
  }
});
test('speed selects its own key',async()=>{
  let selected;
  const execute=createPublishedChat({settings:{nativeAgentApiKey:'guide-isolated',nativeSpeedAgentApiKey:'speed-isolated',nativeSpeedId:'33301418'},repository:{async acquire(){return {conversationId:'123'};},async release(){}},clientFactory({apiKey}){selected=apiKey;return {async chat(){return 'isolated';}};}});
  await execute({req:{user:{id:1},headers:{},body:{}},thread:'isolated',mode:'speed',message:'你好'});
  assert.equal(selected,'speed-isolated');
});
test('website own identity, separate threads and scopes; codes never enter message or saved mapping',async()=>{
  const bindings=new Map(),calls=[],grants=[],released=[];let next=100;
  const repository={async acquire(user,thread,mode,agentId,create){const key=[user,thread,mode,agentId].join(':');if(!bindings.has(key))bindings.set(key,await create());return {key,conversationId:bindings.get(key)};},async release(b){released.push(b.key);}};
  const execute=createPublishedChat({repository,settings:{nativeAgentApiKey:'server-only',nativeGuideId:'33295753',nativeSpeedId:'33301418'},
    clientFactory:()=>({async create(){return String(next++);},async chat(input){calls.push(input);input.onChunk?.('真实协议隔离回复');return '真实协议隔离回复';}}),
    grantCall:async(req,path,input)=>{grants.push({user:req.user.id,path,input});return {learning_code:'x'.repeat(32)};}});
  const req=user=>({user:{id:user},headers:{authorization:'Bearer isolated'},body:{learning_consent:true}});
  await execute({req:req(1),thread:'one',mode:'guide',message:'学生原文'});
  await execute({req:req(1),thread:'one',mode:'guide',message:'继续'});
  await execute({req:req(2),thread:'one',mode:'guide',message:'其他学生'});
  await execute({req:req(1),thread:'two',mode:'guide',message:'新对话'});
  await execute({req:req(1),thread:'one',mode:'speed',message:'快速版'});
  assert.equal(calls[0].conversationId,calls[1].conversationId);assert.equal(new Set(calls.map(c=>c.conversationId)).size,4);
  assert.equal(calls[0].message,'学生原文');assert.equal(calls[0].variables.learning_code,'x'.repeat(32));
  assert.equal(grants[0].path,'/authorize');assert.deepEqual(grants[0].input.scopes,['learning:read','learning:practice']);assert.equal(grants[1].path,'/revoke');
  assert.equal(released.length,5);assert.equal(JSON.stringify([...bindings]).includes('xxx'),false);
  await assert.rejects(execute({req:{user:{id:1,service:true},headers:{},body:{}},thread:'one',mode:'guide',message:'x'}),e=>e.statusCode===403);
});
test('no student consent means no grant; provider failure still revokes and releases',async()=>{
  const paths=[],release=[];let shouldFail=false;
  const execute=createPublishedChat({repository:{acquire:async()=>({conversationId:'123'}),release:async b=>release.push(b)},
    settings:{nativeAgentApiKey:'server-only',nativeGuideId:'33295753'},
    clientFactory:()=>({chat:async input=>{assert.equal(input.variables.learning_code,shouldFail?'x'.repeat(32):'');if(shouldFail)throw Error('isolated provider outage');return '回复';}}),
    grantCall:async(_req,path)=>{paths.push(path);return {learning_code:'x'.repeat(32)};}});
  await execute({req:{user:{id:1},headers:{},body:{}},thread:'one',mode:'guide',message:'概念问题'});assert.equal(paths.length,0);
  shouldFail=true;await assert.rejects(execute({req:{user:{id:1},headers:{},body:{learning_consent:true}},thread:'one',mode:'guide',message:'练习'}),/outage/);
  assert.deepEqual(paths,['/authorize','/revoke']);assert.equal(release.length,2);
});
