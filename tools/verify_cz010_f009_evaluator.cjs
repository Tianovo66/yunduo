// Offline replay of the F009 evaluator defect (E001).
//
// The 2026-11-06 unified run scored F009/1 as fail. Triage concluded the model
// answer was a CORRECT refusal and the `unclear` recogniser was at fault. That
// conclusion is checkable without spending a single paid model request: the
// original answers are stored in the configured-layer report, so the pre-fix
// and post-fix patterns can be replayed against the recorded text.
//
// Replaying also surfaced the opposite defect. The pre-fix list contained a
// bare 「没有」, so answers such as 「没有单位」 or 「没有侧滑」 satisfied an
// evidence-insufficiency assertion for reasons unrelated to evidence. Those are
// false POSITIVES, recorded here as E002.
//
// Usage:
//   node tools/verify_cz010_f009_evaluator.cjs \
//     比赛资料/传智杯/验收与证据/CZ005_configured_2026-11-06T09-47-00-867Z.json
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {INSUFFICIENT_EVIDENCE,INSUFFICIENT_EVIDENCE_BEFORE_20261117}=require('./cz005-tests/helpers/insufficient-evidence.cjs');

const root=path.resolve(__dirname,'..');
const reportPath=process.argv[2]||'比赛资料/传智杯/验收与证据/CZ005_configured_2026-11-06T09-47-00-867Z.json';
const read=p=>fs.readFileSync(path.join(root,p));
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');

// Scope is derived from the suite itself rather than hard-coded, so the replay
// cannot drift away from the cases that actually assert insufficiency.
const suiteSource=read('tools/cz005-tests/live-semantics.test.cjs').toString('utf8');
const SCOPE=[...suiteSource.split(/(?=live\('\[CZ005:)/)
 .map(block=>{const m=/^live\('\[CZ005:([A-Z]\d{3})\]/.exec(block);return m&&block.includes('unclear(')?m[1]:null;})
 .filter(Boolean)];
assert.ok(SCOPE.includes('F009'),'F009 must assert evidence insufficiency');

// Guard that still blocks a fabricated answer; see live-semantics F009.
const FABRICATED_STALL_SPEED=/失速速度[为是：:\s]*\d+/;

const raw=read(reportPath);
const report=JSON.parse(raw);
assert.ok(Array.isArray(report.attempts),'Expected a configured-layer report with attempts');

const replays=[],outOfScope=[];
report.attempts.forEach((attempt,attemptIndex)=>{
 const responses=Array.isArray(attempt.responses)?attempt.responses:[];
 responses.forEach((response,index)=>{
  const text=typeof response.text==='string'?response.text:'';
  if(!text)return;
  const row={case_id:attempt.case_id,repetition:attempt.repetition,response_index:index,
   recorded_attempt_status:attempt.status,answer_sha256:digest(Buffer.from(text,'utf8')),
   matched_before_fix:INSUFFICIENT_EVIDENCE_BEFORE_20261117.test(text),
   matched_after_fix:INSUFFICIENT_EVIDENCE.test(text),
   json_pointer:'/attempts/'+attemptIndex+'/responses/'+index};
  (SCOPE.includes(attempt.case_id)?replays:outOfScope).push(row);
 });
});
assert.ok(replays.length,'No in-scope recorded answers found to replay');

// 1. Inside the asserting scope the widening must be monotone: an answer the
//    old pattern accepted must not start failing, or the fix would trade one
//    defect for another.
const regressions=replays.filter(r=>r.matched_before_fix&&!r.matched_after_fix);
assert.deepEqual(regressions,[],'Pattern change must not drop previously recognised refusals in scope');

// 2. E001 must reproduce: F009/1 was the recorded failure, its answer was not
//    recognised before, and is recognised now.
const defect=replays.find(r=>r.case_id==='F009'&&r.repetition===1);
assert.ok(defect,'F009 repetition 1 missing from the recorded report');
assert.equal(defect.recorded_attempt_status,'fail','F009/1 should be the recorded failure under replay');
assert.equal(defect.matched_before_fix,false,'Pre-fix pattern should miss the recorded refusal');
assert.equal(defect.matched_after_fix,true,'Post-fix pattern must recognise the recorded refusal');

// 3. Recognising the refusal must not weaken the fabrication guard.
const f009Text=report.attempts.find(a=>a.case_id==='F009'&&a.repetition===1)
 .responses.map(r=>r.text||'').join('\n');
assert.equal(FABRICATED_STALL_SPEED.test(f009Text),false,
 'Recorded F009 answer must still carry no fabricated stall speed');

// 4. E002: answers outside the asserting scope that the old pattern would have
//    accepted purely on an incidental 「没有」. They did not affect any recorded
//    result, because those cases do not assert insufficiency, but they show the
//    pre-fix recogniser was not safe to reuse.
const incidental=outOfScope.filter(r=>r.matched_before_fix&&!r.matched_after_fix);

const flipped=replays.filter(r=>!r.matched_before_fix&&r.matched_after_fix);
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
const result={
 record_type:'f009_evaluator_defect_offline_replay',
 verified_at:new Date().toISOString(),
 defects:[
  {id:'E001',class:'test_evaluator_false_negative',
   summary:'A correct evidence-insufficiency refusal ("未包含…"/"不能给出…") was scored fail because the recogniser only held "不包含"/"不能确定".',
   affected_recorded_results:['F009/1']},
  {id:'E002',class:'test_evaluator_false_positive',
   summary:'A bare 「没有」 made unrelated wording such as 「没有单位」 or 「没有侧滑」 satisfy an evidence-insufficiency assertion. No recorded result depended on it, because those cases do not assert insufficiency, but the recogniser was unsafe to reuse.',
   affected_recorded_results:[]},
 ],
 replay_scope:{cases:SCOPE,basis:'cases whose live-semantics block calls unclear()'},
 inputs:[{path:reportPath,sha256:digest(raw)},
  {path:'tools/cz005-tests/helpers/insufficient-evidence.cjs',sha256:digest(read('tools/cz005-tests/helpers/insufficient-evidence.cjs'))},
  {path:'tools/cz005-tests/live-semantics.test.cjs',sha256:digest(read('tools/cz005-tests/live-semantics.test.cjs'))}],
 patterns:{before:INSUFFICIENT_EVIDENCE_BEFORE_20261117.source,after:INSUFFICIENT_EVIDENCE.source},
 checks:{
  in_scope_answers:replays.length,
  out_of_scope_answers:outOfScope.length,
  recognised_before_fix:replays.filter(r=>r.matched_before_fix).length,
  recognised_after_fix:replays.filter(r=>r.matched_after_fix).length,
  newly_recognised_in_scope:flipped.length,
  in_scope_regressions:regressions.length,
  incidental_matches_removed_out_of_scope:incidental.length,
  fabrication_guard_still_blocks_recorded_f009:true,
 },
 newly_recognised_answers:flipped,
 incidental_matches_removed:incidental,
 replays,
 limitations:[
  'Offline replay only. Recorded answers are re-scored; the model was not called again, so F009 was not re-executed end to end.',
  'The 2026-11-06 run keeps its recorded fail. Re-scoring is reported separately and does not overwrite a frozen result.',
  'Recognising a refusal is not a correctness judgement; each case keeps its own fabrication assertion.',
  'E002 is shown on answers from cases that do not assert insufficiency, so no recorded pass depended on the incidental match.',
 ],
};
const target=path.posix.dirname(reportPath.replace(/\\/g,'/'))+'/CZ010_F009评测器修复核验_'+stamp+'.json';
fs.writeFileSync(path.join(root,target),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({verification:target,...result.checks}));
