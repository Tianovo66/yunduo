// Independent reconciliation against raw reports and the authoritative definitions.
// Does not call the aggregator's compose() or trust its pass counts.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),target=process.argv[2];assert.ok(target,'Provide unified final JSON');
const read=p=>fs.readFileSync(path.join(root,p));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const json=p=>JSON.parse(read(p));
const report=json(target),suite=json('比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json');
assert.equal(report.record_type,'unified_hundred_case_execution');assert.equal(report.execution_complete,true);
assert.equal(suite.cases.length,100);assert.equal(new Set(suite.cases.map(c=>c.case_id)).size,100);
const manifest=json(report.manifest.path);assert.deepEqual(report.source_sha256,manifest.source_sha256);
for(const [p,h] of Object.entries(manifest.source_sha256))assert.equal(digest(read(p).toString('utf8').replace(/\r\n/g,'\n')),h,'Current source changed '+p);
assert.deepEqual(report.infrastructure_errors,[]);
const liveIds=[...read('tools/cz005-tests/live-semantics.test.cjs').toString('utf8').matchAll(/\blive\('\[CZ005:([A-Z]\d{3})\]/g)].map(m=>m[1]);
const performanceIds=suite.cases.filter(c=>c.judgement==='performance').map(c=>c.case_id);
const isolatedIds=suite.cases.filter(c=>!liveIds.includes(c.case_id)&&!performanceIds.includes(c.case_id)).map(c=>c.case_id);
assert.equal(liveIds.length,23);assert.equal(performanceIds.length,5);assert.equal(isolatedIds.length,72);
for(const [phase,ids] of Object.entries({isolated:isolatedIds,live:liveIds,performance:performanceIds}))assert.deepEqual([...manifest.phases[phase]].sort(),[...ids].sort());
const raw=new Map(),rawRows=[];let calls=[];const models=new Set(),zeroCallFailures=[];
for(const ref of report.reports){
 assert.ok(!raw.has(ref.phase));assert.equal(ref.sha256,digest(read(ref.path)));
 const r=json(ref.path);raw.set(ref.phase,{r,ref});
 assert.equal(r.record_type,{isolated:'isolated_case_execution',live:'configured_model_case_execution',performance:'controlled_performance_case_execution'}[ref.phase]);
 assert.deepEqual(r.infrastructure_errors,[]);assert.deepEqual(r.source_files_changed_during_run,[]);
 for(const [p,h] of Object.entries(r.source_sha256||r.execution_source_sha256))assert.equal(h,manifest.source_sha256[p]);
 const wanted=manifest.phases[ref.phase];assert.deepEqual([...new Set(r.attempts.map(a=>a.case_id))].sort(),[...wanted].sort());
 for(const a of r.attempts){
  assert.ok(['pass','fail','measured'].includes(a.status));rawRows.push({phase:ref.phase,...a});
  if(ref.phase==='live'){
   assert.ok(a.model_audits.length);let n=0;
   for(const m of a.model_audits){
    assert.equal(m.provider,'configured_cloud_agent_direct_model');assert.equal(m.production_data_used,false);assert.match(m.endpoint_sha256,/^[a-f0-9]{64}$/);
    assert.match(m.source_corpus_sha256,/^[a-f0-9]{64}$/);
    models.add(JSON.stringify({provider:m.provider,model:m.model,answer_model:m.answer_model,review_model:m.review_model,endpoint_sha256:m.endpoint_sha256}));
    for(const c of m.calls){assert.ok(['completed','cancelled','provider_error','connection_error'].includes(c.status));assert.match(c.request_sha256,/^[a-f0-9]{64}$/);n++;}
    calls.push(...m.calls);
   }
   if(a.status==='pass')assert.ok(n>0,'Passed semantic case must call the configured model');
   else if(n===0)zeroCallFailures.push({case_id:a.case_id,repetition:a.repetition,reason:'failed_before_model_call'});
  }
 }
}
assert.deepEqual([...raw.keys()].sort(),['isolated','live','performance']);assert.equal(models.size,1);
assert.deepEqual(report.model_configurations,[JSON.parse([...models][0])]);
assert.equal(rawRows.length,214);assert.equal(report.attempts.length,214);
const rawKeys=rawRows.map(a=>a.case_id+':'+a.repetition);assert.equal(new Set(rawKeys).size,214);
const calculatedCases=[];
for(const c of suite.cases){
 const rows=rawRows.filter(a=>a.case_id===c.case_id).sort((a,b)=>a.repetition-b.repetition);
 assert.deepEqual(rows.map(a=>a.repetition),Array.from({length:c.repetitions},(_,i)=>i+1));
 const status=rows.some(a=>a.status==='fail')?'fail':rows.some(a=>a.status==='measured')?'blocked':'pass';
 const written=report.cases.find(a=>a.case_id===c.case_id);assert.ok(written);
 assert.equal(written.status,status);assert.equal(written.required_repetitions,c.repetitions);assert.equal(written.recorded_repetitions,rows.length);assert.equal(written.execution_complete,true);
 assert.equal(written.evidence.length,rows.length);assert.ok(written.reproduce.argv.length>=2);
 calculatedCases.push({case_id:c.case_id,status});
}
assert.equal(report.cases.length,100);assert.equal(new Set(report.cases.map(c=>c.case_id)).size,100);
for(const a of report.attempts){
 const ref=report.reports.find(r=>r.path===a.evidence.path);assert.ok(ref);assert.equal(ref.sha256,a.evidence.sha256);
 const match=/^\/attempts\/(\d+)$/.exec(a.evidence.json_pointer);assert.ok(match);
 const original=raw.get(ref.phase).r.attempts[Number(match[1])];assert.ok(original);
 assert.equal(a.case_id,original.case_id);assert.equal(a.repetition,original.repetition);assert.equal(a.execution_status,original.status);
 const perfSlo=raw.get('performance').r.product_slo||null;
 const verdict=(original.measurement&&original.measurement.slo_evaluation&&original.measurement.slo_evaluation.verdict)||null;
 assert.equal(a.status,original.status!=='measured'?original.status
  :!perfSlo?'blocked':verdict==='pass'?'pass':verdict==='fail'?'fail':'blocked');
 if(a.status==='blocked'&&original.status==='measured')assert.equal(a.block_reason,'product_slo_not_frozen');
}
for(const status of ['pass','fail','blocked'])assert.equal(report.summary[{pass:'passed_cases',fail:'failed_cases',blocked:'blocked_cases'}[status]],calculatedCases.filter(c=>c.status===status).length);
for(const status of ['pass','fail','blocked'])assert.equal(report.summary[{pass:'passed_attempts',fail:'failed_attempts',blocked:'blocked_attempts'}[status]],report.attempts.filter(a=>a.status===status).length);
assert.equal(report.summary.recorded_attempts,214);assert.equal(report.summary.required_repetitions,214);
assert.equal(report.summary.real_model_calls,calls.length);
assert.equal(report.summary.reported_total_tokens,calls.reduce((n,c)=>n+(Number.isFinite(c.usage?.total_tokens)?c.usage.total_tokens:0),0));
assert.equal(report.summary.calls_without_total_token_usage,calls.filter(c=>!Number.isFinite(c.usage?.total_tokens)).length);
assert.equal(report.summary.seed_cases,15);assert.equal(report.summary.seed_cases_executed,15);
const perf=raw.get('performance').r;assert.equal(perf.external_model_requests,0);
assert.deepEqual(perf.product_slo,perf.gate.product_slo||null,'Performance report SLO must equal its frozen gate SLO');
assert.equal(perf.summary.product_performance_passed,perf.cases.filter(c=>c.product_acceptance==='pass').length);
assert.deepEqual(report.performance_slo??null,perf.product_slo||null,'Unified report must carry the same frozen SLO');
for(const a of perf.attempts){
 const m=a.measurement;assert.ok(m);assert.deepEqual(m.gate,perf.gate);
 const groups=a.case_id==='P001'?[m.cold,m.warmup,m.measured]:[m.measured];
 for(const g of groups){
  assert.equal(g.records.length,g.sent_requests);assert.equal(g.successful_requests+g.failed_requests+g.cancelled_requests,g.sent_requests);
  if(g.planned_requests!==undefined)assert.equal(g.not_sent_requests,g.planned_requests-g.sent_requests);
 }
 if(a.case_id==='P005'&&a.status==='measured'){
  const rows=m.measured.records;assert.ok(rows.slice(1).every((r,i)=>r.elapsed_from_start_ms-r.elapsed_ms-rows[i].elapsed_from_start_ms>=1000));
  assert.equal(m.windows.reduce((n,w)=>n+w.sent_requests,0),rows.length);
 }
}
assert.equal(report.quality_all_passed,calculatedCases.every(c=>c.status==='pass'));
assert.ok(report.reference_gaps.length>=4);assert.ok(report.limitations.length>=4);
const text=read(report.markdown_report).toString('utf8');for(const c of suite.cases)assert.ok(text.includes('| '+c.case_id+' |'));
const result={record_type:'independent_unified_report_verification',verified_at:new Date().toISOString(),
 inputs:[target,report.manifest.path,report.markdown_report,...report.reports.map(r=>r.path)].map(p=>({path:p,sha256:digest(read(p))})),
 verifier_sha256:digest(fs.readFileSync(__filename)),checks:{unique_cases:100,required_repetitions:214,raw_recorded_repetitions:214,
  raw_report_hashes_and_attempt_pointers_match:true,counts_match_raw_results:true,configured_model_audits_checked:true,
  current_sources_match_frozen_manifest:true,all_15_seeds_executed:true,
  product_slo_version:(perf.product_slo&&perf.product_slo.version)||null,
  product_slo_gap_retained:!perf.product_slo,
  performance_cases_meeting_product_slo:perf.cases.filter(c=>c.product_acceptance==='pass').length},
 summary:report.summary,failed_cases:calculatedCases.filter(c=>c.status==='fail').map(c=>c.case_id),
 blocked_cases:calculatedCases.filter(c=>c.status==='blocked').map(c=>c.case_id),semantic_failures_before_model_call:zeroCallFailures,
 conclusion:'Execution evidence reconciled. Failed and blocked quality results remain; this is not production or expert acceptance.'};
const dest=target.replace('CZ005_all_','CZ005_all_verification_');assert.notEqual(dest,target);
fs.writeFileSync(path.join(root,dest),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({verification:dest,...result.checks,...result.summary}));
