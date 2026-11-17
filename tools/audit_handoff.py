"""Scan Git candidates; print locations only, never matched secrets."""
import json, pathlib, re, subprocess
root = pathlib.Path(__file__).resolve().parents[1]
names = subprocess.check_output(['git','ls-files','--cached','--others','--exclude-standard','-z'], cwd=root).decode().split('\0')
rules = {
 'token': r'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{24,}|LTAI[A-Za-z0-9]{16,})',
 'private_key': r'-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----',
 'email': r'[\w.+-]+@(?:qq\.com|163\.com|126\.com|gmail\.com|outlook\.com)',
 'local_user': r'(?:[A-Z]:[/\\]+Users[/\\]+[^/\\\s"\']+|/home/[^/\s"\']+)',
 'credential_url': r'://[^\s/:]+:[^\s/@]+@',
 'credential_assignment': r'(?i)(?:password|api[_-]?key|access[_-]?token|client[_-]?secret)\s*["\']?\s*[:=]\s*["\'][^"\'\s]{8,}["\']',
}
known = set()
for env in (root/'SkyAsk/server/.env', root/'SkyAsk/.env', root/'.env'):
 if env.exists():
  for line in env.read_text(encoding='utf-8-sig').splitlines():
   if '=' in line and not line.lstrip().startswith('#'):
    key, value = line.split('=',1); value=value.strip().strip('"\'')
    if re.search(r'KEY|TOKEN|SECRET|PASSWORD',key,re.I) and len(value)>=8:
     known.add(value)
findings=[]; count=0
for name in sorted(set(filter(None,names))):
 p=root/name
 if not p.is_file(): continue
 count+=1
 content=p.read_bytes().decode('utf-8',errors='replace')
 for n,line in enumerate(content.splitlines(),1):
  kinds=[k for k,v in rules.items() if re.search(v,line)]
  if any(v in line for v in known): kinds.append('local_secret_value')
  if kinds: findings.append({'path':name,'line':n,'kinds':kinds})
print(json.dumps({'files':count,'findings':findings},ensure_ascii=False,indent=2))
