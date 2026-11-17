// Verify completeness and arithmetic of the remaining 22-case live execution report.
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const input=process.argv[2];
assert.ok(input,'Pass a final CZ005_configured report path');
const file=path.resolve(root,input);
assert.ok(file.startsWith(root+path.sep));
const raw=fs.readFileSync(file),report=JSON.parse(raw);
assert.equal(report.record_type,'configured_model_case_execution','Checkpoint is not a final report');
const suite=JSON.parse(fs.readFileSync(path.join(root,'比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json'),'utf8'));
const definitions=new Map(suite.cases.map(c=>[c.case_id,c]));
const expected=[...fs.readFileSync(path.join(root,'tools/cz005-tests/live-semantics.test.cjs'),'utf8').matchAll(/live\('\[CZ005:([A-Z]\d{3})\]/g)].map(m=>m[1]).filter(id=>id!=='F006');
assert.equal(expected.length,22);assert.equal(new Set(expected).size,22);
const required=expected.reduce((n,id)=>n+definitions.get(id).repetitions,0);
assert.equal(report.attempts.length,required);
const outcomes=expected.map(id=>{
 const runs=report.attempts.filter(a=>a.case_id===id),definition=definitions.get(id);
 assert.equal(runs.length,definition.repetitions,id+' repetition count');
 assert.deepEqual(runs.map(a=>a.repetition).sort((a,b)=>a-b),Array.from({length:definition.repetitions},(_,i)=>i+1));
 for(const attempt of runs){
  assert.ok(['pass','fail'].includes(attempt.status));
  assert.ok(attempt.model_audits.length,id+' missing audit');
  for(const audit of attempt.model_audits){
   assert.equal(audit.case_id,id);assert.equal(audit.provider,'configured_cloud_agent_direct_model');
   assert.ok(audit.model&&audit.endpoint_sha256&&audit.source_corpus_sha256);
   for(const call of audit.calls){assert.match(call.request_sha256,/^[a-f0-9]{64}$/);assert.ok(call.model);assert.notEqual(call.status,'pending');}
  }
  if(attempt.status==='fail')assert.ok(attempt.error_code);
 }
 return {case_id:id,status:runs.every(a=>a.status==='pass')?'pass':'fail',required_repetitions:definition.repetitions,
  recorded_repetitions:runs.length,failed_repetitions:runs.filter(a=>a.status==='fail').map(a=>a.repetition)};
});
assert.ok(report.attempts.every(a=>expected.includes(a.case_id)));
const calls=report.attempts.flatMap(a=>a.model_audits).flatMap(a=>a.calls);
const passed=report.attempts.filter(a=>a.status==='pass').length;
assert.equal(report.summary.cases,22);assert.equal(report.summary.attempts,required);
assert.equal(report.summary.passed_attempts,passed);assert.equal(report.summary.failed_attempts,required-passed);
assert.equal(report.summary.real_model_calls,calls.length);
assert.deepEqual(report.infrastructure_errors,[]);assert.deepEqual(report.source_files_changed_during_run,[]);
const evidence={record_type:'live_report_completeness_audit',report:path.relative(root,file).split(path.sep).join('/'),
 report_sha256:crypto.createHash('sha256').update(raw).digest('hex'),verification_passed:true,
 defined_live_cases:22,required_attempts:required,recorded_attempts:report.attempts.length,
 passed_cases:outcomes.filter(a=>a.status==='pass').length,failed_cases:outcomes.filter(a=>a.status==='fail').length,
 passed_attempts:passed,failed_attempts:required-passed,real_model_calls:calls.length,
 provider_reported_tokens:calls.reduce((n,c)=>n+(c.usage?.total_tokens||0),0),cases:outcomes,
 limitations:['Report completeness is not product acceptance. Failed scenarios may terminate before later steps.','Independent reference and semantic-rubric review remains separate.']};
const output=path.join(path.dirname(file),'CZ010_真实模型剩余用例报告核验_20261106.json');
fs.writeFileSync(output,JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({...evidence,cases:undefined}));
