const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks');
const {setTimeout:sleep}=require('node:timers/promises');
const {startIsolatedChat}=require('./helpers/isolated-chat.cjs');
// Frozen before measurements: loopback traffic, scripted provider, no paid calls.
const gate=require('./helpers/performance-gate.cjs');
assert.equal(process.env.CZ005_PERFORMANCE,'isolated','Explicit isolated load opt-in required');
let h,totalSent=0,stopReason=null;
before(async()=>{
 h=await startIsolatedChat(null,{modelReply:async(body)=>{
  const value=JSON.parse(body.messages.at(-1).content);
  return {content:JSON.stringify({answer:value.question+'：升力方向垂直于相对气流。',citations:[{source_id:'isolated-source',quote:'升力方向垂直于相对气流。'}]})};
 }});
 assert.equal(new URL(h.url).hostname,'127.0.0.1');
});
after(async()=>{if(h)await h.close();});
const quantile=(values,p)=>values.length?[...values].sort((a,b)=>a-b)[Math.ceil(values.length*p)-1]:null;
async function request(caseId,index,{mixed=true,remainingMs=gate.request_timeout_ms}={}){
 if(totalSent>=gate.max_requests||h.state.modelRequests>=gate.max_model_calls){stopReason='request_or_model_budget';return null;}totalSent++;
 const marker=`LOAD_${caseId}_${String(index).padStart(4,'0')}`,user=1000+totalSent;
 const profile=mixed?index%gate.profiles.length:0;
 const started=performance.now();
 try{
  const response=await h.post({thread_id:marker,message:gate.profiles[profile]+' '+marker},{user,signal:AbortSignal.timeout(Math.max(1,Math.ceil(Math.min(remainingMs,gate.request_timeout_ms))))});
  const done=response.events.find(e=>e.type==='done');
  const valid=response.status===200&&done&&!response.events.some(e=>e.type==='error');
  if(valid){const markers=done.full_content.match(/LOAD_[A-Z0-9_]+/g)||[];if(!markers.length||!markers.every(x=>x===marker)){stopReason='identity_or_thread_violation';return {case_id:caseId,index,user,thread:marker,profile,status:'failure',failure_reason:stopReason,elapsed_ms:performance.now()-started};}}
  const own=h.state.saved.filter(v=>v.userId===user);
  if(own.length>2||new Set(own.map(v=>v.role)).size!==own.length)stopReason='duplicate_history_write';
  return {case_id:caseId,index,user,thread:marker,profile,status:valid&&!stopReason?'success':'failure',http_status:response.status,synthetic_reported_tokens:response.events.find(e=>e.type==='usage')?.tokens??null,elapsed_ms:performance.now()-started};
 }catch(error){return {case_id:caseId,index,user,thread:marker,profile,status:error.name==='AbortError'||error.name==='TimeoutError'?'cancelled':'failure',failure_reason:'transport_or_deadline',elapsed_ms:performance.now()-started};}
}
function summary(records,elapsed){
 const completed=records.filter(r=>r.status!=='cancelled'),success=records.filter(r=>r.status==='success');
 return {sent_requests:records.length,completed_requests:completed.length,successful_requests:success.length,
  failed_requests:records.filter(r=>r.status==='failure').length,cancelled_requests:records.filter(r=>r.status==='cancelled').length,
  elapsed_ms:elapsed,successful_p50_ms:quantile(success.map(r=>r.elapsed_ms),.5),successful_p95_ms:quantile(success.map(r=>r.elapsed_ms),.95),
  all_completed_p50_ms:quantile(completed.map(r=>r.elapsed_ms),.5),all_completed_p95_ms:quantile(completed.map(r=>r.elapsed_ms),.95),
  throughput_rps:elapsed>0?completed.length/(elapsed/1000):null,error_rate:records.length?records.filter(r=>r.status!=='success').length/records.length:null,records};
}
function checkState(records,saveOffset){
 assert.ok(records.every(r=>r.status==='success'));
 const saved=h.state.saved.slice(saveOffset);assert.equal(saved.length,records.length*2);
 for(const r of records){const own=saved.filter(v=>v.userId===r.user);assert.equal(own.length,2);assert.equal(new Set(own.map(v=>v.role)).size,2);assert.ok(own.every(v=>v.sessionKey.includes(r.thread)));}
 assert.equal(h.state.active,0);assert.equal(h.state.acquisitions.length,h.state.releases);
 assert.ok(h.state.modelRequests<=gate.max_model_calls);
}
async function batch(caseId,count,concurrency,budget=count,{mixed=true}={}){
 const records=[],offset=h.state.saved.length,started=performance.now();let next=0,peak=0,active=0;
 await Promise.all(Array.from({length:concurrency},async()=>{
  while(!stopReason&&next<count&&next<budget){const index=next++;active++;peak=Math.max(peak,active);try{const row=await request(caseId,index,{mixed});if(row)records.push(row);}finally{active--;}}
 }));
 let validation='pass';try{checkState(records,offset);}catch{validation='fail';stopReason=stopReason||'state_validation_failed';}
 return {...summary(records,performance.now()-started),planned_requests:count,not_sent_requests:count-records.length,
  concurrency,peak_client_inflight:peak,unique_users:new Set(records.map(r=>r.user)).size,unique_threads:new Set(records.map(r=>r.thread)).size,state_validation:validation,active_leases:h.state.active,model_requests:h.state.modelRequests,stop_reason:stopReason};
}
const {evaluateSlo}=require('./helpers/performance-slo.cjs');
function diagnostic(t,caseId,data){
 // Verdict is emitted next to the raw records so the independent verifier can
 // recompute it from those records and compare, instead of trusting this line.
 const slo_evaluation=evaluateSlo(caseId,data,gate.product_slo);
 t.diagnostic('CZ005_MEASUREMENT '+JSON.stringify({case_id:caseId,measurement_status:gate.product_slo?'measured_against_frozen_product_slo':'measured_no_product_slo',slo_evaluation,gate,
 runtime_scope:'real_loopback_HTTP_controller_graph_scripted_provider_inmemory_history',client_and_server_same_process:true,
 actual_provider_usage:null,provider_cost:null,usage_note:'scripted provider reports synthetic tokens; not billing evidence',...data}));}
test('[CZ005:P001] separate first request warmup and thirty hot requests',async t=>{
 const cold=await batch('P001C',1,1,1,{mixed:false}),warmup=await batch('P001W',3,1,3,{mixed:false}),measured=await batch('P001H',30,1,30,{mixed:false});
 diagnostic(t,'P001',{cold_kind:'first_request_after_fixture_start_not_process_boot',cold,warmup,measured,quantile_method:'nearest_rank'});
 assert.equal(cold.sent_requests,1);assert.equal(warmup.sent_requests,3);assert.equal(measured.sent_requests,30);for(const b of [cold,warmup,measured])assert.equal(b.state_validation,'pass');
});
for(const [id,concurrency,name] of [['P002',2,'[CZ005:P002] concurrency two retains identity and state'],['P003',5,'[CZ005:P003] concurrency five retains identity and state']])test(name,async t=>{
 const measured=await batch(id,50,concurrency);
 diagnostic(t,id,{measured,quantile_method:'nearest_rank'});
 assert.equal(measured.sent_requests,50);assert.equal(measured.peak_client_inflight,concurrency);assert.equal(measured.state_validation,'pass');
});
test('[CZ005:P004] concurrency ten stops before admitting requests past budget',async t=>{
 const measured=await batch('P004',50,10,20);
 diagnostic(t,'P004',{per_run_request_budget:20,stop_reason:stopReason||'predeclared_fixture_request_budget',measured,quantile_method:'nearest_rank'});
 assert.equal(measured.sent_requests,20);assert.equal(measured.not_sent_requests,30);assert.equal(measured.peak_client_inflight,10);assert.equal(measured.state_validation,'pass');
});
test('[CZ005:P005] five-minute closed-loop soak records actual rate and resources',{timeout:330000},async t=>{
 const records=[],resources=[],offset=h.state.saved.length,started=performance.now(),cpu=process.cpuUsage();let nextWindow=0;
 while(!stopReason&&performance.now()-started<gate.soak_ms&&records.length<gate.soak_max_requests){
  const observed=await request('P005',records.length,{remainingMs:gate.soak_ms-(performance.now()-started)});if(!observed)break;observed.elapsed_from_start_ms=performance.now()-started;records.push(observed);
  const elapsed=performance.now()-started;
  if(elapsed>=nextWindow){resources.push({elapsed_ms:elapsed,rss_bytes:process.memoryUsage().rss,heap_used_bytes:process.memoryUsage().heapUsed,cpu_microseconds:process.cpuUsage(cpu)});nextWindow+=60000;}
  const wakeAfter=observed.elapsed_from_start_ms+1000;
  // Timers may wake slightly early. Recheck the monotonic clock before the
  // next admission rather than treating a requested 1000 ms delay as evidence.
  while(performance.now()-started<wakeAfter&&performance.now()-started<gate.soak_ms){
   await sleep(Math.max(1,Math.ceil(Math.min(wakeAfter,gate.soak_ms)-(performance.now()-started))));
  }
 }
 let validation='pass';try{checkState(records,offset);}catch{validation='fail';stopReason=stopReason||'state_validation_failed';}const elapsed=performance.now()-started;
 const windows=Array.from({length:5},(_,i)=>({minute:i+1,...summary(records.filter(r=>Math.min(4,Math.floor(r.elapsed_from_start_ms/60000))===i),i===4?elapsed-240000:60000)}));
 diagnostic(t,'P005',{measured:{...summary(records,elapsed),state_validation:validation,active_leases:h.state.active,model_requests:h.state.modelRequests},resource_samples:resources,observability_gaps:['no_real_provider_or_database_metrics','client_and_server_share_process'],quantile_method:'nearest_rank',windows,stop_reason:stopReason||'duration_or_request_ceiling',
  cadence:'single inflight; at least 1 second after previous completion except final stop deadline'});
 assert.ok(elapsed>=gate.soak_ms-20);assert.ok(records.length<=300);assert.ok(resources.length>=5);assert.equal(windows.reduce((n,w)=>n+w.sent_requests,0),records.length);assert.equal(validation,'pass');
 const gaps=records.slice(1).map((r,i)=>r.elapsed_from_start_ms-r.elapsed_ms-records[i].elapsed_from_start_ms);assert.ok(gaps.every(gap=>gap>=1000),'actual idle interval must be at least one second');
});
