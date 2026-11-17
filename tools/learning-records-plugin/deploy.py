"""Install a separate read-only learning plugin, preserving current site routes."""
from pathlib import Path
import json
import os
import shutil
import subprocess
import time
import urllib.request

root = Path('/opt/flyask-plugins')
release = root / 'releases/20261011-learning-records-v1'
assert (release / 'learning-records-plugin/src/server.js').is_file()
root.mkdir(exist_ok=True)
link = root / 'current-learning-records'
next_link = root / 'next-learning-records'
if next_link.is_symlink():
    next_link.unlink()
next_link.symlink_to(release / 'learning-records-plugin', target_is_directory=True)
assert not link.exists() or link.is_symlink(), 'Unexpected existing plugin directory'
os.replace(next_link, link)
unit = Path('/etc/systemd/system/flyask-learning-records-plugin.service')
unit.write_text('''[Unit]
Description=FlyAsk authenticated read-only learning records plugin
After=network.target

[Service]
Type=simple
DynamicUser=yes
WorkingDirectory=/opt/flyask-plugins/current-learning-records
ExecStart=/usr/bin/node /opt/flyask-plugins/current-learning-records/src/server.js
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

run('systemctl', 'daemon-reload')
run('systemctl', 'enable', '--now', unit.name)
for attempt in range(30):
    try:
        with urllib.request.urlopen('http://127.0.0.1:3471/health', timeout=2) as response:
            assert json.load(response)['name'] == 'flyask-learning-records-plugin'
        break
    except Exception:
        if attempt == 29:
            raise
        time.sleep(0.2)

site = Path('/etc/nginx/sites-available/skyask')
original = site.read_text()
stamp = time.strftime('%Y%m%d%H%M%S', time.gmtime())
backup = root / 'backups' / stamp
backup.mkdir(parents=True, exist_ok=False)
(backup / 'skyask').write_text(original)
include = '    include /etc/nginx/snippets/flyask-learning-records.conf;'
if include not in original:
    marker = '    include /etc/nginx/snippets/flyask-mcp-locations.conf;'
    assert original.count(marker) == 1, 'Inspect website configuration before installing'
    updated = original.replace(marker, marker + '\n' + include, 1)
else:
    updated = original
snippet = Path('/etc/nginx/snippets/flyask-learning-records.conf')
previous = snippet.read_text() if snippet.exists() else None
snippet.write_text('''location ^~ /plugins/learning-records/ {
    if ($scheme != https) { return 426; }
    client_max_body_size 4k;
    limit_req zone=flyask_mcp_requests burst=20 nodelay;
    limit_req_status 429;
    access_log off;
    proxy_pass http://127.0.0.1:3471;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Authorization $http_authorization;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 12s;
}
''')
site.write_text(updated)
try:
    run('nginx', '-t')
    run('systemctl', 'reload', 'nginx')
except Exception:
    site.write_text(original)
    if previous is None:
        snippet.unlink(missing_ok=True)
    else:
        snippet.write_text(previous)
    raise
print(json.dumps({'status': 'installed', 'backup': str(backup), 'port': 3471,
                  'service': unit.name, 'database_access': 'through existing login-protected APIs only'}))
