"""Audit candidate Git files without printing secret values. No files uploaded."""
import json, pathlib, re, subprocess
root = pathlib.Path(__file__).resolve().parents[1]
files = subprocess.check_output(['git', 'ls-files', '--others', '--exclude-standard', '-z'], cwd=root).decode().split('\0')
patterns = {
    'private_key': re.compile(r'-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----'),
    'provider_token': re.compile(r'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9]{24,})'),
    'aliyun_access_key': re.compile(r'\bLTAI[A-Za-z0-9]{16,}\b'),
}
rows, findings = [], []
for name in filter(None, files):
    p = root / name
    size = p.stat().st_size
    rows.append((name, size))
    if size > 10 * 1024 * 1024:
        findings.append({'path': name, 'kind': 'over_10MB'})
    if size < 10 * 1024 * 1024:
        content = p.read_bytes().decode('utf-8', errors='replace')
        for kind, pattern in patterns.items():
            if pattern.search(content):
                findings.append({'path': name, 'kind': kind})
report = {'files': len(rows), 'bytes': sum(s for _, s in rows), 'largest': sorted(rows, key=lambda r:r[1], reverse=True)[:15], 'findings': findings, 'limitations': 'Pattern scan only; not proof that every document is safe to share.'}
print(json.dumps(report, ensure_ascii=False, indent=2))
