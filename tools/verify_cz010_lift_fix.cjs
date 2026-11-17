const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {assertForceResult}=require('./cz005-tests/helpers/numeric-oracle.cjs');
const root=path.resolve(__dirname,'..');
const evidence='比赛资料/传智杯/验收与证据/';
const reportPath=evidence+'CZ005_configured_2026-11-06T07-19-51-480Z.json';
const tapPath=evidence+'CZ010_确定性计算最终隔离回归_20261106.tap';
const read=p=>fs.readFileSync(path.join(root,p));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const report=JSON.parse(read(reportPath));
assert.equal(report.record_type,'configured_model_case_execution');
assert.deepEqual(report.infrastructure_errors,[]);
assert.deepEqual(report.source_files_changed_during_run,[]);
assert.deepEqual(report.attempts.map(a=>[a.case_id,a.repetition]),[['F010',1],['M001',1],['M001',2],['M001',3]]);
assert.equal(report.summary.passed_attempts,3);
assert.equal(report.summary.failed_attempts,1);
assert.equal(report.summary.real_model_calls,22);
const f=report.attempts[0];assert.equal(f.status,'pass');
assert.match(f.responses[0].text,/缺少.*密度/);assert.doesNotMatch(f.responses[0].text,/60\s*N/);
const calculations=report.attempts.slice(1).map(a=>{
 assertForceResult(a.responses[2].text,60);
 assertForceResult(a.responses[3].text,240);
 assert.match(a.responses[3].text,/V=20 m\/s/);
 assert.match(a.responses[3].text,/不变/);
 return {case_id:a.case_id,repetition:a.repetition,numeric_turns_passed:true,whole_case_status:a.status,
  last_turn_error:a.responses.at(-1).error||null};
});
for(const a of report.attempts){
 assert.ok(a.model_audits.length);
 for(const audit of a.model_audits){
  assert.equal(audit.provider,'configured_cloud_agent_direct_model');
  assert.ok(audit.calls.every(c=>c.status!=='pending'));
 }
}
assert.ok(report.source_sha256['SkyAsk/server/services/liftCalculation.js']);
assert.ok(report.source_sha256['tools/flight-principles-mcp/src/calculations.js']);
const changed=Object.keys(report.source_sha256).filter(p=>digest(read(p).toString('utf8').replace(/\r\n/g,'\n'))!==report.source_sha256[p]);
assert.deepEqual(changed.sort(),['SkyAsk/server/services/liftCalculation.js','SkyAsk/server/tests/local-agent.test.js'].sort());
const tap=read(tapPath).toString('utf8');assert.match(tap,/# tests 96/);assert.match(tap,/# pass 96/);assert.match(tap,/# fail 0/);
const output={record_type:'lift_calculation_fix_verification',verified_at:new Date().toISOString(),
 input_report:{path:reportPath,sha256:digest(read(reportPath)),summary:report.summary},
 missing_density_check:'pass',calculation_checks:calculations,
 current_local_regression:{path:tapPath,sha256:digest(read(tapPath)),tests:96,passed:96,failed:0},
 post_model_run_changes:changed.map(p=>({path:p,model_run_sha256:report.source_sha256[p],current_sha256:digest(read(p).toString('utf8').replace(/\r\n/g,'\n'))})),
 limitations:['The real-model report binds the arithmetic fix BEFORE the later unit/type boundary hardening and compound-request exclusions.',
 'The final adapter and tests were verified by 96 isolated regressions; final-version real-model acceptance is still outstanding.',
 'M001 repetition 1 failed on the fifth turn with a public 422 message; arithmetic success does not close that conversation failure.',
 'The configured model performs planning; recognized lift numeric results are computed and rendered by the existing deterministic calculation tool.',
 'No production deployment, independent aviation review, or real database acceptance is established here.']};
fs.writeFileSync(path.join(root,evidence+'CZ010_确定性升力修复核验_20261106.json'),JSON.stringify(output,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({missing_density_check:output.missing_density_check,numeric_repetitions_passed:calculations.length,whole_case_attempts:report.summary,final_local_regression:96,post_run_changed_files:changed}));
