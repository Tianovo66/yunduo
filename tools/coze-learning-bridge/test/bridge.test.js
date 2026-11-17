import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {createServer} from '../src/server.js';
import {openApi} from '../src/contract.js';
async function setup(t){
  let clock=1000000,revoked=false;const seen=[];
  const server=createServer({now:()=>clock,fetchImpl:async(url,options)=>{
    seen.push({url,...options});const user=options.headers.Authorization==='Bearer student_A'?'A':'B';
    if(revoked)return Response.json({code:401},{status:401});
    if(url.endsWith('/stats/mine'))return Response.json({code:0,data:{today:1}});
    if(url.includes('/learning/evidence'))return Response.json({code:0,data:{data_source:'flyask_authenticated_database',is_demo:false,owner_test_only:user,topics:[]}});
    if(url.endsWith('/plans/preview'))return Response.json({code:0,data:{id:randomUUID(),status:'draft',config:JSON.parse(options.body)}});
    if(url.includes('/respond'))return Response.json({code:0,data:{id:randomUUID(),personal_record_saved:true,answer_raw:JSON.parse(options.body).answer_raw}});
    if(url.includes('/external-practice/sync'))return Response.json({code:0,data:{id:randomUUID(),topic_id:10,personal_record_saved:true,result:{status:'graded',correct:true}}});
    if(url.includes('/stats/trend'))return Response.json({code:0,data:[]});
    if(url.includes('/plans/'))return Response.json({code:404},{status:404});
    return Response.json({code:0,data:{evidence:{topics:[]},plans:[]}});
  }});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
  const base=`http://127.0.0.1:${server.address().port}`;
  const post=(path,input,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(input)});
  const authorize=async(user='A',scopes=['learning:read'])=>{const r=await post('/plugins/coze-learning/authorize',{consent:true,scopes},{Authorization:'Bearer student_'+user});assert.equal(r.status,200);return (await r.json()).data.learning_code;};
  return {post,authorize,seen,advance:()=>{clock+=300001;},revokeLogin:()=>{revoked=true;}};
}
test('App authorization is explicit, scoped, short-lived and never accepts a model identity',async t=>{
  const f=await setup(t),p='/plugins/coze-learning/authorize';
  assert.equal((await f.post(p,{consent:true,scopes:['learning:read']})).status,401);
  assert.equal((await f.post(p,{consent:false,scopes:['learning:read']},{Authorization:'Bearer student_A'})).status,400);
  assert.equal((await f.post(p,{consent:true,scopes:['learning:read'],userId:2},{Authorization:'Bearer student_A'})).status,400);
  const learning_code=await f.authorize();
  assert.equal((await f.post('/plugins/coze-learning/preview',{learning_code,goal:'课程学习',source:'bank',question_types:['single'],request_key:randomUUID()})).status,403);
  f.advance();assert.equal((await f.post('/plugins/coze-learning/evidence',{learning_code})).status,401);
});
test('two students stay isolated and only fixed loopback receives their login tokens',async t=>{
  const f=await setup(t),codes=await Promise.all([f.authorize('A'),f.authorize('B')]);
  const values=await Promise.all(codes.map(async learning_code=>(await (await f.post('/plugins/coze-learning/evidence',{learning_code,subject_id:9})).json()).data));
  assert.deepEqual(values.map(v=>v.owner_test_only),['A','B']);
  assert.ok(f.seen.every(v=>v.url.startsWith('http://127.0.0.1:8080/api/v1/')));
  assert.equal((await f.post('/plugins/coze-learning/evidence',{learning_code:codes[0],user_id:2})).status,400);
  assert.equal((await f.post('/plugins/coze-learning/evidence',{learning_code:codes[0]},{'X-Skyask-Service-Token':'shared'})).status,403);
});
test('personal write inputs retain raw text and backend failures do not become success',async t=>{
  const f=await setup(t),learning_code=await f.authorize('A',['learning:read','learning:plan','learning:practice']);
  const args={learning_code,exercise_id:randomUUID(),action:'answer',answer_raw:' 原文\n不改写 ',reason_raw:'真实依据',used_time:17};
  const response=await f.post('/plugins/coze-learning/respond',args);assert.equal(response.status,200);assert.equal((await response.json()).data.answer_raw,args.answer_raw);
  const call=f.seen.at(-1);assert.equal(JSON.parse(call.body).learning_code,undefined);assert.equal(JSON.parse(call.body).userId,undefined);
  assert.equal((await f.post('/plugins/coze-learning/plan',{learning_code,plan_id:'../other'})).status,400);
  assert.equal((await f.post('/plugins/coze-learning/plan',{learning_code,plan_id:randomUUID()})).status,404);
  f.revokeLogin();assert.equal((await f.post('/plugins/coze-learning/evidence',{learning_code})).status,401);
});
test('MCP exposes real tools and checks per-student capabilities on every call',async t=>{
  const f=await setup(t),headers={Accept:'application/json, text/event-stream'},rpc=(method,params,id=1)=>f.post('/coze-learning/mcp',{jsonrpc:'2.0',id,method,params},headers);
  const initialized=await (await rpc('initialize',{protocolVersion:'2025-03-26',clientInfo:{name:'isolated',version:'1'},capabilities:{}})).json();assert.equal(initialized.result.protocolVersion,'2025-03-26');
  const tools=(await (await rpc('tools/list',{})).json()).result.tools;assert.equal(tools.length,12);assert.ok(tools.every(t=>!('userId' in t.inputSchema.properties)));
  const rejected=await (await rpc('tools/call',{name:'flyask_evidence',arguments:{learning_code:'x'.repeat(32)}})).json();assert.equal(rejected.result.isError,true);
  const learning_code=await f.authorize();const result=await (await rpc('tools/call',{name:'flyask_evidence',arguments:{learning_code}})).json();assert.equal(result.result.isError,false);
  assert.equal(JSON.stringify(result).includes('student_A'),false);
  const bad=await rpc('tools/call',{name:'get_any_user',arguments:{userId:2}});assert.equal((await bad.json()).error.code,-32602);
});
test('revoke and usage exhaustion invalidate grants and no remote token-forwarding can be configured',async t=>{
  const f=await setup(t),learning_code=await f.authorize();await f.post('/plugins/coze-learning/revoke',{learning_code});
  assert.equal((await f.post('/plugins/coze-learning/evidence',{learning_code})).status,401);
  const next=await f.authorize();for(let i=0;i<40;i++)assert.equal((await f.post('/plugins/coze-learning/evidence',{learning_code:next})).status,200);
  assert.equal((await f.post('/plugins/coze-learning/evidence',{learning_code:next})).status,401);
  for(const upstream of ['https://evil.invalid','http://localhost:8080','http://127.0.0.1:8080/other','http://u:p@127.0.0.1:8080'])assert.throws(()=>createServer({upstream}));
  const doc=openApi();assert.equal(doc.openapi,'3.0.3');assert.equal(Object.keys(doc.paths).length,12);assert.equal(doc.servers[0].url,'https://flyaskagent.cn/plugins/nuwa-learning');assert.equal(JSON.stringify(doc).includes('user_id'),false);
});

test('personal MCP negotiates the same three HTTP revisions without bypassing authorization',async t=>{
  const f=await setup(t);
  for(const version of ['2025-03-26','2025-06-18','2025-11-25']){
    const headers={Accept:'application/json, text/event-stream','MCP-Protocol-Version':version};
    const init=await f.post('/coze-learning/mcp',{jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:version,clientInfo:{name:'coze-compatible-isolated',version:'1'},capabilities:{}}},headers);
    assert.equal(init.status,200);assert.equal((await init.json()).result.protocolVersion,version);
    const listed=await f.post('/coze-learning/mcp',{jsonrpc:'2.0',id:2,method:'tools/list'},headers);assert.equal(listed.status,200);assert.equal((await listed.json()).result.tools.length,12);
    const result=await f.post('/coze-learning/mcp',{jsonrpc:'2.0',id:3,method:'tools/call',params:{name:'flyask_evidence',arguments:{learning_code:'x'.repeat(32)}}},headers);assert.equal((await result.json()).result.isError,true);
  }
});
