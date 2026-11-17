"""Read-only evidence audit. Does not run models, tests, or alter historical reports."""
import collections
import datetime
import hashlib
import json
import pathlib
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]
DIR = '比赛资料/传智杯/验收与证据/'
RUN = '2026-11-06T09-45-58-196Z'


def read(name):
    return json.loads((ROOT / name).read_text(encoding='utf-8-sig'))


def sha(name, normalized=False):
    data = (ROOT / name).read_bytes()
    if normalized:
        data = data.decode('utf-8').replace('\r\n', '\n').encode('utf-8')
    return hashlib.sha256(data).hexdigest()


def check_ref(ref):
    row = {'path': ref['path'], 'exists': (ROOT / ref['path']).is_file()}
    if row['exists']:
        row['sha256'] = sha(ref['path'])
        if 'sha256' in ref:
            row['expected_sha256'] = ref['sha256']
            row['hash_matches'] = row['sha256'] == ref['sha256']
    return row


def pointer(document, ptr):
    obj = document
    for token in ptr.lstrip('/').split('/'):
        token = token.replace('~1', '/').replace('~0', '~')
        obj = obj[int(token)] if isinstance(obj, list) else obj[token]
    return obj


def main():
    report_path = DIR + 'CZ005_all_' + RUN + '.json'
    report = read(report_path)
    manifest = read(report['manifest']['path'])
    suite = read(DIR + 'CZ005_七维测试用例_v1.json')
    errors = []
    docs = {}
    refs = {}
    pointers = []
    cases = report['cases']
    attempts = report['attempts']
    for case in cases:
        for ref in case['evidence']:
            refs.setdefault(ref['path'], check_ref(ref))
            try:
                raw = docs.setdefault(ref['path'], read(ref['path']))
                attempt = pointer(raw, ref['json_pointer'])
                passed = attempt['case_id'] == case['case_id'] and attempt['repetition'] == ref['repetition']
                pointers.append({'case_id': case['case_id'], 'repetition': ref['repetition'],
                                 'path': ref['path'], 'json_pointer': ref['json_pointer'], 'matches': passed})
            except (KeyError, IndexError, ValueError, OSError) as exc:
                errors.append({'case_id': case['case_id'], 'error_type': type(exc).__name__})
    dimensions = []
    for dimension in dict.fromkeys(c['dimension'] for c in cases):
        subset = [c for c in cases if c['dimension'] == dimension]
        ids = {c['case_id'] for c in subset}
        rows = [a for a in attempts if a['case_id'] in ids]
        dimensions.append({'dimension': dimension, 'cases': len(subset),
                           'case_statuses': dict(collections.Counter(c['status'] for c in subset)),
                           'phases': dict(collections.Counter(c['phase'] for c in subset)),
                           'required_repetitions': sum(c['required_repetitions'] for c in subset),
                           'recorded_repetitions': len(rows),
                           'attempt_statuses': dict(collections.Counter(a['status'] for a in rows))})
    source_mismatches = []
    for name, expected in manifest['source_sha256'].items():
        current = sha(name, normalized=True) if (ROOT / name).is_file() else None
        if current != expected:
            source_mismatches.append({'path': name, 'expected_sha256': expected, 'current_sha256': current})
    historical = read(DIR + 'CZ005_all_verification_' + RUN + '.json')
    verification_inputs = [check_ref(ref) for ref in historical['inputs']]
    fixes = []
    for title, filename in [
        ('M003 latest user conditions retained', 'CZ010_M003修复后核验_20261106.json'),
        ('F010/M001 deterministic lift calculation', 'CZ010_确定性升力修复核验_20261106.json'),
        ('M001 fifth-turn recall citation guard', 'CZ010_M001第五轮修复核验_20261106.json'),
    ]:
        name = DIR + filename
        document = read(name)
        input_refs = document.get('inputs', [])[:]
        if 'input_report' in document:
            input_refs.append(document['input_report'])
        if 'report' in document:
            input_refs.append({'path': document['report'], 'sha256': document['report_sha256']})
        if 'current_local_regression' in document:
            input_refs.append(document['current_local_regression'])
        fixes.append({'candidate': title, 'verification': check_ref({'path': name}),
                      'referenced_inputs': [check_ref(ref) for ref in input_refs],
                      'historical_checks': document.get('checks'),
                      'historical_passed': document.get('passed'),
                      'limitations': document.get('limitations'),
                      'post_model_run_changes': document.get('post_model_run_changes')})
    recomputed = {'cases': len(cases), 'unique_cases': len({c['case_id'] for c in cases}),
                  'required_repetitions': sum(c['required_repetitions'] for c in cases),
                  'recorded_repetitions': len(attempts),
                  'case_statuses': dict(collections.Counter(c['status'] for c in cases)),
                  'attempt_statuses': dict(collections.Counter(a['status'] for a in attempts))}
    checks = {
        'suite_unique_ids_match': {c['case_id'] for c in suite['cases']} == {c['case_id'] for c in cases},
        'suite_required_repetitions_match': all(next(s for s in suite['cases'] if s['case_id'] == c['case_id'])['repetitions'] == c['required_repetitions'] for c in cases),
        'case_attempt_counts_match': all(len([a for a in attempts if a['case_id'] == c['case_id']]) == c['required_repetitions'] for c in cases),
        'all_evidence_hashes_match': all(r.get('hash_matches', False) for r in refs.values()),
        'all_case_evidence_pointers_match': not errors and all(p['matches'] for p in pointers),
        'current_sources_match_frozen_manifest': not source_mismatches,
        'historical_verification_inputs_unchanged': all(r.get('hash_matches', False) for r in verification_inputs),
    }
    output = {'record_type': 'submission_evidence_read_only_audit',
              'audited_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
              'script_sha256': sha('tools/audit_submission_evidence.py'),
              'head': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
              'worktree_dirty': bool(subprocess.check_output(['git', 'status', '--porcelain'], cwd=ROOT)),
              'historical_source_base_commit': report['source_base_commit'],
              'historical_worktree_dirty': report['worktree_dirty'],
              'report': check_ref({'path': report_path}),
              'manifest': check_ref(report['manifest']),
              'recomputed': recomputed, 'checks': checks, 'dimensions': dimensions,
              'evidence_files': list(refs.values()), 'evidence_pointers': pointers,
              'source_files_checked': len(manifest['source_sha256']),
              'source_hash_basis': 'UTF-8 text, CRLF normalized to LF',
              'source_mismatches': source_mismatches, 'historical_verification_inputs': verification_inputs,
              'candidate_fixes': fixes, 'pointer_errors': errors,
              'limitations': ['Read-only verification; no new product, model, browser, database or deployment test.',
                              'Historical scores remain unchanged. Hash agreement establishes evidence consistency, not domain correctness.',
                              'Concurrent document work may change the worktree dirty flag; HEAD is not the historical execution snapshot.']}
    target = ROOT / (DIR + 'A1_证据核对_20261117.json')
    target.write_text(json.dumps(output, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'output': str(target.relative_to(ROOT)), 'checks': checks,
                      'recomputed': recomputed, 'dimensions': dimensions, 'source_mismatches': source_mismatches}, ensure_ascii=False))


if __name__ == '__main__':
    main()
