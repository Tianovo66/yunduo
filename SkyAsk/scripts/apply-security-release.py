"""ECS-only controlled switch with local health checks and automatic rollback."""
from pathlib import Path
import hashlib, json, os, shutil, subprocess, time, urllib.request

root = Path('/opt/skyask')
incoming = Path('/root/skyask-security-20261015')
stage = root / 'releases/security-20261015'
backup = root / 'backups/security-20261015'
live = root / 'server'
dropin = Path('/etc/systemd/system/skyask.service.d/10-security.conf')
before = json.loads((incoming / 'remote-before.json').read_text(encoding='utf-8-sig'))
for rel, digest in before['files'].items():
    assert hashlib.sha256((live / rel).read_bytes()).hexdigest() == digest, f'Live code drift: {rel}'
assert (stage / 'server/node_modules/express').exists()
assert not backup.exists(), 'Review existing backup before another switch'
assert not dropin.exists(), 'Review existing service override before modifying it'
backup.mkdir(parents=True, mode=0o700)
shutil.copy2(root / 'dist/index.html', backup / 'index.html')
shutil.copy2('/etc/systemd/system/skyask.service', backup / 'skyask.service')
for p in stage.rglob('*'):
    if not p.is_symlink(): p.chmod(p.stat().st_mode & ~0o027)  # remove other access and group write
root.chmod(0o755)
(root / 'releases').chmod(0o755)
dropin.parent.mkdir(parents=True, exist_ok=True)
switched = False
def run(*args): subprocess.run(args, check=True)
def health():
    for _ in range(20):
        try:
            with urllib.request.urlopen('http://127.0.0.1:8080/api/health', timeout=2) as res:
                if res.status == 200: return
        except Exception: time.sleep(1)
    raise RuntimeError('Live health check failed')
try:
    run('systemctl', 'stop', 'skyask')
    live.rename(backup / 'server')
    (stage / 'server').rename(live)
    switched = True
    # Keep old hashed assets for existing browser sessions. Switch HTML last.
    for p in (stage / 'dist').rglob('*'):
        if p.is_file() and p.name != 'index.html':
            dest = root / 'dist' / p.relative_to(stage / 'dist')
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(p, dest)
            dest.chmod(0o644)
    shutil.copy2(stage / 'dist/index.html', root / 'dist/index.html')
    for p in (root / 'dist').rglob('*'):
        if p.is_dir(): p.chmod(0o755)
    (root / 'dist').chmod(0o755)
    (root / 'dist/index.html').chmod(0o644)
    dropin.write_text('[Service]\nUser=skyask\nGroup=skyask\nUMask=0077\nNoNewPrivileges=yes\nPrivateTmp=yes\nProtectSystem=strict\nProtectHome=yes\nRestrictSUIDSGID=yes\nCapabilityBoundingSet=\nAmbientCapabilities=\nTimeoutStopSec=15\n')
    run('systemctl', 'daemon-reload')
    run('systemctl', 'start', 'skyask')
    health()
    # Check direct backend security settings before declaring the switch healthy.
    req = urllib.request.Request('http://127.0.0.1:8080/api/health')
    with urllib.request.urlopen(req) as res:
        assert res.headers.get('X-Content-Type-Options') == 'nosniff'
        assert res.headers.get('Cache-Control') == 'no-store'
    print(json.dumps({'deployed': True, 'backup': str(backup), 'service': 'skyask', 'run_as': 'skyask', 'automatic_rollback': 'armed during switch'}))
except Exception:
    subprocess.run(['systemctl', 'stop', 'skyask'])
    if switched:
        live.rename(stage / 'failed-server')
        (backup / 'server').rename(live)
    elif (backup / 'server').exists():
        (backup / 'server').rename(live)
    shutil.copy2(backup / 'index.html', root / 'dist/index.html')
    if dropin.exists(): dropin.unlink()
    run('systemctl', 'daemon-reload')
    run('systemctl', 'start', 'skyask')
    health()
    print('ROLLED_BACK: old service restored; new additive quota tables retained')
    raise
