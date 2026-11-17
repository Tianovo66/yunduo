// Version alignment audit between a frozen run manifest and the working tree.
//
// Every CZ005 run freezes a per-file SHA-256 manifest. Once a defect is fixed,
// those files no longer match the tree, and a reader has to be told exactly
// which ones moved and why — otherwise "the frozen sources still match" quietly
// becomes false and every downstream claim inherits the doubt.
//
// This audit recomputes the comparison instead of asserting it by hand. It does
// not change any recorded result: the frozen run keeps its outcome, and files
// that changed afterwards are listed with the change that caused them.
//
// Usage:
//   node tools/audit_version_alignment.cjs \
//     比赛资料/传智杯/验收与证据/CZ005_all_manifest_2026-11-06T09-45-58-196Z.json
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');

const root=path.resolve(__dirname,'..');
const manifestPath=process.argv[2]||'比赛资料/传智杯/验收与证据/CZ005_all_manifest_2026-11-06T09-45-58-196Z.json';
const read=p=>fs.readFileSync(path.join(root,p));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const hash=p=>digest(read(p).toString('utf8').replace(/\r\n/g,'\n'));
const exists=p=>fs.existsSync(path.join(root,p));

// Why a file is allowed to differ from the frozen manifest. Anything that
// changed without an entry here is reported as unexplained, which is the point:
// an unexplained drift between evidence and code must be visible.
const EXPLAINED={
 'tools/cz005-tests/live-semantics.test.cjs':
  'E001/E002 evaluator fix: the inline `unclear` list was replaced by the shared insufficient-evidence recogniser.',
 'tools/cz005-tests/helpers/performance-gate.cjs':
  'Product SLO 2026-11-17 frozen into the load gate; previously product_slo was null.',
 'tools/cz005-tests/performance.test.cjs':
  'Emits slo_evaluation beside the raw records so the verifier can recompute the verdict independently.',
 'tools/run_cz005_performance.cjs':
  'Derives product_acceptance from the frozen SLO instead of hard-coding blocked_no_frozen_product_slo.',
 'tools/cz005-unified.cjs':
  'A measured performance attempt is now pass/fail under a frozen SLO, and stays blocked only while none is frozen.',
 'tools/verify_cz005_performance_report.cjs':
  'Recomputes the SLO verdict from the raw per-request records and compares it with the recorded one.',
 'tools/verify_cz005_all.cjs':
  'Checks the unified report against the frozen SLO instead of asserting product_slo is null.',
 '比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json':
  'definition_status updated to reflect that the suite has been executed; case definitions themselves are unchanged.',
};

const manifest=JSON.parse(read(manifestPath));
assert.equal(manifest.record_type,'unified_execution_manifest');
const frozen=manifest.source_sha256;
assert.ok(frozen&&Object.keys(frozen).length,'Manifest carries no source hashes');

const unchanged=[],changed=[],missing=[];
for(const [file,expected] of Object.entries(frozen)){
 if(!exists(file)){missing.push({file,frozen_sha256:expected});continue;}
 const current=hash(file);
 if(current===expected){unchanged.push(file);continue;}
 changed.push({file,frozen_sha256:expected,current_sha256:current,
  explained:Object.hasOwn(EXPLAINED,file),reason:EXPLAINED[file]||null});
}

// New files that did not exist when the manifest was frozen. They cannot
// invalidate the frozen run, but a reader should know the tree grew.
const tracked=execFileSync('git',['ls-files','-z','--','SkyAsk/server','tools','比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json'],
 {cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
const added=tracked.filter(f=>!Object.hasOwn(frozen,f)&&/^tools\/cz005-tests\//.test(f));

const unexplained=changed.filter(c=>!c.explained);
const result={
 record_type:'version_alignment_audit',
 audited_at:new Date().toISOString(),
 frozen_manifest:{path:manifestPath,sha256:digest(read(manifestPath)),run_id:manifest.run_id,
  source_base_commit:manifest.source_base_commit,started_at:manifest.started_at},
 current_head:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
 worktree_dirty:execFileSync('git',['status','--porcelain'],{cwd:root,encoding:'utf8'}).trim().length>0,
 summary:{frozen_files:Object.keys(frozen).length,unchanged:unchanged.length,changed:changed.length,
  missing:missing.length,unexplained_changes:unexplained.length,new_suite_files:added.length},
 changed,missing,new_suite_files:added,
 interpretation:[
  'The frozen run keeps its recorded results. This audit does not re-score anything.',
  'A changed file means later work edited it; the frozen hash still identifies the version that produced the recorded evidence.',
  'Any entry under unexplained_changes must be resolved before the evidence is presented as aligned.',
 ],
};
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
const target='比赛资料/传智杯/验收与证据/版本对齐审计_'+stamp+'.json';
fs.writeFileSync(path.join(root,target),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({audit:target,...result.summary}));
if(unexplained.length){
 console.error('Unexplained source drift:\n'+unexplained.map(c=>' - '+c.file).join('\n'));
 process.exitCode=1;
}
