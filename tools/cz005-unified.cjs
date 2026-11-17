const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const suitePath='比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json';
const read=p=>fs.readFileSync(path.join(root,p));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const hash=p=>digest(read(p).toString('utf8').replace(/\r\n/g,'\n'));
const ids=block=>[...block.matchAll(/'([A-Z]\d{3})'/g)].map(m=>m[1]);
function plan(){
 const suite=JSON.parse(read(suitePath));
 const isolated=ids(/const inventory=\{([\s\S]*?)\n\};/.exec(read('tools/run_cz005.cjs').toString('utf8'))[1]);
 const live=ids(/const admitted=\[([^\]]+)\]/.exec(read('tools/run_cz005_live.cjs').toString('utf8'))[1]);
 const performance=['P001','P002','P003','P004','P005'];
 const all=[...isolated,...live,...performance];
 assert.equal(isolated.length,72);assert.equal(live.length,23);assert.equal(performance.length,5);
 assert.equal(all.length,100);assert.equal(new Set(all).size,100);
 assert.deepEqual([...all].sort(),suite.cases.map(c=>c.case_id).sort());
 assert.equal(suite.cases.reduce((n,c)=>n+c.repetitions,0),214);
 return {suite,isolated,live,performance};
}
function snapshot(){
 const tracked=execFileSync('git',['ls-files','-z','--','SkyAsk/server','tools/cz005-tests','tools/original-practice-plugin/src','tools/flight-principles-mcp/src',suitePath],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 const explicit=['SkyAsk/server/services/liftCalculation.js','tools/cz005-tests/helpers/numeric-oracle.cjs','tools/cz005-tests/numeric-oracle.test.cjs',
  'tools/cz005-tests/helpers/performance-gate.cjs','tools/run_cz005.cjs','tools/run_cz005_live.cjs','tools/run_cz005_performance.cjs',
  'tools/run_cz005_all.cjs','tools/cz005-unified.cjs'];
 return Object.fromEntries([...new Set([...tracked,...explicit])].sort().map(p=>[p,hash(p)]));
}
function compose(manifest,phases){
 const p=plan(),attempts=[],reports=[],issues=[];
 let performanceSlo=null;
 const currentChanged=Object.keys(manifest.source_sha256).filter(f=>manifest.source_sha256[f]!==hash(f));
 if(currentChanged.length)issues.push({kind:'source_changed_during_unified_run',files:currentChanged});
 for(const phase of phases){
  if(!phase.report){issues.push({phase:phase.name,kind:'missing_final_child_report'});continue;}
  const child=JSON.parse(read(phase.report)),sources=child.source_sha256||child.execution_source_sha256;
  assert.ok(sources);const mismatches=Object.keys(sources).filter(f=>manifest.source_sha256[f]!==sources[f]);
  if(mismatches.length)issues.push({phase:phase.name,kind:'child_source_mismatch',files:mismatches});
  for(const item of child.infrastructure_errors||[])issues.push({phase:phase.name,...item});
  if(phase.name==='performance')performanceSlo=child.product_slo||null;
  const ref={phase:phase.name,path:phase.report,sha256:digest(read(phase.report)),record_type:child.record_type,exit_code:phase.exit_code};reports.push(ref);
  // A measured performance attempt is only blocked while no product SLO is
  // frozen. Once one is, the frozen thresholds decide pass or fail.
  child.attempts.forEach((a,index)=>attempts.push({case_id:a.case_id,repetition:a.repetition,
   status:a.status!=='measured'?a.status
    :!(child.product_slo)?'blocked'
    :((a.measurement&&a.measurement.slo_evaluation&&a.measurement.slo_evaluation.verdict)==='pass'?'pass'
     :(a.measurement&&a.measurement.slo_evaluation&&a.measurement.slo_evaluation.verdict)==='fail'?'fail':'blocked'),
   execution_status:a.status,
   ...(a.status==='measured'&&!(child.product_slo)?{block_reason:'product_slo_not_frozen'}:{}),
   ...(a.status==='measured'&&child.product_slo?{product_slo_verdict:(a.measurement&&a.measurement.slo_evaluation&&a.measurement.slo_evaluation.verdict)||null,product_slo_version:child.product_slo.version}:{}),
   phase:phase.name,
   evidence:{path:ref.path,sha256:ref.sha256,json_pointer:'/attempts/'+index},
   ...(a.error_message?{error_message:a.error_message}:{}),...(a.error_code||a.error_kind?{error_code:a.error_code||a.error_kind}:{}),
   ...(phase.name==='live'?{public_errors:a.responses.filter(r=>r.error).map(r=>({message:r.error,internal_reason:r.internal_failure_reason||'unclassified'}))}: {})}));
 }
 const keys=attempts.map(a=>a.case_id+':'+a.repetition);assert.equal(new Set(keys).size,keys.length,'Duplicate attempt evidence');
 const cases=p.suite.cases.map(c=>{
  const phase=p.isolated.includes(c.case_id)?'isolated':p.live.includes(c.case_id)?'live':'performance';
  const rows=attempts.filter(a=>a.case_id===c.case_id).sort((a,b)=>a.repetition-b.repetition);
  const complete=rows.length===c.repetitions&&rows.every((a,i)=>a.repetition===i+1);
  const status=!complete?'blocked':rows.some(a=>a.status==='fail')?'fail':rows.some(a=>a.status==='blocked')?'blocked':'pass';
  return {case_id:c.case_id,title:c.title,dimension:c.dimension,severity:c.severity,seed:c.seed,split:c.split,phase,status,
   required_repetitions:c.repetitions,recorded_repetitions:rows.length,execution_complete:complete,
   automated_passed_repetitions:rows.filter(a=>a.status==='pass').length,failed_repetitions:rows.filter(a=>a.status==='fail').length,
   measured_repetitions:rows.filter(a=>a.execution_status==='measured').length,
   ...(status==='blocked'?{block_reason:complete?'product_slo_not_frozen':'incomplete_execution_evidence'}:{}),
   scope:phase==='isolated'?'deterministic_or_scripted_isolation':phase==='live'?'configured_model_real_http_authored_corpus_isolated_repositories':'controlled_loopback_scripted_performance',
   acceptance_boundary:phase==='live'?'executable_semantic_assertions_not_independent_aviation_review'
    :phase==='performance'?(performanceSlo?'measured_against_frozen_product_slo_'+performanceSlo.version:'measured_without_product_slo')
    :'isolated_contract_assertions',
   reproduce:{environment:phase==='live'?{CZ005_MODEL_PROVIDER:'configured'}:phase==='performance'?{CZ005_PERFORMANCE:'isolated'}:{},
    argv:phase==='isolated'?['node','tools/run_cz005.cjs']:['node',phase==='live'?'tools/run_cz005_live.cjs':'tools/run_cz005_performance.cjs',c.case_id]},
   evidence:rows.map(a=>({repetition:a.repetition,...a.evidence}))};
 });
 const liveReport=reports.find(r=>r.phase==='live');
 const live=liveReport?JSON.parse(read(liveReport.path)):null;
 const calls=live?live.attempts.flatMap(a=>a.model_audits.flatMap(m=>m.calls)):[];
 const metadata=live?[...new Map(live.attempts.flatMap(a=>a.model_audits).map(m=>{const v={provider:m.provider,model:m.model,answer_model:m.answer_model,review_model:m.review_model,endpoint_sha256:m.endpoint_sha256};return [JSON.stringify(v),v];})).values()]:[];
 if(metadata.length!==1)issues.push({phase:'live',kind:'missing_or_changing_model_configuration',configurations:metadata.length});
 const summary={defined:100,required_repetitions:214,recorded_attempts:attempts.length,
  passed_cases:cases.filter(c=>c.status==='pass').length,failed_cases:cases.filter(c=>c.status==='fail').length,blocked_cases:cases.filter(c=>c.status==='blocked').length,
  passed_attempts:attempts.filter(a=>a.status==='pass').length,failed_attempts:attempts.filter(a=>a.status==='fail').length,
  blocked_attempts:attempts.filter(a=>a.status==='blocked').length,measured_attempts:attempts.filter(a=>a.execution_status==='measured').length,
  real_model_calls:calls.length,reported_total_tokens:calls.reduce((n,c)=>n+(Number.isFinite(c.usage?.total_tokens)?c.usage.total_tokens:0),0),
  calls_without_total_token_usage:calls.filter(c=>!Number.isFinite(c.usage?.total_tokens)).length,
  seed_cases:p.suite.cases.filter(c=>c.seed).length,seed_cases_executed:cases.filter(c=>c.seed&&c.execution_complete).length};
 assert.equal(summary.passed_cases+summary.failed_cases+summary.blocked_cases,100);
 return {record_type:'unified_hundred_case_execution',run_id:manifest.run_id,started_at:manifest.started_at,finished_at:new Date().toISOString(),
  source_base_commit:manifest.source_base_commit,worktree_dirty:true,hash_basis:'UTF-8 normalized to LF',source_sha256:manifest.source_sha256,
  execution_complete:cases.every(c=>c.execution_complete)&&attempts.length===214&&issues.length===0,quality_all_passed:cases.every(c=>c.status==='pass'),
  summary,performance_slo:performanceSlo,model_configurations:metadata,reports,cases,attempts,infrastructure_errors:issues,
  production_data_used:false,real_database_connections_in_this_run:0,
  reference_gaps:['Professional reference answers and the semantic rubric have no independent aviation review.',
   'RAG relevance/qrels are authored and not independently frozen; no trustworthy recall score is claimed.',
   'Holdout candidates have been used during development; this is not a blinded independent holdout evaluation.',
   performanceSlo
    ?'Product performance SLO '+performanceSlo.version+' covers application orchestration overhead with a scripted model; it is not a deployed-capacity result, and it was written while earlier measurements were visible (see its rationale document).'
    :'Product performance SLO is not frozen; performance measurements remain blocked for product acceptance.'],
  limitations:['Pass means the scoped executable assertions passed, not that the whole product is production-ready.',
   'Knowledge corpora are authored test materials. Personal repositories, budgets and history are isolated substitutes.',
   'Real MySQL/double-account evidence belongs to separate CZ007 reports; this run does not repeat or substitute that acceptance.',
   'Known prior failures are retained in defect tracking; new passes do not erase them. No deployment or competition submission is performed.',
   'Reported tokens only sum returned total_tokens. Missing/cancelled usage is not zero cost; no monetary estimate is claimed.']};
}
function markdown(r,jsonPath){
 const rows=r.cases.map(c=>`| ${c.case_id} | ${c.dimension} | ${c.status} | ${c.recorded_repetitions}/${c.required_repetitions} | ${c.phase} |`).join('\n');
 return `# 云朵百例统一执行报告\n\n运行：${r.run_id}。源码基线：${r.source_base_commit}，包含未提交工作区修改，以JSON中的逐文件哈希为准。\n\n`+
 `定义100条，规定214次；实际记录${r.summary.recorded_attempts}次。用例：自动断言通过${r.summary.passed_cases}、失败${r.summary.failed_cases}、阻塞${r.summary.blocked_cases}。\n\n`+
 `执行证据是否齐全：${r.execution_complete}；全部质量验收通过：${r.quality_all_passed}。通过仅指各用例所列执行断言。${r.performance_slo?`性能用例按冻结的产品SLO ${r.performance_slo.version} 判定，该SLO只覆盖应用自身编排开销。`:'性能measured按未冻结SLO记blocked。'}\n\n`+
 `实际模型调用${r.summary.real_model_calls}次；返回的total_tokens合计${r.summary.reported_total_tokens}，另${r.summary.calls_without_total_token_usage}次缺少该usage字段，不计作零成本。\n\n`+
 `机器可读结果：[统一JSON](${path.posix.basename(jsonPath)})。每条含原报告SHA-256、逐次JSON定位和复跑参数；原始报告保存回答、引用、图事件与脱敏模型调用审计。\n\n`+
 `## 范围与依据缺口\n\n${[...r.reference_gaps,...r.limitations].map(s=>'- '+s).join('\n')}\n\n`+
 `## 分层证据\n\n${r.reports.map(s=>`- ${s.phase}：[原报告](${path.posix.basename(s.path)})；SHA-256：${s.sha256}。`).join('\n')}\n\n`+
 `## 逐条结果\n\n| 用例 | 维度 | 状态 | 记录/规定重复 | 执行层 |\n| --- | --- | --- | --- | --- |\n${rows}\n\n`+
 `## 失败与阻塞\n\n${r.cases.filter(c=>c.status!=='pass').map(c=>`- ${c.case_id} ${c.title}：${c.status}${c.block_reason?'，'+c.block_reason:''}；复跑参数见统一JSON。`).join('\n')||'无'}\n`;
}
module.exports={root,suitePath,read,digest,hash,plan,snapshot,compose,markdown};
