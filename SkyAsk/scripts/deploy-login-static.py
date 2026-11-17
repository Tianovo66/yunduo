"""ECS: apply reviewed login UX frontend fix without restarting backend."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import tarfile
import time
import urllib.request

incoming = Path('/root/flyask-login-20261018')
root = Path('/opt/skyask')
live = root / 'dist'
stamp = time.strftime('%Y%m%d%H%M%S', time.gmtime())
stage = root / 'releases' / ('login-static-' + stamp)
backup = root / 'backups' / ('login-static-' + stamp)
manifest = json.loads((incoming / 'manifest.json').read_text())
digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
assert digest(live / 'index.html') == manifest['before_html_sha'], 'Frontend changed since review'
stage.mkdir(parents=True)
backup.mkdir(parents=True, mode=0o700)
with tarfile.open(incoming / 'release.tar.gz') as tar:
    for member in tar.getmembers():
        assert member.isfile() and '..' not in Path(member.name).parts and not member.name.startswith('/')
        p = stage / member.name
        p.parent.mkdir(parents=True, exist_ok=True)
        with tar.extractfile(member) as src, p.open('wb') as dst:
            shutil.copyfileobj(src, dst)
for rel, sha in manifest['files'].items():
    assert digest(stage / rel) == sha
    existing = live / rel
    assert existing.resolve().is_relative_to(live.resolve())
    if existing.exists():
        p = backup / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(existing, p)
try:
    for rel in manifest['files']:
        if rel == 'index.html':
            continue
        p = live / rel
        p.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
        shutil.copy2(stage / rel, p)
        p.chmod(0o644)
    temp = live / 'index.html.login-next'
    shutil.copy2(stage / 'index.html', temp)
    temp.chmod(0o644)
    os.replace(temp, live / 'index.html')
    with urllib.request.urlopen('http://127.0.0.1:8080/', timeout=10) as res:
        assert hashlib.sha256(res.read()).hexdigest() == manifest['files']['index.html']
    with urllib.request.urlopen('http://127.0.0.1:8080/api/health', timeout=10) as res:
        assert res.status == 200
    print(json.dumps({'deployed': True, 'backup': str(backup), 'stage': str(stage), 'html_sha': digest(live / 'index.html'), 'backend_restarted': False}))
except Exception:
    shutil.copytree(backup, live, dirs_exist_ok=True)
    raise
