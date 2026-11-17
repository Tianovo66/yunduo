from pathlib import Path
import hashlib
import json
import shutil
import tarfile

root = Path(__file__).resolve().parents[2]
component = root / 'tools/learning-records-plugin'
stage = root / 'tools/releases/learning-records-formal-v2'
stage.mkdir(parents=True, exist_ok=True)
files = ['server/controllers/aiController.js', 'server/routes/ai.js',
         'server/controllers/learningRecordsController.js', 'server/utils/learningRecords.js']
before = {'server/controllers/aiController.js': 'remote-aiController.before.js',
          'server/routes/ai.js': 'remote-ai-routes.before.js'}
hashes = {rel: hashlib.sha256((component / name).read_bytes()).hexdigest() for rel, name in before.items()}
for rel in files:
    dest = stage / 'app' / rel
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(root / 'SkyAsk' / rel, dest)
shutil.copytree(root / 'SkyAsk/dist', stage / 'dist', dirs_exist_ok=True)
for name in ['src', 'scripts', 'test']:
    shutil.copytree(component / name, stage / 'plugin' / name, dirs_exist_ok=True)
for name in ['package.json', 'README.md', 'openapi.json', 'openapi-nuwa.json']:
    shutil.copy2(component / name, stage / 'plugin' / name)
for name in ['deploy-formal.py', 'verify-formal.cjs']:
    shutil.copy2(component / name, stage / name)
(stage / 'manifest.json').write_text(json.dumps({'server_files': files, 'existing_hashes': hashes}, indent=2))
target = root / '比赛资料/智能体大赛/交付/学习档案正式版_服务器发布包.tar.gz'
with tarfile.open(target, 'w:gz') as archive:
    for path in stage.rglob('*'):
        if path.is_file(): archive.add(path, arcname=path.relative_to(stage))
print(json.dumps({'bundle': str(target), 'bytes': target.stat().st_size, 'server_deployed': False}, ensure_ascii=False))
