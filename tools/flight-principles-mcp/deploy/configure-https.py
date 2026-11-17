"""Install a free IP certificate and renewal timer without stopping the website."""
from pathlib import Path
import json
import shutil
import subprocess
import time
import urllib.request

IP = '120.26.122.250'
CERTBOT = '/opt/flyask-certbot/bin/certbot'
site = Path('/etc/nginx/sites-available/skyask')
stamp = time.strftime('%Y%m%d%H%M%S', time.gmtime())
backup = Path('/opt/flyask-mcp/backups') / ('https-' + stamp)
backup.mkdir(parents=True, exist_ok=False)
original = site.read_text()
(backup / 'skyask-before-https').write_text(original)
webroot = Path('/var/lib/flyask-acme')
challenge = webroot / '.well-known/acme-challenge'
challenge.mkdir(parents=True, exist_ok=True)
challenge_block = '''    # FlyAsk ACME HTTP validation; retained for free certificate renewal.
    location ^~ /.well-known/acme-challenge/ {
        root /var/lib/flyask-acme;
        default_type text/plain;
        try_files $uri =404;
    }
'''
prepared = original
if 'root /var/lib/flyask-acme;' not in prepared:
    assert prepared.count('server_name _;') == 1
    prepared = prepared.replace('server_name _;', 'server_name _;\n' + challenge_block, 1)

def run(*args):
    subprocess.run(args, check=True)

def set_site(content, fallback):
    site.write_text(content)
    try:
        run('nginx', '-t')
        run('systemctl', 'reload', 'nginx')
    except Exception:
        site.write_text(fallback)
        run('nginx', '-t')
        raise

set_site(prepared, original)
probe = challenge / 'flyask-connectivity-check'
probe.write_text('flyask-acme-ready')
try:
    for attempt in range(10):
        try:
            with urllib.request.urlopen(f'http://{IP}/.well-known/acme-challenge/{probe.name}', timeout=15) as response:
                assert response.read().decode() == 'flyask-acme-ready'
            break
        except Exception:
            if attempt == 9:
                raise
            time.sleep(0.3)
finally:
    probe.unlink(missing_ok=True)

certificate = Path('/etc/letsencrypt/live/flyask-ip/fullchain.pem')
if not certificate.exists():
    run(CERTBOT, 'certonly', '--webroot', '--webroot-path', str(webroot),
        '--ip-address', IP, '--cert-name', 'flyask-ip', '--preferred-profile', 'shortlived',
        '--non-interactive', '--agree-tos', '--register-unsafely-without-email')

tls = '''    listen 443 ssl default_server;
    listen [::]:443 ssl default_server;
    ssl_certificate /etc/letsencrypt/live/flyask-ip/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/flyask-ip/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_cache shared:FlyAskTLS:10m;
    ssl_session_timeout 1d;
'''
enabled = prepared
if 'ssl_certificate /etc/letsencrypt/live/flyask-ip/fullchain.pem;' not in enabled:
    assert 'listen 443' not in enabled, 'Unexpected existing TLS config'
    enabled = enabled.replace('listen 80 default_server;', 'listen 80 default_server;\n' + tls, 1)
set_site(enabled, prepared)

hook = Path('/etc/letsencrypt/renewal-hooks/deploy/flyask-nginx-reload')
hook.parent.mkdir(parents=True, exist_ok=True)
hook.write_text('#!/bin/sh\nset -eu\n/usr/sbin/nginx -t\n/bin/systemctl reload nginx\n')
hook.chmod(0o755)
service = Path('/etc/systemd/system/flyask-certificate-renew.service')
service.write_text(f'''[Unit]
Description=Free FlyAsk IP certificate renewal
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
ExecStart={CERTBOT} renew --cert-name flyask-ip --non-interactive --quiet
TimeoutStartSec=600
''')
timer = Path('/etc/systemd/system/flyask-certificate-renew.timer')
timer.write_text('''[Unit]
Description=Check free FlyAsk certificate renewal twice daily

[Timer]
OnCalendar=*-*-* 00,12:00:00
RandomizedDelaySec=1800
Persistent=true

[Install]
WantedBy=timers.target
''')
run('systemctl', 'daemon-reload')
run('systemctl', 'enable', '--now', timer.name)
run(CERTBOT, 'renew', '--cert-name', 'flyask-ip', '--dry-run', '--run-deploy-hooks', '--non-interactive')
run('openssl', 'x509', '-in', str(certificate), '-noout', '-dates', '-issuer', '-ext', 'subjectAltName')
print(json.dumps({'status': 'HTTPS configured; renewal dry run passed', 'backup': str(backup),
                  'timer': timer.name, 'certificate_cost': 0, 'email': 'not registered'}, ensure_ascii=False))
