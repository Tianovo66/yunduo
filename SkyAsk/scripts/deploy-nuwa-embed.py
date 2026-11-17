"""ECS-only, reviewed static release plus one CSP allowlist change.

No environment, database, dependencies, Nginx or platform permissions changes.
"""
from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import time
import urllib.request

APP = Path('/opt/skyask')
INCOMING = Path('/root/flyask-embed-20261018')
manifest = json.loads((INCOMING / 'deploy-manifest.json').read_text())
stamp = time.strftime('%Y%m%d%H%M%S', time.gmtime())
stage = APP / 'releases' / ('nuwa-embed-' + stamp)
backup = APP / 'backups' / ('nuwa-embed-' + stamp)
live_server = APP / 'server/index.js'
live_html = APP / 'dist/index.html'

def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

assert digest(live_server) == manifest['before_server_sha'], 'Live server drift; stop before changing it'
assert digest(live_html) == manifest['before_html_sha'], 'Live frontend drift; stop before changing it'
assert not stage.exists() and not backup.exists()
stage.mkdir(parents=True, mode=0o755)
with tarfile.open(INCOMING / 'embed-release.tar.gz') as tar:
    for member in tar.getmembers():
        assert member.isfile() and not member.name.startswith('/') and '..' not in Path(member.name).parts
        target = stage / member.name
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
        with tar.extractfile(member) as src, target.open('wb') as dst:
            shutil.copyfileobj(src, dst)
        target.chmod(0o644)
for rel, expected in manifest['files'].items():
    assert digest(stage / rel) == expected, 'Uploaded file hash mismatch'
subprocess.run(['node', '--check', str(stage / 'server/index.js')], check=True)
backup.mkdir(parents=True, mode=0o700)
shutil.copy2(live_server, backup / 'index.js')
shutil.copytree(APP / 'dist', backup / 'dist')
original_stat = live_server.stat()

def install_server(source):
    temp = live_server.with_name('index.js.embed-next')
    shutil.copy2(source, temp)
    os.chown(temp, original_stat.st_uid, original_stat.st_gid)
    os.replace(temp, live_server)

def health():
    for _ in range(20):
        try:
            with urllib.request.urlopen('http://127.0.0.1:8080/api/health', timeout=2) as res:
                if res.status == 200:
                    return
        except Exception:
            time.sleep(0.5)
    raise RuntimeError('Backend health check failed')

switched = False
try:
    install_server(stage / 'server/index.js')
    switched = True
    subprocess.run(['systemctl', 'restart', 'skyask'], check=True)
    health()
    for p in (stage / 'dist').rglob('*'):
        if p.is_file() and p.name != 'index.html':
            dest = APP / 'dist' / p.relative_to(stage / 'dist')
            dest.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
            shutil.copy2(p, dest)
            dest.chmod(0o644)
    html_next = live_html.with_name('index.html.embed-next')
    shutil.copy2(stage / 'dist/index.html', html_next)
    html_next.chmod(0o644)
    os.replace(html_next, live_html)
    with urllib.request.urlopen('https://flyaskagent.cn/', timeout=15) as res:
        assert res.status == 200
        assert "frame-src 'self' https://agent.nuwax.com" in res.headers.get('Content-Security-Policy', '')
        assert hashlib.sha256(res.read()).hexdigest() == manifest['files']['dist/index.html']
    subprocess.run(['nginx', '-t'], check=True)
    result = {'deployed': True, 'backup': str(backup), 'stage': str(stage),
              'html_sha': digest(live_html), 'server_sha': digest(live_server),
              'database_changed': False, 'environment_changed': False}
    (INCOMING / 'result.json').write_text(json.dumps(result, indent=2))
    print(json.dumps(result))
except Exception:
    if switched:
        install_server(backup / 'index.js')
        shutil.copytree(backup / 'dist', APP / 'dist', dirs_exist_ok=True)
        subprocess.run(['systemctl', 'restart', 'skyask'], check=True)
        health()
    print('ROLLED_BACK: old server entry and frontend restored; extra hashed assets retained')
    raise
