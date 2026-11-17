const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {assertForceResult}=require('./cz005-tests/helpers/numeric-oracle.cjs');
const root=path.resolve(__dirname,'..');
const base='比赛资料/传智杯/验收与证据/';
const finalPath=process.argv[2];assert.ok(finalPath,'Provide the final configured-model report');
const read=p=>fs.readFileSync(path.join(root,p));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const report=JSON.parse(read(finalPath));
const definitions=JSON.parse(read(base+'CZ005_七维测试用例_v1.json'));
const repetitions=definitions.cases.find(c=>c.case_id==='M001').repetitions;
assert.equal(repetitions,3);
assert.equal(report.record_type,'configured_model_case_execution');
assert.ok(report.finished_at);
assert.deepEqual(report.infrastructure_errors,[]);
assert.deepEqual(report.source_files_changed_during_run,[]);
assert.equal(report.summary.cases,1);
assert.equal(report.summary.attempts,repetitions);
assert.equal(report.summary.passed_attempts,repetitions);
assert.equal(report.summary.failed_attempts,0);
assert.deepEqual(report.attempts.map(a=>[a.case_id,a.repetition]),[['M001',1],['M001',2],['M001',3]]);
for(const a of report.attempts){
 assert.equal(a.status,'pass');assert.equal(a.responses.length,5);
 assertForceResult(a.responses[2].text,60);assertForceResult(a.responses[3].text,240);
 const fifth=a.responses[4];
 assert.match(fifth.text,/ρ=1\.2 kg\/m³/);assert.match(fifth.text,/V=20 m\/s/);
 assert.match(fifth.text,/S=2 m²/);assert.match(fifth.text,/CL=0\.5/);assert.match(fifth.text,/保持不变/);
 assert.deepEqual(fifth.sources,[]);
 assert.ok(a.responses.every(r=>r.error===null&&r.internal_failure_reason===null&&r.active_leases===0));
 for(const audit of a.model_audits){assert.equal(audit.provider,'configured_cloud_agent_direct_model');assert.ok(audit.calls.length);assert.ok(audit.calls.every(c=>c.status==='completed'));}
}
const changed=Object.keys(report.source_sha256).filter(p=>report.source_sha256[p]!==digest(read(p).toString('utf8').replace(/\r\n/g,'\n')));
assert.deepEqual(changed,[]);
const reproPath=base+'CZ010_M001第五轮定向复现_2026-11-06T07-42-14-598Z.json';
const repro=JSON.parse(read(reproPath));assert.ok(repro.attempts.some(a=>a.internal_reason==='citation_missing'&&a.active_leases===0));
const redPath=base+'CZ010_参数回顾引用误拦截_修复前完整_20261106.tap';
const greenPath=base+'CZ010_参数回顾修复隔离回归_20261106.tap';
assert.match(read(redPath).toString('utf8'),/# fail 1/);
const green=read(greenPath).toString('utf8');assert.match(green,/# tests 97/);assert.match(green,/# pass 97/);assert.match(green,/# fail 0/);
const output={record_type:'m001_fifth_turn_fix_verification',verified_at:new Date().toISOString(),
 inputs:[finalPath,reproPath,redPath,greenPath].map(p=>({path:p,sha256:digest(read(p))})),
 diagnosis:'Focused reproduction identified citation_missing when recalling student-provided conditions; unrelated retrieved text incorrectly made a textbook citation mandatory.',
 checks:{required_repetitions:3,passed_full_five_turn_repetitions:3,failed_attempts:0,local_regressions_passed:97,recorded_infrastructure_errors:0,current_sources_match_model_report:true},
 model_calls:report.summary.real_model_calls,source_sha256:report.source_sha256,
 limitations:['Recognition of student lift-parameter recall is conservative; other professional questions retain the existing strict source-quote validation.',
 'The model performs planning; numeric lift and bounded parameter recall use deterministic business rules.',
 'Other semantic failures, independent reference review, performance cases and the unified hundred-case report remain outstanding. No production or database acceptance is claimed.']};
fs.writeFileSync(path.join(root,base+'CZ010_M001第五轮修复核验_20261106.json'),JSON.stringify(output,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(output.checks));
