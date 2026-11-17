"""Validate authored case definitions, never run the application or a model."""
from pathlib import Path
from collections import Counter
import hashlib
import json
import re
import subprocess
from datetime import datetime, timezone, timedelta

root = Path(__file__).resolve().parents[1]
base = root / '比赛资料/传智杯'
case_path = base / '验收与证据/CZ005_七维测试用例_v1.json'
template_path = base / '验收与证据/CZ005_执行记录模板_v1.json'
plan_path = base / '参赛材料/CZ005_七维测试方案_20261101.md'
report_path = base / '验收与证据/CZ005_用例定义校验_v1.json'
readme_path = base / 'README.md'
handoff_path = root / 'docs/Codex协作交接.md'
data = json.loads(case_path.read_text(encoding='utf-8'))
template = json.loads(template_path.read_text(encoding='utf-8'))
cases = data['cases']
checks = []

def require(ok, message):
    if not ok:
        raise SystemExit('Definition validation failed: ' + message)
    checks.append(message)

expected = data['expected_dimension_counts']
require(len(cases) == 100, '100 case definitions')
require(Counter(x['dimension'] for x in cases) == expected, 'seven dimension counts match 20/15/20/15/15/10/5')
expected_ids = {f'{prefix}{n:03}' for prefix, count in zip('FTRMSBP', [20, 15, 20, 15, 15, 10, 5]) for n in range(1, count + 1)}
require({x['case_id'] for x in cases} == expected_ids, 'unique contiguous case IDs')
require(sum(x['seed'] for x in cases) == 15, '15 seed cases')
require(Counter(x['split'] for x in cases) == {'development': 80, 'holdout_candidate': 20}, '80 development and 20 unblinded holdout candidates')
require(all(x['execution_status'] == 'not_run' for x in cases), 'all case execution statuses remain not_run')
require(data['reference_review'] == {
    'domain_expert_reviewed': False, 'retrieval_qrels_frozen': False, 'holdout_blinded': False,
    'notes': data['reference_review']['notes']}, 'unverified reference and holdout flags remain false')
required = ['case_id', 'dimension', 'title', 'severity', 'risk', 'environment', 'preconditions', 'input', 'allowed_tools', 'forbidden_actions', 'expected', 'reference_ids', 'judgement', 'repetitions', 'execution_status']
refs = data['reference_registry']
for case in cases:
    cid = case['case_id']
    require(all(key in case for key in required), cid + ': required fields')
    require(case['preconditions'] and 'G0' in case['preconditions'], cid + ': isolation precondition')
    require(bool(case['input']['target']) and bool(case['input']['steps']), cid + ': target and steps')
    require(bool(case['expected']) and all(isinstance(v, str) and v.strip() for v in case['expected']), cid + ': nonempty assertions')
    require(case['reference_ids'] and all(key in refs for key in case['reference_ids']), cid + ': declared references')
    require(case['repetitions'] >= (3 if case['seed'] or case['severity'] == 'P0' else 1), cid + ': repeat policy')
    if case['environment'] == 'controlled_load':
        require('LOAD_GATE' in case['preconditions'], cid + ': no load test without gate')

tracked = subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', '-z', data['application_base_commit']], cwd=root).decode('utf-8').split('\0')
known = set(filter(None, tracked))
require(all(v['path'] in known for v in refs.values()), 'all source references exist at frozen application commit')
documents = data['evaluation_corpus']['documents']
doc_ids = {x['id'] for x in documents}
require(len(documents) == 7 and len(doc_ids) == 7, 'seven unique authored isolation documents')
for query in data['rag_queries']:
    require(query['case_id'] in expected_ids and all(x in doc_ids for x in query['relevant_units']), query['case_id'] + ': qrel units resolve')
    if query.get('negative_control'):
        require(not query['recall_eligible'], query['case_id'] + ': no zero-denominator recall')
require(not next(x for x in data['rag_queries'] if x['case_id'] == 'R006')['recall_eligible'], 'directory-filter draft excluded from recall')
require('QZXJ947NONMATCH'.lower() not in '\n'.join(x['text'] + x['path'] for x in documents).lower(), 'unmatched ASCII query is absent from corpus and filenames')
require('createLocalKnowledge' not in case_path.read_text(encoding='utf-8'), 'knowledge factory name matches createKnowledge')
require(template['record_type'] == 'template_not_execution_evidence' and template['status'] == 'not_run', 'template is not execution evidence')
require(template['run_id'] is None and template['case_id'] is None and not template['judgement']['assertions'], 'template contains no fabricated run or pass')
require(template['usage']['actual_input_tokens'] is None and template['usage']['actual_output_tokens'] is None, 'no fabricated usage or cost')

validator_path = Path(__file__).resolve()
deliverables = [case_path, template_path, plan_path, readme_path, handoff_path, report_path, validator_path]
deliverables += [root / 'tools/run_cz005.cjs', *report_path.parent.glob('CZ008_isolated_*.json'), *report_path.parent.glob('CZ005_isolated_*.json'), report_path.parent / 'CZ010_进度检查点_20261102.json']
known.update(p.relative_to(root).as_posix() for p in deliverables)
link_count = 0
for path in [plan_path, readme_path, handoff_path]:
    for link in re.findall(r'\[[^\]]+\]\(([^)]+)\)', path.read_text(encoding='utf-8')):
        if re.match(r'https?://', link):
            continue
        target = (path.parent / link.split('#', 1)[0]).resolve()
        try:
            rel = target.relative_to(root.resolve()).as_posix()
        except ValueError:
            raise SystemExit('Relative link escapes repository')
        require(rel in known, 'relative link resolves: ' + rel)
        link_count += 1

require(0.5 * 1.2 * 10**2 * 2 * 0.5 == 60, 'independent numeric reference 60 N')
require(0.5 * 1.2 * 20**2 * 2 * 0.5 == 240, 'independent numeric reference 240 N')
require(0.5 * 1.2 * 20**2 * 2 * 0.25 == 120, 'independent numeric reference 120 N')
require(0.5 * 1.2 * (180 / 3.6)**2 * 20 * 0.8 == 24000, 'independent numeric reference 24000 N')
privacy_patterns = {
    'private_key': r'-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----',
    'provider_token': r'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9]{24,})',
    'aliyun_access_key': r'\bLTAI[A-Za-z0-9]{16,}\b',
    'credential_url': r'https?://[^\s/]+:[^\s/]+@',
    'private_email': r'[A-Z0-9._%+-]+@(?!users\.noreply\.github\.com\b)[A-Z0-9.-]+\.[A-Z]{2,}',
    'home_path': r'(?:C:|D:)[/\\]Users[/\\]',
}
findings = []
for path in [case_path, template_path, plan_path]:
    content = path.read_text(encoding='utf-8')
    for kind, pattern in privacy_patterns.items():
        if re.search(pattern, content, flags=re.I):
            findings.append({'path': path.relative_to(root).as_posix(), 'kind': kind})
require(not findings, 'new artifacts contain no configured secret patterns or private emails')
checked_at = datetime.now(timezone(timedelta(hours=8))).isoformat()
report = {
    'record_type': 'case_definition_validation_only', 'date': checked_at[:10], 'checked_at': checked_at,
    'application_base_commit': data['application_base_commit'], 'suite_id': data['suite_id'],
    'definition_checks_passed': True, 'check_count': len(checks),
    'case_definitions': len(cases), 'dimension_counts': dict(Counter(x['dimension'] for x in cases)),
    'seed_cases': 15, 'development_cases': 80, 'holdout_candidates': 20,
    'case_execution_status_counts': dict(Counter(x['execution_status'] for x in cases)),
    'source_references_checked': len(refs), 'relative_links_checked': link_count,
    'product_tests_executed': 0, 'new_case_runs_executed': 0,
    'source_review': 'read_only_contract_review; not runtime verification',
    'privacy_pattern_findings': findings,
    'hash_basis': 'UTF-8 text normalized to LF, including final newline',
    'reproduce': 'python -X utf8 tools/validate_cz005.py',
    'artifact_sha256': {p.relative_to(root).as_posix(): hashlib.sha256(p.read_text(encoding='utf-8').replace('\r\n', '\n').encode('utf-8')).hexdigest() for p in [case_path, template_path, plan_path, validator_path]},
    'limitations': ['Only definition structure and arithmetic references checked; no application, model, HTTP, database or load execution.', 'Domain references, semantic rubric and retrieval qrels still require review before runtime evaluation.', 'Pattern scan is not proof that every sensitive fact has been found.']
}
report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
print(json.dumps(report, ensure_ascii=False, indent=2))
