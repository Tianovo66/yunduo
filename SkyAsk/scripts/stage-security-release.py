"""Run on ECS after uploading the reviewed release archive; does not switch live service."""
from pathlib import Path
import hashlib, json, os, shutil, subprocess, tarfile

stage = Path('/opt/skyask/releases/security-20261015')
live = Path('/opt/skyask/server')
incoming = Path('/root/skyask-security-20261015')
assert not stage.exists(), 'Existing stage must be reviewed before reuse'
manifest = json.loads((incoming / 'release-manifest.json').read_text())
before = json.loads((incoming / 'remote-before.json').read_text(encoding='utf-8-sig'))
for rel, digest in before['files'].items():
    assert hashlib.sha256((live / rel).read_bytes()).hexdigest() == digest, f'Live code drift: {rel}'
stage.mkdir(parents=True, mode=0o750)
with tarfile.open(incoming / 'security-release.tar.gz') as tar:
    tar.extractall(stage, filter='data')
for rel, digest in manifest.items():
    assert hashlib.sha256((stage / rel).read_bytes()).hexdigest() == digest, f'Release hash mismatch: {rel}'
# Preserve all unbundled existing files except the old dependency tree and logs.
for p in live.rglob('*'):
    rel = p.relative_to(live)
    if 'node_modules' in rel.parts or p.name.startswith('.server') or p.is_symlink():
        continue
    dest = stage / 'server' / rel
    if p.is_file() and not dest.exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(p, dest)
envfile = stage / 'server/.env'
updates = {'HOST': '127.0.0.1', 'COOKIE_SECURE': 'true', 'CORS_ORIGIN': 'https://flyaskagent.cn', 'AI_DAILY_TOKENS': '20000', 'AI_IP_DAILY_TOKENS': '100000', 'AI_GLOBAL_DAILY_TOKENS': '1000000', 'AI_MAX_CONCURRENT': '8', 'REGISTER_IP_DAILY_MAX': '10', 'REGISTER_GLOBAL_DAILY_MAX': '100'}
lines = envfile.read_text().splitlines()
lines = [line for line in lines if line.split('=', 1)[0].strip() not in updates]
envfile.write_text('\n'.join(lines) + '\n' + '\n'.join(f'{k}={v}' for k,v in updates.items()) + '\n')
envfile.chmod(0o600)
subprocess.run(['corepack','pnpm@10.28.2','install','--prod','--frozen-lockfile','--ignore-scripts','--registry=https://registry.npmjs.org'], cwd=stage / 'server', check=True, env={**os.environ, 'CI':'true'})
print(json.dumps({'staged': str(stage), 'hashes_verified': len(manifest), 'live_unchanged': True}))
