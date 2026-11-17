// Real model, real local HTTP, isolated registered account. No fake successes.
const fs=require('node:fs');
const crypto=require('node:crypto');
const path=require('node:path');
require('../server/node_modules/dotenv').config({path:path.resolve(__dirname,'../server/.env'),quiet:true});
const output=path.resolve(__dirname,'../output/live-native-audit/selfhost-real-chain.json');
(async()=>{
 const base='http://127.0.0.1:5173/api/v1';const username='agent_live_'+Date.now(),password=crypto.randomBytes(24).toString('hex');
 let token,userId;const report={mode:'isolated_account_real_model',steps:[],started_at:new Date().toISOString()};
 async function request(route,method='GET',body){return fetch(base+route,{method,headers:{Origin:'http://127.0.0.1:5173',...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(250000)});}
 async function chat(message,thread,consent=false){
  const res=await request('/ai/chat','POST',{message,mode:'speed',thread_id:thread,learning_consent:consent});
  const text=await res.text();const events=text.split('\n').filter(x=>x.startsWith('data:')).map(x=>{try{return JSON.parse(x.slice(5));}catch{return {};}});
  const result={message,http:res.status,tools:events.filter(x=>x.type==='tool_result').map(x=>x.tool),answer:events.filter(x=>x.type==='chunk').map(x=>x.content).join(''),errors:events.filter(x=>x.type==='error').map(x=>x.message),done:events.some(x=>x.type==='done')};
  report.steps.push(result);fs.writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify(result));return result;
 }
 try{
  let r=await request('/auth/register','POST',{username,password});if(r.status!==201)throw Error('隔离账号注册失败（HTTP '+r.status+'）');
  r=await request('/auth/login','POST',{username,password});const login=await r.json();token=login.data?.token;userId=login.data?.user?.id;if(!token)throw Error('隔离账号登录失败');
  r=await request('/ai/runtime');report.runtime=await r.json();
  await chat('升力的方向与相对气流是什么关系？请依据知识库简短解释。','concept');
  r=await request('/learning/evidence');const ev=(await r.json()).data;
  const candidates=(ev?.topics||[]).filter(t=>/升力|相对气流|迎角/.test(t.topic_name)&&/飞行原理/.test(t.subject_name));
  report.matching_catalog=candidates.map(t=>({topic_id:t.topic_id,topic_name:t.topic_name,subject_name:t.subject_name}));
  if(candidates[0]){
   const t=candidates[0];const p=await chat(`我已勾选本轮授权。请使用真实知识点目录里的topic_id=${t.topic_id}，topic原文为“${t.topic_name}”，出一道基础单选题，并在提交后写回飞问个人学习证据。`,'personal',true);
   if(p.done&&p.tools.includes('start_practice')){
    await chat('A','personal',true);r=await request('/learning/evidence');const updated=(await r.json()).data;
    report.new_evidence=updated?.topics?.find(x=>x.topic_id===t.topic_id);
   }
  }else report.personal_chain='缺少对应真实知识点映射，未伪造ID，待补齐映射后验证。';
 }catch(e){report.failure=e.message;console.log(JSON.stringify({failure:e.message}));}
 finally{
  if(token){
   // Remove only practice files reached through this newly-created test user.
   try{const db=require('../server/db/pool');const rows=await db.q('SELECT state_json FROM local_agent_threads WHERE user_id=?',[userId]);const root=path.resolve(__dirname,'../server/.private-agent/practice');
    for(const row of rows){const state=typeof row.state_json==='string'?JSON.parse(row.state_json):row.state_json;const id=state?.exercise?.token?.split('.')[0];if(/^[a-f0-9]{48}$/.test(id||'')){const file=path.resolve(root,id+'.json');if(path.dirname(file)===root&&fs.existsSync(file))fs.unlinkSync(file);}}
    await db.close();
   }catch{report.file_cleanup='未完成；匿名练习文件按七天保留策略清理。';}
   const r=await request('/auth/account','DELETE',{password});report.cleanup=r.status;
  }
  report.finished_at=new Date().toISOString();fs.writeFileSync(output,JSON.stringify(report,null,2));console.log(JSON.stringify({audit:output,cleanup:report.cleanup}));
 }
})().catch(()=>{console.error('真实闭环检查未完成');process.exitCode=1;});
