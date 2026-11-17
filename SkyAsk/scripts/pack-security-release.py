from pathlib import Path
import hashlib, json, tarfile

root = Path(__file__).resolve().parents[1]
out = root / 'output/security'
server = root / 'server'
files = []
for directory in ['config', 'constants', 'controllers', 'db', 'mcp', 'middleware', 'routes', 'services', 'utils', 'tests']:
    files.extend(p for p in (server / directory).rglob('*') if p.is_file() and p.suffix in ['.js', '.json'])
files.extend(server / n for n in ['index.js', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'scripts/security-live-check.js', 'scripts/security-mysql-check.js'])
files.extend(p for p in (out / 'web-dist').rglob('*') if p.is_file())
manifest = {}
with tarfile.open(out / 'security-release.tar.gz', 'w:gz') as tar:
    for p in sorted(files):
        rel = 'server/' + p.relative_to(server).as_posix() if p.is_relative_to(server) else 'dist/' + p.relative_to(out / 'web-dist').as_posix()
        tar.add(p, arcname=rel)
        manifest[rel] = hashlib.sha256(p.read_bytes()).hexdigest()
(out / 'release-manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
print(json.dumps({'files': len(manifest), 'archive_bytes': (out / 'security-release.tar.gz').stat().st_size}))
