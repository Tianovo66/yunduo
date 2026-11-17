// Verify completed attempts recovered from an interrupted batch plus its continuation.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const [recoveredPath, continuationPath, outputPath] = process.argv.slice(2);
assert.ok(recoveredPath && continuationPath && outputPath, 'Provide recovery, final continuation, and new output paths');
const read = p => fs.readFileSync(path.resolve(root, p));
const digest = b => crypto.createHash('sha256').update(b).digest('hex');
const recovered = JSON.parse(read(recoveredPath));
const continuation = JSON.parse(read(continuationPath));
const definitions = JSON.parse(read('比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json'));
assert.equal(recovered.record_type, 'recovered_completed_attempts');
assert.equal(recovered.interrupted_batch, true);
assert.equal(digest(read(recovered.origin_checkpoint)), recovered.origin_checkpoint_sha256);
const original = JSON.parse(read(recovered.origin_checkpoint));
assert.deepEqual(recovered.attempts, original.attempts);
assert.deepEqual(recovered.source_sha256, original.source_sha256);
assert.equal(recovered.source_base_commit, original.source_base_commit);
assert.deepEqual(recovered.source_files_changed_since_checkpoint, []);
assert.deepEqual(original.infrastructure_errors, []);
assert.equal(continuation.record_type, 'configured_model_case_execution');
assert.ok(continuation.finished_at);
assert.deepEqual(continuation.infrastructure_errors, []);
assert.deepEqual(continuation.source_files_changed_during_run, []);
assert.deepEqual(recovered.source_sha256, continuation.source_sha256);
assert.equal(recovered.source_base_commit, continuation.source_base_commit);
const changed = Object.keys(continuation.source_sha256).filter(p => digest(read(p).toString('utf8').replace(/\r\n/g, '\n')) !== continuation.source_sha256[p]);
assert.deepEqual(changed, [], 'Current source must match both runs');
const ids = ['F004', 'F007', 'F010', 'M001', 'M002', 'M015'];
assert.deepEqual([...new Set(recovered.attempts.map(a => a.case_id))], ['F004']);
assert.deepEqual([...new Set(continuation.attempts.map(a => a.case_id))], ids.slice(1));
const attempts = [...recovered.attempts, ...continuation.attempts];
const cases = ids.map(id => {
  const expected = definitions.cases.find(c => c.case_id === id).repetitions;
  const rows = attempts.filter(a => a.case_id === id);
  assert.deepEqual(rows.map(a => a.repetition), Array.from({length: expected}, (_, i) => i + 1));
  for (const row of rows) {
    assert.ok(['pass', 'fail'].includes(row.status));
    assert.ok(row.model_audits.length > 0);
    for (const audit of row.model_audits) {
      assert.equal(audit.provider, 'configured_cloud_agent_direct_model');
      assert.ok(audit.calls.length > 0);
      assert.ok(audit.calls.every(c => c.status !== 'pending'));
    }
  }
  return {case_id: id, required_repetitions: expected, passed: rows.filter(a => a.status === 'pass').length,
    failed: rows.filter(a => a.status === 'fail').length, status: rows.every(a => a.status === 'pass') ? 'pass' : 'fail'};
});
assert.equal(attempts.length, 12);
assert.equal(continuation.summary.attempts, continuation.attempts.length);
assert.equal(continuation.summary.passed_attempts, continuation.attempts.filter(a => a.status === 'pass').length);
assert.equal(continuation.summary.failed_attempts, continuation.attempts.filter(a => a.status === 'fail').length);
assert.equal(continuation.summary.cases, 5);
assert.equal(continuation.summary.real_model_calls, continuation.attempts.flatMap(a => a.model_audits).reduce((n, a) => n + a.calls.length, 0));
const calls = attempts.flatMap(a => a.model_audits.flatMap(m => m.calls));
const report = {
  record_type: 'context_fix_six_case_rerun_verification', verified_at: new Date().toISOString(),
  inputs: [recoveredPath, continuationPath].map(p => ({path: p, sha256: digest(read(p))})),
  source_base_commit: continuation.source_base_commit, source_sha256: continuation.source_sha256,
  summary: {cases: cases.length, attempts: attempts.length, passed_attempts: attempts.filter(a => a.status === 'pass').length,
    failed_attempts: attempts.filter(a => a.status === 'fail').length, passed_cases: cases.filter(c => c.status === 'pass').length,
    failed_cases: cases.filter(c => c.status === 'fail').length, recorded_model_calls: calls.length},
  cases, failures: attempts.filter(a => a.status === 'fail').map(a => ({case_id: a.case_id, repetition: a.repetition,
    error_code: a.error_code, error_message: a.error_message})),
  checks: {definition_repetitions_match: true, source_matches_both_runs_and_current_files: true,
    recorded_infrastructure_errors: 0, duplicate_case_repetitions: 0},
  limitations: ['An interrupted original batch is not a finished run; only its fully recorded F004 attempts are recovered.',
    'Unrecorded in-flight calls before interruption are not counted as completed results or zero cost.',
    'Passing executable assertions does not establish independent expert review or production acceptance.']
};
fs.writeFileSync(path.resolve(root, outputPath), JSON.stringify(report, null, 2) + '\n', {flag: 'wx'});
console.log(JSON.stringify(report.summary));
