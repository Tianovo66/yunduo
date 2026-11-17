"""Explicit operator rollback of the 2026-10-15 release; never deletes DB tables."""
from pathlib import Path
import hashlib, json, shutil, subprocess, time, urllib.request
root = Path('/opt/skyask')
backup = root / 'backups/security-20261015'
retained = root / 'releases/security-20261015/rolled-back-server'
dropin = Path('/etc/systemd/system/skyask.service.d/10-security.conf')
manifest = json.loads(Path('/root/skyask-security-20261015/release-manifest.json').read_text())
assert (backup / 'server').is_dir() and not retained.exists()
for rel, digest in manifest.items():
    assert hashlib.sha256((root / rel).read_bytes()).hexdigest() == digest, f'Later change detected: {rel}; review before rollback'
subprocess.run(['systemctl','stop','skyask'], check=True)
(root / 'server').rename(retained)
(backup / 'server').rename(root / 'server')
shutil.copy2(backup / 'index.html', root / 'dist/index.html')
dropin.unlink()
subprocess.run(['systemctl','daemon-reload'], check=True)
subprocess.run(['systemctl','start','skyask'], check=True)
for _ in range(20):
    try:
        with urllib.request.urlopen('http://127.0.0.1:8080/api/health',timeout=2) as res:
            if res.status == 200:
                print('Old service restored. Quota tables retained. Security protections from this release are reverted.')
                break
    except Exception: time.sleep(1)
else: raise RuntimeError('Rollback service health check failed')
