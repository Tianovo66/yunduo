// Small, sequential live benchmark. Never uses an existing student's account.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
require('../server/node_modules/dotenv').config({path:path.resolve(__dirname,'../server/.env'),quiet:true});
const output=path.resolve(__dirname,'../output/live-native-audit/'+(process.argv.includes('--phase2')?'agent-performance-20261029-phase2.json':process.argv.includes('--optimized')?'agent-performance-20261029-optimized.json':'agent-performance-20261029.json'));
const base='http://127.0.0.1:5173/api/v1';
const report={started_at:new Date().toISOString(),scope:'local_sequential_real_model_isolated_accounts',cases:[],cleanup:[]};
const save=()=>fs.writeFileSync(output,JSON.stringify(report,null,2));
const round=n=>Math.round(n);
async function account(){
 const username='perf_'+Date.now()+'_'+crypto.randomBytes(3).toString('hex'),password=crypto.randomBytes(24).toString('hex');let token,user;
 const request=(route,method='GET',body)=>fetch(base+route,{method,headers:{Origin:'http://127.0.0.1:5173',...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(245000)});
 let r=await request('/auth/register','POST',{username,password});assert.equal(r.status,201,'isolated registration');
 r=await request('/auth/login','POST',{username,password});const login=await r.json();token=login.data?.token;user=login.data?.user?.id;assert.ok(token);
 return {request,user,async cleanup(){
  // Only files reached through this benchmark account may be removed.
  try{const db=require('../server/db/pool');const rows=await db.q('SELECT state_json FROM local_agent_threads WHERE user_id=?',[user]);const root=path.resolve(__dirname,'../server/.private-agent/practice');for(const row of rows){const state=typeof row.state_json==='string'?JSON.parse(row.state_json):row.state_json;const id=state?.exercise?.token?.split('.')[0];if(/^[a-f0-9]{48}$/.test(id||'')){const file=path.resolve(root,id+'.json');if(path.dirname(file)===root&&fs.existsSync(file))fs.unlinkSync(file);}}}catch(e){report.file_cleanup_error=e.message;}
  const deleted=await request('/auth/account','DELETE',{password});report.cleanup.push({http:deleted.status});save();
 }};
}
async function chat(client,label,message,mode,thread,consent=false){
 const at=performance.now(),events=[],stages=[],active=new Map();let firstContent=null,headersMs=null;
 const r=await client.request('/ai/chat','POST',{message,mode,thread_id:thread,learning_consent:consent});headersMs=round(performance.now()-at);
 const reader=r.body.getReader(),decoder=new TextDecoder();let buffer='';
 const frame=text=>{const d=text.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trim()).join('\n');if(!d)return;let e;try{e=JSON.parse(d);}catch{return;}const ms=round(performance.now()-at);events.push({...e,ms});if(e.type==='chunk'&&e.content&&firstContent===null)firstContent=ms;if(e.state==='running'&&e.stage&&!active.has(e.stage))active.set(e.stage,ms);if(e.state==='done'&&active.has(e.stage)){stages.push({stage:e.stage,ms:ms-active.get(e.stage)});active.delete(e.stage);}};
 try{while(true){const x=await reader.read();buffer+=decoder.decode(x.value||new Uint8Array(),{stream:!x.done});let i;while((i=buffer.indexOf('\n\n'))>=0){frame(buffer.slice(0,i));buffer=buffer.slice(i+2);}if(x.done){if(buffer.trim())frame(buffer);break;}}}finally{reader.releaseLock();}
 const result={label,mode,message,http:r.status,headers_ms:headersMs,first_status_ms:events.find(e=>e.type==='status')?.ms??null,first_content_ms:firstContent,total_ms:round(performance.now()-at),tokens:events.filter(e=>e.type==='usage').reduce((n,e)=>n+(e.tokens||0),0),chunks:events.filter(e=>e.type==='chunk').length,stages,tools:events.filter(e=>e.type==='tool_result').map(e=>e.tool),errors:events.filter(e=>e.type==='error').map(e=>e.message),done:events.some(e=>e.type==='done'),answer:events.filter(e=>e.type==='chunk').map(e=>e.content||'').join('')};
 report.cases.push(result);save();console.log(JSON.stringify({...result,answer:result.answer.slice(0,140)}));return result;
}
(async()=>{
 let one,two;
 try{
  one=await account();
  await chat(one,'概念解释·首轮','帮我讲讲 MEL 原则','guide','perf_guide');
  await chat(one,'概念解释·追问','那 MEL 和 MMEL 有什么区别？简短回答。','guide','perf_guide');
  await one.cleanup();one=null;
  two=await account();const r=await two.request('/learning/evidence');const ev=(await r.json()).data;
  const topic=ev?.topics?.find(t=>/升力产生原理/.test(t.topic_name)&&/飞行原理/.test(t.subject_name));
  const message=topic?`请用真实目录知识点topic_id=${topic.topic_id}，topic原文“${topic.topic_name}”，出一道基础单选题。`:'出一道关于升力产生原理的基础单选题。';
  const q=await chat(two,'基础单选·生成',message,'speed','perf_practice',!!topic);
  if(q.done&&q.tools.includes('start_practice'))await chat(two,'单选作答·判分与写回','A','speed','perf_practice',!!topic);
  await two.cleanup();two=null;
 }catch(e){report.failure=e.message;process.exitCode=1;}
 finally{
  for(const client of [one,two])if(client)try{await client.cleanup();}catch(e){report.cleanup.push({error:e.message});}
  try{await require('../server/db/pool').close();}catch{}
  report.finished_at=new Date().toISOString();save();console.log(JSON.stringify({output,cases:report.cases.length,failure:report.failure,cleanup:report.cleanup}));
 }
})();
