// Explicit, no-paid-provider loopback measurement runner. Never loaded by CI.
const {run}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const suitePath='比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json';
const suite=JSON.parse(fs.readFileSync(path.join(root,suitePath),'utf8'));
const gate=require('./cz005-tests/helpers/performance-gate.cjs');
const ids=(process.argv[2]||'P001,P002,P003,P004,P005').split(',');
assert.equal(process.env.CZ005_PERFORMANCE,'isolated','Set CZ005_PERFORMANCE=isolated explicitly');
assert.ok(ids.length&&new Set(ids).size===ids.length&&ids.every(id=>/^P00[1-5]$/.test(id)));
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n')).digest('hex');
const groups=m=>m.case_id==='P001'?[m.cold,m.warmup,m.measured]:[m.measured];
async function main(){
 const started=new Date(),stamp=started.toISOString().replace(/[:.]/g,'-'),attempts=[],infrastructure=[];
 const files=[...new Set([...execFileSync('git',['ls-files','-z','--','SkyAsk/server','tools/cz005-tests','tools/flight-principles-mcp/src','tools/original-practice-plugin/src',suitePath],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean),
  'SkyAsk/server/services/liftCalculation.js','tools/run_cz005_performance.cjs','tools/cz005-tests/helpers/performance-gate.cjs'])];
 const hashes=Object.fromEntries(files.map(p=>[p,hash(p)]));
 const base=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 const folder=path.join(root,'比赛资料/传智杯/验收与证据');
 const gateFile='CZ005_performance_gate_'+stamp+'.json';
 fs.writeFileSync(path.join(folder,gateFile),JSON.stringify({record_type:'frozen_load_gate',frozen_at:started.toISOString(),selected_ids:ids,gate,source_base_commit:base,source_sha256:hashes},null,2)+'\n',{flag:'wx'});
 for(const id of ids){
  const definition=suite.cases.find(c=>c.case_id===id);assert.ok(definition);
  for(let repetition=1;repetition<=definition.repetitions;repetition++){
   const used=attempts.reduce((n,a)=>n+(a.measurement?groups(a.measurement).reduce((s,g)=>s+g.sent_requests,0):0),0);
   assert.ok(used<gate.max_requests,'Suite request budget exhausted');
   const attempt={case_id:id,repetition,status:'fail',correctness_status:'fail',measurement:null};let seen=false;
   for await(const event of run({files:[path.join(root,'tools/cz005-tests/performance.test.cjs')],concurrency:1,timeout:360000,testNamePatterns:[new RegExp('\\[CZ005:'+id+'\\]')]})){
    const d=event.data;
    if(event.type==='test:diagnostic'&&d.message.startsWith('CZ005_MEASUREMENT ')){
     assert.equal(attempt.measurement,null);attempt.measurement=JSON.parse(d.message.slice('CZ005_MEASUREMENT '.length));
     assert.equal(attempt.measurement.case_id,id);assert.deepEqual(attempt.measurement.gate,gate);
    }
    if(['test:pass','test:fail'].includes(event.type)&&d.name?.startsWith('[CZ005:'+id+']')){
     assert.equal(seen,false);seen=true;
     attempt.correctness_status=event.type==='test:pass'&&!d.skip&&!d.todo?'pass':'fail';
     attempt.status=attempt.correctness_status==='pass'?'measured':'fail';attempt.elapsed_ms=d.details?.duration_ms??null;
     if(attempt.status==='fail')attempt.error_code=d.details?.error?.code||'assertion_failure';
    }
   }
   if(!seen)infrastructure.push({case_id:id,repetition,kind:'missing_case_result'});
   if(!attempt.measurement)infrastructure.push({case_id:id,repetition,kind:'missing_measurement'});
   attempts.push(attempt);
   fs.writeFileSync(path.join(folder,'CZ005_performance_checkpoint_'+stamp+'.json'),JSON.stringify({started_at:started.toISOString(),gate_file:gateFile,source_sha256:hashes,attempts,infrastructure_errors:infrastructure},null,2)+'\n');
   console.log(JSON.stringify({case_id:id,repetition,status:attempt.status,requests:attempt.measurement?groups(attempt.measurement).reduce((n,g)=>n+g.sent_requests,0):0}));
  }
 }
 const changed=files.filter(p=>hashes[p]!==hash(p));if(changed.length)infrastructure.push({kind:'source_changed_during_run',files:changed});
 const totalRequests=attempts.reduce((n,a)=>n+(a.measurement?groups(a.measurement).reduce((s,g)=>s+g.sent_requests,0):0),0);
 const totalModelCalls=attempts.reduce((n,a)=>n+(a.measurement?groups(a.measurement).at(-1).model_requests:0),0);
 assert.ok(totalRequests<=gate.max_requests&&totalModelCalls<=gate.max_model_calls,'Suite exceeded frozen request/model budget');
 // Product acceptance now follows the frozen SLO. A case only passes when every
 // required repetition was measured and every repetition met the thresholds;
 // without a frozen SLO the previous blocked outcome is preserved unchanged.
 const cases=ids.map(id=>{const runs=attempts.filter(a=>a.case_id===id),required=suite.cases.find(c=>c.case_id===id).repetitions;
  const execution_status=runs.length===required&&runs.every(a=>a.status==='measured')?'measured':'fail';
  const verdicts=runs.map(a=>(a.measurement&&a.measurement.slo_evaluation&&a.measurement.slo_evaluation.verdict)||null);
  const product_acceptance=!gate.product_slo?'blocked_no_frozen_product_slo'
   :execution_status!=='measured'?'blocked_incomplete_measurement'
   :verdicts.every(v=>v==='pass')?'pass':'fail';
  return {case_id:id,required_repetitions:required,recorded_repetitions:runs.length,execution_status,
   product_acceptance,product_slo_verdicts:verdicts,scope:'loopback_scripted_provider_memory_repositories'};});
 const report={record_type:'controlled_performance_case_execution',started_at:started.toISOString(),finished_at:new Date().toISOString(),
  source_base_commit:base,worktree_dirty:execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim().length>0,
  source_sha256:hashes,source_files_changed_during_run:changed,gate_file:gateFile,gate,
  production_data_used:false,external_model_requests:0,database_connections:0,product_slo:gate.product_slo||null,
  summary:{cases:cases.length,attempts:attempts.length,measured_attempts:attempts.filter(a=>a.status==='measured').length,
   failed_attempts:attempts.filter(a=>a.status==='fail').length,sent_requests:totalRequests,scripted_model_calls:totalModelCalls,
   product_performance_passed:cases.filter(c=>c.product_acceptance==='pass').length,
   product_performance_failed:cases.filter(c=>c.product_acceptance==='fail').length},
  cases,attempts,infrastructure_errors:infrastructure,
  limitations:[gate.product_slo
    ?'Product SLO covers application orchestration overhead only; the paid model is replaced by a scripted provider, so meeting it is not a deployed-capacity result.'
    :'No frozen product SLO: measured does not mean product performance passed.',
   'Real loopback JWT/HTTP/controller/graph; model, repositories and budgets are isolated substitutes, not deployed infrastructure.',
   'Client and server share a process: memory and CPU include fixture retention and client overhead.',
   'Provider usage and billing cost are unknown/not applicable; synthetic reported tokens are not actual billing tokens.',
   'Cold means the first authenticated request in a fresh fixture process, not a measured production process boot.']};
 const destination=path.join(folder,'CZ005_performance_'+stamp+'.json');fs.writeFileSync(destination,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({report:path.relative(root,destination).split(path.sep).join('/'),...report.summary,infrastructure_errors:infrastructure.length}));
 if(report.summary.failed_attempts||infrastructure.length)process.exitCode=1;
}
main().catch(()=>{console.error('Performance runner failed; inspect checkpoint before claiming completion.');process.exitCode=1;});
