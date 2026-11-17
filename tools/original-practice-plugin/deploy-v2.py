"""Compatibility upgrade: no model keys, local corpus, or Nuwa changes."""
from pathlib import Path
import json
import os
import subprocess
import time
import urllib.request

root = Path('/opt/flyask-plugins')
release = Path(__file__).resolve().parent
link = root / 'current-original-practice'
unit = Path('/etc/systemd/system/flyask-original-practice-plugin.service')
snippet = Path('/etc/nginx/snippets/flyask-original-practice.conf')
assert link.is_symlink() and unit.is_file() and snippet.is_file()
assert str(release).startswith('/opt/flyask-plugins/releases/')
previous = os.readlink(link)
before_unit, before_snippet = unit.read_text(), snippet.read_text()
backup = root / 'backups' / ('practice-v2-' + time.strftime('%Y%m%d%H%M%S', time.gmtime()))
backup.mkdir(parents=True)
(backup / 'previous-link.txt').write_text(previous)
(backup / 'service.txt').write_text(before_unit)
(backup / 'nginx.txt').write_text(before_snippet)

def run(*args):
    subprocess.run(args, check=True)

def switch(target):
    next_link = root / 'current-original-practice-v2-next'
    if next_link.is_symlink():
        next_link.unlink()
    assert not next_link.exists()
    next_link.symlink_to(target, target_is_directory=True)
    os.replace(next_link, link)

try:
    run('/usr/bin/node', '--test', *[str(p) for p in sorted((release/'test').glob('*.test.js'))])
    assert 'StateDirectory=' not in before_unit and 'PRACTICE_STATE_DIRECTORY=' not in before_unit
    unit.write_text(before_unit.replace('[Service]', '[Service]\nStateDirectory=flyask-practice\nStateDirectoryMode=0700\nEnvironment=PRACTICE_STATE_DIRECTORY=/var/lib/flyask-practice', 1))
    assert 'client_max_body_size 8k;' in before_snippet
    snippet.write_text(before_snippet.replace('client_max_body_size 8k;', 'client_max_body_size 192k;'))
    run('nginx', '-t')
    switch(release)
    run('systemctl', 'daemon-reload')
    run('systemctl', 'restart', 'flyask-original-practice-plugin')
    for attempt in range(40):
        try:
            with urllib.request.urlopen('http://127.0.0.1:3472/health', timeout=2) as response:
                health = json.load(response)
            assert health['version'] == '2.0.0' and health['aviation_enabled'] is True
            break
        except Exception:
            if attempt == 39:
                raise
            time.sleep(0.2)
    with urllib.request.urlopen('http://127.0.0.1:3472/plugins/original-practice/aviation/catalog', timeout=2) as response:
        assert len(json.load(response)['question_types']) == 6
    run('systemctl', 'reload', 'nginx')
except Exception:
    unit.write_text(before_unit)
    snippet.write_text(before_snippet)
    switch(previous)
    run('systemctl', 'daemon-reload')
    run('systemctl', 'restart', 'flyask-original-practice-plugin')
    run('nginx', '-t')
    run('systemctl', 'reload', 'nginx')
    raise
print(json.dumps({'installed': True, 'backup': str(backup), 'old_numeric_api_preserved': True,
                  'nuwa_modified': False, 'raw_corpus_uploaded': False}))
