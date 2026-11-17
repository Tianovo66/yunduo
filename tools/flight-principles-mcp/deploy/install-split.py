"""Idempotent server installer for two independent FlyAsk MCP processes.

Run as root after unpacking the release under /opt/flyask-mcp/releases/<release>.
No package installation, certificate requests, databases or paid services.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import urllib.request

release = Path(sys.argv[1]).resolve()
root = Path('/opt/flyask-mcp')
assert os.geteuid() == 0, 'Root required'
assert release.parent == root / 'releases', 'Release outside managed directory'
assert (release / 'flight-principles-mcp/src/calculation-server.js').is_file()
assert (release / 'learning-diagnosis-mcp/src/server.js').is_file()
stamp = time.strftime('%Y%m%d%H%M%S', time.gmtime())
backup = root / 'backups' / stamp
backup.mkdir(parents=True, exist_ok=False)
current = root / 'current'
previous = os.readlink(current) if current.is_symlink() else None
if current.exists() and not current.is_symlink():
    raise RuntimeError('current must be a managed symlink')
new_link = root / 'current.next'
if new_link.is_symlink():
    new_link.unlink()
new_link.symlink_to(release, target_is_directory=True)
os.replace(new_link, current)

services = [
    ('flyask-flight-calculation-mcp', 3461, 'flight-principles-mcp/src/calculation-server.js', 'flyask-flight-calculation', 3),
    ('flyask-learning-diagnosis-mcp', 3462, 'learning-diagnosis-mcp/src/server.js', 'flyask-learning-diagnosis', 1),
]

def run(*args):
    subprocess.run(args, check=True)

for name, port, entry, _, _ in services:
    env_path = Path('/etc') / (name + '.env')
    if not env_path.exists():
        # Public, stateless teaching tools only. No identity, DB or model credentials.
        env_path.write_text(f'MCP_HOST=127.0.0.1\nMCP_PORT={port}\nMCP_TOKEN=\nMCP_ALLOWED_ORIGINS=\n')
        env_path.chmod(0o600)
    unit_path = Path('/etc/systemd/system') / (name + '.service')
    if unit_path.exists():
        shutil.copy2(unit_path, backup / unit_path.name)
    unit_path.write_text(f'''[Unit]
Description={name}
After=network.target

[Service]
Type=simple
DynamicUser=yes
WorkingDirectory=/opt/flyask-mcp/current
ExecStart=/usr/bin/node /opt/flyask-mcp/current/{entry} --http
EnvironmentFile={env_path}
Restart=on-failure
RestartSec=3
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
UMask=0077
MemoryMax=128M
TasksMax=32

[Install]
WantedBy=multi-user.target
''')
run('systemctl', 'daemon-reload')
for name, _, _, _, _ in services:
    run('systemctl', 'enable', name)
    run('systemctl', 'restart', name)
for _, port, _, expected, count in services:
    for attempt in range(30):
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/health', timeout=2) as response:
                health = json.load(response)
            assert health['name'] == expected and health['tools'] == count
            break
        except Exception:
            if attempt == 29:
                raise
            time.sleep(0.2)

zone = Path('/etc/nginx/conf.d/flyask-mcp-limits.conf')
locations = Path('/etc/nginx/snippets/flyask-mcp-locations.conf')
site = Path('/etc/nginx/sites-available/skyask')
before = site.read_text()
include = '    include /etc/nginx/snippets/flyask-mcp-locations.conf;'
if include not in before:
    assert before.count('server_name _;') == 1, 'Unexpected site structure; inspect manually'
    after = before.replace('server_name _;', 'server_name _;\n' + include, 1)
else:
    after = before
managed = [zone, locations, site]
original = {path: path.read_bytes() if path.exists() else None for path in managed}
for path, content in original.items():
    if content is not None:
        (backup / path.name).write_bytes(content)
locations.parent.mkdir(parents=True, exist_ok=True)
zone.write_text('limit_req_zone $binary_remote_addr zone=flyask_mcp_requests:10m rate=5r/s;\n'
                'limit_conn_zone $binary_remote_addr zone=flyask_mcp_connections:10m;\n')
blocks = []
for path, port in [('/flight-principles/mcp', 3461), ('/learning-diagnosis/mcp', 3462)]:
    blocks.append('''location = %s {
    client_max_body_size 64k;
    limit_req zone=flyask_mcp_requests burst=20 nodelay;
    limit_req_status 429;
    limit_conn flyask_mcp_connections 10;
    limit_conn_status 429;
    access_log off;
    proxy_pass http://127.0.0.1:%s/mcp;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Authorization $http_authorization;
    proxy_set_header MCP-Protocol-Version $http_mcp_protocol_version;
    proxy_read_timeout 30s;
    proxy_send_timeout 30s;
    proxy_buffering off;
    proxy_cache off;
}
''' % (path, port))
locations.write_text('\n'.join(blocks))
site.write_text(after)
try:
    run('nginx', '-t')
    run('systemctl', 'reload', 'nginx')
except Exception:
    for path, content in original.items():
        if content is None:
            path.unlink(missing_ok=True)
        else:
            path.write_bytes(content)
    run('nginx', '-t')
    raise
# Retire the previous combined instance only after both new services are healthy.
run('systemctl', 'disable', '--now', 'yun-duo-flight-principles')
print(json.dumps({'status': 'deployed', 'release': str(release), 'backup': str(backup),
                  'previous_release': previous, 'services': [row[0] for row in services]}, ensure_ascii=False))
