// Explicit opt-in runner for the configured cloud agent and authored isolation corpus.
const {run}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const suitePath='比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json';
const suite=JSON.parse(fs.readFileSync(path.join(root,suitePath),'utf8'));
const ids=(process.argv[2]||'F006').split(',');
const admitted=['F004','F006','F007','F009','F010','F013','F019','R002','R003','R004','R005','R007','R015','R018','M001','M002','M003','M005','M013','M015','S008','S010','S014'];
if(ids[0]==='remaining'){ids.splice(0,ids.length,...admitted.filter(id=>id!=='F006'));}
assert.ok(ids.length&&new Set(ids).size===ids.length&&ids.every(id=>admitted.includes(id)),'Unknown or duplicate live adapter');
assert.equal(process.env.CZ005_MODEL_PROVIDER,'configured','Set CZ005_MODEL_PROVIDER=configured explicitly');
const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p),'utf8').replace(/\r\n/g,'\n')).digest('hex');
async function main(){
 const started=new Date(),attempts=[],infrastructureErrors=[];
 const files=execFileSync('git',['ls-files','-z','--','SkyAsk/server','tools/cz005-tests','tools/original-practice-plugin/src','tools/flight-principles-mcp/src',suitePath],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 files.push('tools/run_cz005_live.cjs','tools/cz005-tests/helpers/numeric-oracle.cjs','SkyAsk/server/services/liftCalculation.js');
 const hashes=Object.fromEntries(files.map(p=>[p,hash(p)]));
 const base=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 for(const id of ids){
  const definition=suite.cases.find(c=>c.case_id===id);assert.ok(definition);
  for(let repetition=1;repetition<=definition.repetitions;repetition++){
   const attempt={case_id:id,repetition,status:'fail',model_audits:[],responses:[],checks:[]};let seen=false;
   const events=run({files:[path.join(root,'tools/cz005-tests/live-semantics.test.cjs')],concurrency:1,timeout:1800000,
    testNamePatterns:[new RegExp('\\[CZ005:'+id+'\\]')]});
   for await(const event of events){
    const d=event.data;
    if(event.type==='test:diagnostic'){
     if(d.message.startsWith('CZ005_MODEL_AUDIT '))attempt.model_audits.push(JSON.parse(d.message.slice('CZ005_MODEL_AUDIT '.length)));
     if(d.message.startsWith('CZ005_RESPONSE '))attempt.responses.push(JSON.parse(d.message.slice('CZ005_RESPONSE '.length)));
    }
    if(['test:pass','test:fail'].includes(event.type)&&d.name?.startsWith('[CZ005:'+id+']')){
     assert.equal(seen,false);seen=true;attempt.status=event.type==='test:pass'&&!d.skip&&!d.todo?'pass':'fail';
     attempt.elapsed_ms=d.details?.duration_ms??null;
     if(attempt.status==='fail'){
      attempt.error_code=d.details?.error?.code||'assertion_failure';
      attempt.error_message=String(d.details?.error?.cause?.message||d.details?.error?.message||'Test failed').slice(0,1200);
     }
    }
   }
   if(!seen)infrastructureErrors.push({case_id:id,repetition,kind:'missing_case_result'});
   if(!attempt.model_audits.length)infrastructureErrors.push({case_id:id,repetition,kind:'missing_model_audit'});
   attempts.push(attempt);
   // Durable checkpoint after each repetition; a stopped run never loses finished attempts.
   fs.writeFileSync(path.join(root,'比赛资料/传智杯/验收与证据','CZ005_configured_checkpoint_'+started.toISOString().replace(/[:.]/g,'-')+'.json'),JSON.stringify({started_at:started.toISOString(),selected_ids:ids,source_base_commit:base,source_sha256:hashes,attempts,infrastructure_errors:infrastructureErrors},null,2)+'\n');
   console.log(JSON.stringify({case_id:id,repetition,status:attempt.status,model_calls:attempt.model_audits.reduce((n,a)=>n+a.calls.length,0)}));
  }
 }
 const changed=files.filter(p=>hashes[p]!==hash(p));
 if(changed.length)infrastructureErrors.push({kind:'source_changed_during_run',files:changed});
 const report={record_type:'configured_model_case_execution',started_at:started.toISOString(),finished_at:new Date().toISOString(),
  source_base_commit:base,worktree_dirty:execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim().length>0,
  hash_basis:'UTF-8 normalized to LF',source_sha256:hashes,source_files_changed_during_run:changed,
  scope:'real_authenticated_http_controller_graph_configured_model_authored_corpus_isolated_repositories',
  production_data_used:false,database_connections:0,independent_aviation_review:false,
  limitations:['Repositories, budgets and history are isolated fixtures; not a real MySQL or deployed endpoint acceptance.','Semantic assertions are executable checks against authored reference material, not independent expert certification.'],
  summary:{cases:ids.length,attempts:attempts.length,passed_attempts:attempts.filter(a=>a.status==='pass').length,
   failed_attempts:attempts.filter(a=>a.status!=='pass').length,real_model_calls:attempts.flatMap(a=>a.model_audits).reduce((n,a)=>n+a.calls.length,0)},
  attempts,infrastructure_errors:infrastructureErrors};
 const destination=path.join(root,'比赛资料/传智杯/验收与证据','CZ005_configured_'+started.toISOString().replace(/[:.]/g,'-')+'.json');
 fs.writeFileSync(destination,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({report:path.relative(root,destination).split(path.sep).join('/'),...report.summary,infrastructure_errors:infrastructureErrors.length}));
 if(report.summary.failed_attempts||infrastructureErrors.length)process.exitCode=1;
}
main().catch(()=>{console.error('Configured-model runner failed; do not claim successful execution.');process.exitCode=1;});
