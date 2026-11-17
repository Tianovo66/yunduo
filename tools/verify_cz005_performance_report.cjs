const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {evaluateSlo}=require('./cz005-tests/helpers/performance-slo.cjs');
const root=path.resolve(__dirname,'..'),reportPath=process.argv[2];assert.ok(reportPath,'Provide the final performance report');
const read=p=>fs.readFileSync(path.join(root,p));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const report=JSON.parse(read(reportPath)),suite=JSON.parse(read('比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json'));
const expected=suite.cases.filter(c=>/^P00[1-5]$/.test(c.case_id));
assert.equal(report.record_type,'controlled_performance_case_execution');
assert.deepEqual(report.infrastructure_errors,[]);assert.deepEqual(report.source_files_changed_during_run,[]);
assert.deepEqual(report.product_slo,report.gate.product_slo||null,'Report SLO must equal the frozen gate SLO');
assert.equal(report.external_model_requests,0);assert.equal(report.database_connections,0);
const folder=path.posix.dirname(reportPath.replace(/\\/g,'/'));
const frozenPath=folder+'/'+report.gate_file,frozen=JSON.parse(read(frozenPath));
assert.equal(frozen.record_type,'frozen_load_gate');assert.equal(frozen.frozen_at,report.started_at);
assert.deepEqual(frozen.gate,report.gate);assert.deepEqual(frozen.source_sha256,report.source_sha256);
for(const [p,h] of Object.entries(report.source_sha256))assert.equal(digest(read(p).toString('utf8').replace(/\r\n/g,'\n')),h,'Changed source '+p);
const quantile=(rows,p)=>rows.length?[...rows].sort((a,b)=>a-b)[Math.ceil(rows.length*p)-1]:null;
const close=(actual,wanted)=>wanted===null?assert.equal(actual,null):assert.ok(Math.abs(actual-wanted)<1e-8);
function checkGroup(g){
 const rows=g.records;assert.equal(rows.length,g.sent_requests);
 assert.deepEqual([...rows.map(r=>r.index)].sort((a,b)=>a-b),Array.from({length:rows.length},(_,i)=>i));
 assert.equal(new Set(rows.map(r=>r.user)).size,rows.length);assert.equal(new Set(rows.map(r=>r.thread)).size,rows.length);
 assert.ok(rows.every(r=>['success','failure','cancelled'].includes(r.status)&&Number.isFinite(r.elapsed_ms)&&r.elapsed_ms>=0));
 const done=rows.filter(r=>r.status!=='cancelled'),success=rows.filter(r=>r.status==='success');
 assert.equal(g.completed_requests,done.length);assert.equal(g.successful_requests,success.length);
 assert.equal(g.failed_requests,rows.filter(r=>r.status==='failure').length);assert.equal(g.cancelled_requests,rows.filter(r=>r.status==='cancelled').length);
 assert.equal(g.successful_requests+g.failed_requests+g.cancelled_requests,rows.length);
 close(g.successful_p50_ms,quantile(success.map(r=>r.elapsed_ms),.5));close(g.successful_p95_ms,quantile(success.map(r=>r.elapsed_ms),.95));
 close(g.all_completed_p50_ms,quantile(done.map(r=>r.elapsed_ms),.5));close(g.all_completed_p95_ms,quantile(done.map(r=>r.elapsed_ms),.95));
 close(g.throughput_rps,g.elapsed_ms>0?done.length/(g.elapsed_ms/1000):null);
 close(g.error_rate,rows.length?(rows.length-success.length)/rows.length:null);
 if(g.planned_requests!==undefined)assert.equal(g.not_sent_requests,g.planned_requests-rows.length);
 assert.equal(g.state_validation,'pass');assert.equal(g.active_leases,0);
}
let requests=0,calls=0;const measurements=[];
for(const c of expected){
 const runs=report.attempts.filter(a=>a.case_id===c.case_id);
 assert.deepEqual(runs.map(a=>a.repetition),Array.from({length:c.repetitions},(_,i)=>i+1));
 for(const a of runs){
  assert.equal(a.status,'measured');assert.equal(a.correctness_status,'pass');
  const m=a.measurement;
  assert.equal(m.measurement_status,report.product_slo?'measured_against_frozen_product_slo':'measured_no_product_slo');
  assert.deepEqual(m.gate,report.gate);
  // Recompute the verdict here from the raw per-request records instead of
  // trusting the value the run emitted.
  assert.deepEqual(m.slo_evaluation??null,report.product_slo?evaluateSlo(c.case_id,m,report.product_slo):null,
   'Independently recomputed SLO verdict must match the recorded one for '+c.case_id);
  assert.equal(m.actual_provider_usage,null);assert.equal(m.provider_cost,null);
  const groups=c.case_id==='P001'?[m.cold,m.warmup,m.measured]:[m.measured];
  for(const g of groups){checkGroup(g);requests+=g.sent_requests;}
  calls+=groups.at(-1).model_requests;
  if(c.case_id==='P001')assert.deepEqual(groups.map(g=>g.sent_requests),[1,3,30]);
  if(['P002','P003'].includes(c.case_id))assert.equal(m.measured.sent_requests,50);
  if(c.case_id==='P004'){assert.equal(m.measured.planned_requests,50);assert.equal(m.measured.sent_requests,20);assert.equal(m.measured.not_sent_requests,30);assert.equal(m.stop_reason,'predeclared_fixture_request_budget');}
  if(['P002','P003','P004'].includes(c.case_id)){const concurrency={P002:2,P003:5,P004:10}[c.case_id];assert.equal(m.measured.concurrency,concurrency);assert.equal(m.measured.peak_client_inflight,concurrency);}
  if(c.case_id!=='P001')assert.ok(m.measured.records.every(r=>r.profile===r.index%report.gate.profiles.length));
  if(c.case_id==='P005'){
   assert.ok(m.measured.elapsed_ms>=report.gate.soak_ms-20);assert.ok(m.measured.sent_requests<=300);assert.equal(m.windows.length,5);assert.ok(m.resource_samples.length>=5);
   assert.equal(m.windows.reduce((n,w)=>n+w.sent_requests,0),m.measured.sent_requests);
   for(let i=0;i<5;i++){const ids=m.measured.records.filter(r=>Math.min(4,Math.floor(r.elapsed_from_start_ms/60000))===i).map(r=>r.index);assert.deepEqual(m.windows[i].records.map(r=>r.index),ids);}
   assert.ok(m.measured.records.slice(1).every((r,i)=>r.elapsed_from_start_ms-r.elapsed_ms-m.measured.records[i].elapsed_from_start_ms>=1000),'Measured idle cadence must satisfy the definition');
  }
  measurements.push({case_id:c.case_id,repetition:a.repetition,sent_requests:groups.reduce((n,g)=>n+g.sent_requests,0),
   successful_p50_ms:m.measured.successful_p50_ms,successful_p95_ms:m.measured.successful_p95_ms,error_rate:m.measured.error_rate,
   elapsed_ms:m.measured.elapsed_ms,
   product_acceptance:(report.cases.find(x=>x.case_id===c.case_id)||{}).product_acceptance??'blocked_no_frozen_product_slo',
   slo_verdict:(m.slo_evaluation&&m.slo_evaluation.verdict)??null,
   slo_failed_checks:m.slo_evaluation?m.slo_evaluation.checks.filter(x=>!x.pass).map(x=>x.name):[],
   ...(c.case_id==='P005'?{
    minimum_observed_idle_gap_ms:Math.min(...m.measured.records.slice(1).map((r,i)=>r.elapsed_from_start_ms-r.elapsed_ms-m.measured.records[i].elapsed_from_start_ms)),
    actual_arrival_rate_rps:m.measured.sent_requests/(m.measured.elapsed_ms/1000),
    arrival_window_basis:'request start derived from completion timestamp minus recorded request duration',
    arrival_windows:Array.from({length:5},(_,i)=>{const duration=i===4?m.measured.elapsed_ms-240000:60000;
     const count=m.measured.records.filter(r=>Math.min(4,Math.floor((r.elapsed_from_start_ms-r.elapsed_ms)/60000))===i).length;
     return {minute:i+1,arrived_requests:count,duration_ms:duration,actual_arrival_rate_rps:count/(duration/1000)};})
   }: {})});
 }
}
assert.equal(report.attempts.length,expected.reduce((n,c)=>n+c.repetitions,0));assert.equal(report.summary.attempts,9);
assert.equal(report.summary.measured_attempts,9);assert.equal(report.summary.failed_attempts,0);
assert.equal(report.summary.product_performance_passed,report.cases.filter(c=>c.product_acceptance==='pass').length);
for(const c of report.cases){
 const runs=report.attempts.filter(a=>a.case_id===c.case_id);
 const verdicts=runs.map(a=>(a.measurement&&a.measurement.slo_evaluation&&a.measurement.slo_evaluation.verdict)||null);
 assert.deepEqual(c.product_slo_verdicts??verdicts,verdicts,'Recorded verdict list must match the attempts for '+c.case_id);
 const expectedAcceptance=!report.product_slo?'blocked_no_frozen_product_slo'
  :c.execution_status!=='measured'?'blocked_incomplete_measurement'
  :verdicts.every(v=>v==='pass')?'pass':'fail';
 assert.equal(c.product_acceptance,expectedAcceptance,'Product acceptance must follow the frozen SLO for '+c.case_id);
}
assert.equal(requests,report.summary.sent_requests);assert.equal(calls,report.summary.scripted_model_calls);assert.ok(requests<=report.gate.max_requests&&calls<=report.gate.max_model_calls);
const result={record_type:'performance_report_verification',verified_at:new Date().toISOString(),inputs:[reportPath,frozenPath].map(p=>({path:p,sha256:digest(read(p))})),
 checks:{cases:5,required_attempts:9,recorded_attempts:9,measured_attempts:9,raw_requests_reconciled:requests,scripted_model_calls:calls,summary_quantiles_and_windows_match:true,
  frozen_gate_and_current_sources_match:true,recorded_infrastructure_errors:0,
  product_slo_version:(report.product_slo&&report.product_slo.version)||null,
  slo_verdicts_independently_recomputed:true,
  product_performance_passed:report.cases.filter(c=>c.product_acceptance==='pass').length,
  product_performance_failed:report.cases.filter(c=>c.product_acceptance==='fail').length},measurements,
 limitations:report.limitations};
const target=folder+'/CZ010_性能报告核验_'+path.basename(reportPath).replace('CZ005_performance_','');
fs.writeFileSync(path.join(root,target),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({verification:target,...result.checks}));
