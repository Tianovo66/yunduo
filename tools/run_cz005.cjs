// Only these reviewed local test files may run; no live/model/database scripts.
const {run}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
const serverRequire=createRequire(path.join(root,'SkyAsk/server/package.json'));
const inventory={
 'tools/cz005-tests/contracts.test.cjs':['F001','F002','F003','F005','F008','F011','F012','F016','F017','F020','R008','R011','R012','R013','B010'],
 'tools/cz005-tests/chat-route.test.cjs':['B001','B002','B003','S001','S005'],
 'tools/cz005-tests/agent-core.test.cjs':['T001','T003','T006','T007','T009','T012','T014','S004','S007','S012','S013','B009','F014','F015','M006','T010','M007'],
 'tools/cz005-tests/practice-lifecycle.test.cjs':['M008','M012','S003','S006'],
 'tools/cz005-tests/retrieval-boundaries.test.cjs':['R001','R006','R009','R010','R019','R020'],
 'tools/cz005-tests/remaining-contracts.test.cjs':['F018','T002','T004','T005','T008','T011','T013','T015','M004','B004','B007'],
 'tools/cz005-tests/http-completion.test.cjs':['S002','S009','S011','S015','B005','B006','B008','M009','M010','M011','M014'],
 'tools/cz005-tests/rag-completion.test.cjs':['R014','R016','R017']
};
const suitePath='比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json';
const suite=JSON.parse(fs.readFileSync(path.join(root,suitePath),'utf8'));
const definitions=new Map(suite.cases.map(c=>[c.case_id,c]));
assert.equal(suite.cases.length,100);assert.equal(definitions.size,100);
const implemented=new Map(Object.entries(inventory).flatMap(([file,ids])=>ids.map(id=>[id,file])));
assert.ok(implemented.size>0);assert.equal(implemented.size,Object.values(inventory).flat().length,'Duplicate adapter ID');
for(const [id,file] of implemented){
 assert.ok(definitions.has(id));
 assert.ok(Number.isSafeInteger(definitions.get(id).repetitions)&&definitions.get(id).repetitions>=1,'Invalid repetition count: '+id);
 assert.ok(fs.readFileSync(path.join(root,file),'utf8').includes('[CZ005:'+id+']'));
}
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n')).digest('hex');
const scopeFor=(id,file)=>{
 if(file.includes('http-completion'))return 'real_http_controller_graph_with_scripted_provider_and_isolated_repositories';
 if(file.includes('chat-route'))return 'http_auth_and_input_contract';
 if(file.includes('agent-core'))return 'real_graph_with_scripted_model_and_isolated_practice_or_repository';
 if(file.includes('practice-lifecycle'))return ['S003','S006'].includes(id)?'plugin_http_contract':'practice_durable_state_contract';
 if(file.includes('remaining-contracts'))return 'source_contract_or_real_graph_with_scripted_model_and_isolated_repositories';
 if(file.includes('rag-completion'))return 'authored_corpus_retrieval_and_citation_contract_with_scripted_model';
 return 'deterministic_source_contract';
};
async function main(){
 const started=new Date();const attempts=[],infrastructureErrors=[];
 const sourceBaseCommit=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 const worktreeDirty=execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim().length>0;
 // Snapshot all repository-controlled source used by these suites before execution.
 const sourceFiles=execFileSync('git',['ls-files','-z','--','SkyAsk/server','tools/original-practice-plugin/src','tools/flight-principles-mcp/src','tools/cz005-tests','tools/run_cz005.cjs',suitePath],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 sourceFiles.push('SkyAsk/server/services/liftCalculation.js');
 const sourceHashes=Object.fromEntries(sourceFiles.map(p=>[p,hash(p)]));
 const max=Math.max(...[...implemented.keys()].map(id=>definitions.get(id).repetitions));
 for(let repetition=1;repetition<=max;repetition++){
  const selected=[...implemented.keys()].filter(id=>definitions.get(id).repetitions>=repetition);
  const wanted=new Set(selected),seen=new Set();
  const events=run({files:Object.keys(inventory).map(p=>path.join(root,p)),concurrency:1,timeout:15000,
   testNamePatterns:[new RegExp('\\[CZ005:('+selected.join('|')+')\\]')]});
  for await(const event of events){
   if(!['test:pass','test:fail'].includes(event.type))continue;
   const d=event.data,match=/^\[CZ005:([A-Z]\d{3})\]/.exec(d.name||'');
   if(!match){if(event.type==='test:fail')infrastructureErrors.push({repetition,kind:'test_file_failure'});continue;}
   const id=match[1];if(!wanted.has(id)||d.skip||d.todo)continue;
   if(seen.has(id))throw Error('Duplicate case result: '+id);seen.add(id);
   attempts.push({case_id:id,repetition,status:event.type==='test:pass'?'pass':'fail',elapsed_ms:d.details?.duration_ms??null,
    test_file:implemented.get(id),test_source_sha256:hash(implemented.get(id)),
    ...(event.type==='test:fail'?{error_kind:d.details?.error?.code||'assertion_failure'}:{})});
  }
  for(const id of selected)if(!seen.has(id))infrastructureErrors.push({case_id:id,repetition,kind:'missing_case_result'});
 }
 const outcomes=suite.cases.map(c=>{
  if(!implemented.has(c.case_id))return {case_id:c.case_id,status:'not_run',reason:'adapter_not_implemented'};
  const runs=attempts.filter(a=>a.case_id===c.case_id);
  const complete=runs.length===c.repetitions;
  return {case_id:c.case_id,status:complete&&runs.every(a=>a.status==='pass')?'pass':'fail',
   scope:scopeFor(c.case_id,implemented.get(c.case_id)),
   required_repetitions:c.repetitions,recorded_repetitions:runs.length};
 });
 const count=status=>outcomes.filter(x=>x.status===status).length;
 const tested=['SkyAsk/server/routes/ai.js','SkyAsk/server/middleware/auth.js','SkyAsk/server/middleware/browserSecurity.js',
  'SkyAsk/server/services/localKnowledge.js','tools/original-practice-plugin/src/course.js','tools/original-practice-plugin/src/semantic.js',
  'tools/original-practice-plugin/src/practice.js','tools/original-practice-plugin/src/aviation.js','tools/original-practice-plugin/src/server.js',
  'tools/flight-principles-mcp/src/calculations.js','SkyAsk/server/services/localAgent.js','SkyAsk/server/services/localAgentGraph.js',
  'SkyAsk/server/services/localPractice.js','SkyAsk/server/services/nuwaExternalPractice.js','SkyAsk/server/services/learningCoach.js',
  'SkyAsk/server/services/learningEvidence.js','SkyAsk/server/services/groundedGeneration.js','SkyAsk/server/tests/helpers/learning-coach-fixture.js',
  ...Object.keys(inventory),'tools/run_cz005.cjs'];
 const changedDuringRun=sourceFiles.filter(p=>sourceHashes[p]!==hash(p));
 for(const file of changedDuringRun)infrastructureErrors.push({kind:'source_changed_during_run',file});
 assert.equal(count('pass')+count('fail')+count('not_run'),100);
 assert.equal(attempts.length,outcomes.reduce((n,c)=>n+(c.recorded_repetitions||0),0));
 const report={record_type:'isolated_case_execution',run_id:'CZ005-isolated-'+started.toISOString(),started_at:started.toISOString(),finished_at:new Date().toISOString(),
  scope:'source_contracts_real_graph_practice_engine_and_http_validation',source_base_commit:sourceBaseCommit,worktree_dirty:worktreeDirty,
  execution_source_sha256:sourceHashes,source_files_changed_during_run:changedDuringRun,
  case_suite_sha256:hash(suitePath),hash_basis:'UTF-8 text normalized to LF',tested_source_sha256:Object.fromEntries(tested.map(p=>[p,hash(p)])),
  runtime:{node:process.version,express:serverRequire('express/package.json').version,express_validator:serverRequire('express-validator/package.json').version,jsonwebtoken:serverRequire('jsonwebtoken/package.json').version,
   langgraph:serverRequire('@langchain/langgraph/package.json').version,langchain_core:serverRequire('@langchain/core/package.json').version,zod:serverRequire('zod/package.json').version},
  production_data_used:false,real_model_calls:0,database_connections:0,business_controller:'replaced only in route validation tests',personal_repository:'in-memory fixture where exercised; no real MySQL',
  summary:{defined:suite.cases.length,implemented:implemented.size,passed:count('pass'),failed:count('fail'),not_run:count('not_run'),attempts:attempts.length,
   seed_passed:outcomes.filter(c=>c.status==='pass'&&definitions.get(c.case_id).seed).length,seed_total:suite.cases.filter(c=>c.seed).length},
  cases:outcomes,attempts,infrastructure_errors:infrastructureErrors,
  limitations:['No real-model, database, real personal-writeback, deployment or load verification.','Graph tests use scripted model outputs; they do not establish semantic quality or real-model tool selection.','Route tests replace the business controller; plugin HTTP tests use temporary durable state.','Unimplemented cases remain not_run; durations are not performance-case results.']};
 const filename='CZ005_isolated_'+started.toISOString().replace(/[:.]/g,'-')+'.json';
 const destination=path.join(root,'比赛资料/传智杯/验收与证据',filename);
 fs.writeFileSync(destination,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({report:path.relative(root,destination).split(path.sep).join('/'),...report.summary,infrastructure_errors:infrastructureErrors.length}));
 if(count('fail')||infrastructureErrors.length)process.exitCode=1;
}
main().catch(()=>{console.error('Isolated runner failed; no successful run may be claimed.');process.exitCode=1;});
