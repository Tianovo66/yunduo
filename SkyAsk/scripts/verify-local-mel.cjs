// Real website/API regression; only the newly registered isolated account is used.
const fs=require('node:fs');
const crypto=require('node:crypto');
const path=require('node:path');
const assert=require('node:assert/strict');
const output=path.resolve(__dirname,'../output/live-native-audit/mel-website-verification.json');
(async()=>{
 const base='http://127.0.0.1:5173/api/v1',password=crypto.randomBytes(24).toString('hex');
 const username='mel_live_'+Date.now(),report={started_at:new Date().toISOString(),cases:[]};let token;
 async function request(route,method='GET',body){return fetch(base+route,{method,headers:{Origin:'http://127.0.0.1:5173',...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(240000)});}
 try{
  const registered=await request('/auth/register','POST',{username,password});assert.equal(registered.status,201);
  const login=await request('/auth/login','POST',{username,password});token=(await login.json()).data?.token;assert.ok(token);
  for(const mode of ['guide','speed']){
   const r=await request('/ai/chat','POST',{message:'帮我讲讲 MEL 原则',mode,thread_id:'mel_'+mode,learning_consent:false});
   const events=(await r.text()).split('\n').filter(x=>x.startsWith('data:')).map(x=>JSON.parse(x.slice(5)));
   const item={mode,http:r.status,answer:events.filter(x=>x.type==='chunk').map(x=>x.content).join(''),errors:events.filter(x=>x.type==='error').map(x=>x.message),tools:events.filter(x=>x.type==='tool_result').map(x=>x.tool),done:events.some(x=>x.type==='done')};
   report.cases.push(item);fs.writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify(item));
   assert.equal(item.http,200);assert.deepEqual(item.errors,[]);assert.equal(item.done,true);assert.match(item.answer,/资料：/);assert.match(item.answer,/MEL|最低设备清单/);
   assert.doesNotMatch(item.answer,/短解释[：:]|一次一个必要提示|\.md\b|第\d+行起|民航法规\//);
  }
  report.ok=true;
 }catch(e){report.ok=false;report.error=e.message;process.exitCode=1;}
 finally{
  if(token){try{report.cleanup=(await request('/auth/account','DELETE',{password})).status;}catch{report.cleanup='failed';}}
  report.finished_at=new Date().toISOString();fs.writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify({ok:report.ok,cleanup:report.cleanup,output}));
 }
})();
