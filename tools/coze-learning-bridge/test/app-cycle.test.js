// Real learning-coach service behind the bridge; only storage/auth are isolated fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {createServer} from '../src/server.js';
const require=createRequire(import.meta.url);
const {fixture}=require('../../../SkyAsk/server/tests/helpers/learning-coach-fixture');
test('bridge completes real plan/task/hint/answer cycle, writes once and blocks another account',async t=>{
  const f=fixture(),server=createServer({fetchImpl:async(url,options)=>{
    const user=options.headers.Authorization==='Bearer student_A'?1:2,p=new URL(url).pathname,input=options.body?JSON.parse(options.body):{};
    try{let data;const parts=p.split('/');
      if(p.endsWith('/stats/mine'))data={today:0};
      else if(p.endsWith('/learning/coach'))data=await f.service.overview(user);
      else if(p.endsWith('/learning/evidence'))data=await f.service.evidence(user);
      else if(p.endsWith('/plans/preview'))data=await f.service.preview(user,input);
      else if(p.endsWith('/confirm'))data=await f.service.confirm(user,parts[5]);
      else if(p.endsWith('/start'))data=await f.service.start(user,parts[5],parts[7]);
      else if(p.endsWith('/respond'))data=await f.service.respond(user,parts[5],input);
      else if(p.includes('/exercises/'))data=await f.service.session(user,parts[5]);
      else if(p.includes('/plans/'))data=await f.service.get(user,parts[5]);
      else throw Object.assign(Error('unknown test route'),{statusCode:404});
      return Response.json({code:0,data});
    }catch(e){return Response.json({code:e.statusCode || 500,message:e.message},{status:e.statusCode || 500});}
  }});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
  const base=`http://127.0.0.1:${server.address().port}/plugins/coze-learning`;
  const post=(route,input,token)=>fetch(base+'/'+route,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:token}:{})},body:JSON.stringify(input)});
  const grant=async user=>(await (await post('authorize',{consent:true,scopes:['learning:read','learning:plan','learning:practice']},'Bearer student_'+user)).json()).data.learning_code;
  const learning_code=await grant('A'),other=await grant('B');
  const p=(await (await post('preview',{learning_code,subject_id:1,days:2,minutes_per_day:10,goal:'法规与课程学习',source:'bank',question_types:['single'],request_key:randomUUID()})).json()).data;
  assert.equal(p.status,'draft');
  assert.equal((await post('plan',{learning_code:other,plan_id:p.id})).status,404);
  assert.equal((await post('confirm',{learning_code,plan_id:p.id})).status,200);
  const s=(await (await post('start',{learning_code,plan_id:p.id,task_id:p.tasks[0].id})).json()).data;assert.equal(s.reference_answer,'');
  assert.equal((await post('respond',{learning_code,exercise_id:s.id,action:'hint'})).status,200);
  const input={learning_code,exercise_id:s.id,action:'answer',answer_raw:' A ',reason_raw:'保留原文依据'};
  const saved=(await (await post('respond',input)).json()).data;assert.equal(saved.result.correct,true);assert.equal(saved.answer_raw,' A ');assert.equal(saved.personal_record_saved,true);
  await post('respond',input);assert.equal(f.writes(),1);
  const ev=(await (await post('evidence',{learning_code})).json()).data;assert.equal(ev.topics[0].assisted_attempts,1);assert.equal(ev.topics[0].independent_attempts,0);
});

test('Nuwa alias syncs only a signed completed exercise into the authorized learner',async t=>{
  let seen;const server=createServer({fetchImpl:async(url,options)=>{seen={url,options};
    if(url.endsWith('/stats/mine'))return Response.json({code:0,data:{today:0}});
    if(url.endsWith('/external-practice/sync'))return Response.json({code:0,data:{id:randomUUID(),topic_id:10,personal_record_saved:true,result:{status:'graded',correct:true}}});
    return Response.json({code:404},{status:404});
  }});server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>{server.closeAllConnections();server.close();});
  const base=`http://127.0.0.1:${server.address().port}/plugins/nuwa-learning`;
  const post=(route,input,token)=>fetch(base+'/'+route,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:token}:{})},body:JSON.stringify(input)});
  const grant=(await (await post('authorize',{consent:true,scopes:['learning:read','learning:practice']},'Bearer student_A')).json()).data;
  const exercise_token='a'.repeat(48)+'.'+'b'.repeat(43);
  const synced=await post('sync',{learning_code:grant.learning_code,topic_id:10,exercise_token});assert.equal(synced.status,200);assert.equal((await synced.json()).personal_record_saved,true);
  assert.ok(seen.url.endsWith('/api/v1/learning/external-practice/sync'));assert.deepEqual(JSON.parse(seen.options.body),{topic_id:10,exercise_token});
});
