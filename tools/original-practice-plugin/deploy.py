"""Deploy independent practice plugin and upgraded records schema; preserve sites."""
from pathlib import Path
import json
import os
import secrets
import subprocess
import time
import urllib.request

ROOT = Path('/opt/flyask-plugins')
practice = ROOT / 'releases/20261011-original-practice-v1/original-practice-plugin'
records = ROOT / 'releases/20261011-learning-records-v11/learning-records-plugin'
for component in [practice, records]:
    assert (component / 'src/server.js').is_file()
    subprocess.run(['/usr/bin/node', '--check', str(component / 'src/server.js')], check=True)

stamp = time.strftime('%Y%m%d%H%M%S', time.gmtime())
backup = ROOT / 'backups' / ('plugins-' + stamp)
backup.mkdir(parents=True)
key = Path('/etc/flyask-original-practice.key')
if not key.exists():
    fd = os.open(key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as output:
        output.write(secrets.token_hex(32))
assert key.stat().st_mode & 0o077 == 0, 'Practice key must be private'
unit = Path('/etc/systemd/system/flyask-original-practice-plugin.service')
previous_unit = unit.read_text() if unit.exists() else None
unit.write_text('''[Unit]
Description=FlyAsk original teaching practice and grading plugin
After=network.target

[Service]
Type=simple
DynamicUser=yes
WorkingDirectory=/opt/flyask-plugins/current-original-practice
ExecStart=/usr/bin/node /opt/flyask-plugins/current-original-practice/src/server.js
LoadCredential=practice-key:/etc/flyask-original-practice.key
Environment=PLUGIN_PUBLIC_BASE=https://flyaskagent.cn
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
MemoryMax=128M
TasksMax=32
UMask=0077

[Install]
WantedBy=multi-user.target
''')

def run(*args):
    subprocess.run(args, check=True)

links = {}
for name, target in [('current-original-practice', practice), ('current-learning-records', records)]:
    link = ROOT / name
    assert not link.exists() or link.is_symlink()
    links[link] = os.readlink(link) if link.is_symlink() else None
    temporary = ROOT / (name + '-next')
    if temporary.is_symlink():
        temporary.unlink()
    temporary.symlink_to(target, target_is_directory=True)
    os.replace(temporary, link)

sites = [Path('/etc/nginx/sites-available/skyask'), Path('/etc/nginx/sites-available/flyask-domain')]
before = {site: site.read_text() for site in sites}
snippet = Path('/etc/nginx/snippets/flyask-original-practice.conf')
previous_snippet = snippet.read_text() if snippet.exists() else None
try:
    run('systemctl', 'daemon-reload')
    run('systemctl', 'restart', 'flyask-original-practice-plugin', 'flyask-learning-records-plugin')
    for port, name in [(3472, 'flyask-original-practice-plugin'), (3471, 'flyask-learning-records-plugin')]:
        for attempt in range(30):
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=2) as response:
                    assert json.load(response)['name'] == name
                break
            except Exception:
                if attempt == 29:
                    raise
                time.sleep(0.2)
    snippet.write_text('''location ^~ /plugins/original-practice/ {
    if ($scheme != https) { return 426; }
    client_max_body_size 8k;
    limit_req zone=flyask_mcp_requests burst=20 nodelay;
    limit_req_status 429;
    limit_conn flyask_mcp_connections 10;
    access_log off;
    proxy_pass http://127.0.0.1:3472;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 12s;
}
''')
    include = '    include /etc/nginx/snippets/flyask-original-practice.conf;'
    marker = '    include /etc/nginx/snippets/flyask-learning-records.conf;'
    for site, original in before.items():
        (backup / site.name).write_text(original)
        if include not in original:
            assert original.count(marker) == 1
            site.write_text(original.replace(marker, marker + '\n' + include))
    run('nginx', '-t')
    run('systemctl', 'reload', 'nginx')
    run('systemctl', 'enable', 'flyask-original-practice-plugin')
except Exception:
    for site, original in before.items():
        site.write_text(original)
    if previous_snippet is None:
        snippet.unlink(missing_ok=True)
    else:
        snippet.write_text(previous_snippet)
    for link, target in links.items():
        link.unlink(missing_ok=True)
        if target:
            link.symlink_to(target, target_is_directory=True)
    if previous_unit is None:
        run('systemctl', 'stop', 'flyask-original-practice-plugin')
        unit.unlink(missing_ok=True)
    else:
        unit.write_text(previous_unit)
    run('systemctl', 'daemon-reload')
    run('systemctl', 'restart', 'flyask-learning-records-plugin')
    if previous_unit:
        run('systemctl', 'restart', 'flyask-original-practice-plugin')
    run('nginx', '-t')
    run('systemctl', 'reload', 'nginx')
    raise
print(json.dumps({'status': 'installed', 'backup': str(backup), 'practice_port': 3472, 'records_port': 3471,
                  'practice_database_access': False, 'private_key': 'server only; no secret output'}))
