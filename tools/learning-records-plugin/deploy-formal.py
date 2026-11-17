"""Run on ECS after extracting formal-release.tar.gz under a staging directory."""
from pathlib import Path
import hashlib
import json
import os
import shutil
import subprocess
import time
import urllib.request

stage = Path(__file__).resolve().parent
manifest = json.loads((stage / 'manifest.json').read_text())
app = Path('/opt/skyask')
for rel, expected in manifest['existing_hashes'].items():
    assert hashlib.sha256((app / rel).read_bytes()).hexdigest() == expected, 'Server changed: ' + rel
stamp = time.strftime('%Y%m%d%H%M%S', time.gmtime())
backup = Path('/opt/flyask-plugins/backups') / ('formal-' + stamp)
backup.mkdir(parents=True)
link = Path('/opt/flyask-plugins/current-learning-records')
old_link = os.readlink(link)
release = Path('/opt/flyask-plugins/releases') / ('learning-records-v2-' + stamp)
shutil.copytree(stage / 'plugin', release)
files = manifest['server_files']
for rel in files:
    source = app / rel
    if source.exists():
        dest = backup / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, dest)
shutil.copy2(app / 'dist/index.html', backup / 'index.html')
(backup / 'previous-plugin-link.txt').write_text(old_link)
def switch(target):
    pending = link.with_name('next-learning-records')
    if pending.is_symlink(): pending.unlink()
    pending.symlink_to(target)
    os.replace(pending, link)
def restart():
    subprocess.run(['systemctl', 'restart', 'flyask-learning-records-plugin', 'skyask'], check=True)
try:
    for rel in files:
        dest = app / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(stage / 'app' / rel, dest)
    # Keep old hashed assets for already-open browser sessions; publish HTML last.
    shutil.copytree(stage / 'dist', app / 'dist', dirs_exist_ok=True, ignore=shutil.ignore_patterns('index.html'))
    switch(release)
    restart()
    for attempt in range(30):
        try:
            with urllib.request.urlopen('http://127.0.0.1:3471/health', timeout=2) as response:
                assert json.load(response)['version'] == '2.0.0'
            with urllib.request.urlopen('http://127.0.0.1:8080/api/health', timeout=2) as response:
                assert response.status == 200
            break
        except Exception:
            if attempt == 29: raise
            time.sleep(.5)
    pending = app / 'dist/index.next.html'
    shutil.copy2(stage / 'dist/index.html', pending)
    os.replace(pending, app / 'dist/index.html')
    subprocess.run(['/usr/bin/node', str(stage / 'verify-formal.cjs')], check=True)
except Exception:
    for rel in files:
        original = backup / rel
        if original.exists(): shutil.copy2(original, app / rel)
        elif (app / rel).exists(): (app / rel).unlink()
    shutil.copy2(backup / 'index.html', app / 'dist/index.html')
    switch(old_link)
    restart()
    raise
print(json.dumps({'deployed': True, 'backup': str(backup), 'release': str(release)}))
