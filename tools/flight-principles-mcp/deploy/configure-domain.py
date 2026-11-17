"""Enable flyaskagent.cn once public DNS points exclusively to the existing ECS.

Preserves the IP HTTPS site. Free certs only; no DNS account modifications.
"""
import json
import os
from pathlib import Path
import subprocess
import urllib.request

DOMAIN = 'flyaskagent.cn'
IP = '120.26.122.250'
CERTBOT = '/opt/flyask-certbot/bin/certbot'

def dns(record_type):
    with urllib.request.urlopen(f'https://dns.alidns.com/resolve?name={DOMAIN}&type={record_type}', timeout=15) as response:
        result = json.load(response)
    if result.get('Status') != 0:
        raise RuntimeError('Public DNS lookup did not succeed')
    kind = 1 if record_type == 'A' else 28
    return {row['data'] for row in result.get('Answer', []) if row['type'] == kind}

if dns('A') != {IP} or dns('AAAA'):
    raise SystemExit('DNS NOT READY: A must point only to 120.26.122.250; no unsupported AAAA. No changes made.')

subprocess.run([CERTBOT, 'certonly', '--webroot', '--webroot-path', '/var/lib/flyask-acme',
                '-d', DOMAIN, '--cert-name', 'flyask-domain', '--non-interactive',
                '--agree-tos', '--register-unsafely-without-email'], check=True)

original_site = Path('/etc/nginx/sites-available/skyask').read_text()
assert original_site.count('server_name _;') == 1
assert '/etc/letsencrypt/live/flyask-ip/fullchain.pem' in original_site
domain_config = original_site.replace(' default_server', '').replace('server_name _;', f'server_name {DOMAIN};')
domain_config = domain_config.replace('/etc/letsencrypt/live/flyask-ip/', '/etc/letsencrypt/live/flyask-domain/')
domain_config = domain_config.replace('shared:FlyAskTLS:', 'shared:FlyAskDomainTLS:')
site = Path('/etc/nginx/sites-available/flyask-domain')
link = Path('/etc/nginx/sites-enabled/flyask-domain')
if site.exists():
    raise SystemExit('Domain site already exists; inspect before overwriting.')
site.write_text(domain_config)
try:
    link.symlink_to(site)
    subprocess.run(['nginx', '-t'], check=True)
    subprocess.run(['systemctl', 'reload', 'nginx'], check=True)
except Exception:
    link.unlink(missing_ok=True)
    site.unlink(missing_ok=True)
    raise

# Extend the existing free renewal job to cover both domain and IP certificates.
renewal = Path('/etc/systemd/system/flyask-certificate-renew.service')
before = renewal.read_text()
expected = f'{CERTBOT} renew --cert-name flyask-ip --non-interactive --quiet'
updated = before.replace(expected, f'{CERTBOT} renew --non-interactive --quiet')
assert updated != before or f'{CERTBOT} renew --non-interactive --quiet' in before
renewal.write_text(updated)

dropin = Path('/etc/systemd/system/flyask-learning-records-plugin.service.d/public-domain.conf')
dropin.parent.mkdir(parents=True, exist_ok=True)
dropin.write_text(f'[Service]\nEnvironment=PLUGIN_PUBLIC_BASE=https://{DOMAIN}\n'
                  f'Environment=PLUGIN_ALLOWED_ORIGINS=https://{DOMAIN},https://{IP}\n')
subprocess.run(['systemctl', 'daemon-reload'], check=True)
subprocess.run(['systemctl', 'restart', 'flyask-learning-records-plugin'], check=True)
subprocess.run(['systemctl', 'enable', '--now', 'flyask-certificate-renew.timer'], check=True)
print(json.dumps({'status': 'domain HTTPS configured', 'domain': DOMAIN, 'IP_HTTPS_preserved': True,
                  'free_renewal': 'both IP and domain certificates'}, ensure_ascii=False))
