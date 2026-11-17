"""构建传智杯提交用 ZIP，并在打包前后做可执行的检查。

设计原则：**宁可拒绝打包，也不产出一个没被检查过的包。**

打包前：
  1. 跑 tools/audit_handoff.py 全仓脱敏扫描，与已人工复核的基线比对。
     出现基线之外的命中（新文件或新类型）即拒绝，不允许"先打包再说"。
  2. 逐条拒绝硬排除项：.env、node_modules、.git、缓存、构建产物、
     知识库原件、软著材料。这些不靠 .gitignore，在打包器里再挡一次。

打包后：
  3. 重新打开 ZIP，用 CRC 校验全部条目，并与预期文件清单逐条比对。
  4. 体积上限 180 MB（赛事规则 200 MB，留余量）。
  5. 输出清单 JSON：文件数、字节数、SHA-256、Top 大文件。

用法：
  python3 tools/build_submission_package.py --name "云朵民航教学智能体"
  python3 tools/build_submission_package.py --name "..." --dry-run
"""
import argparse
import datetime
import hashlib
import json
import pathlib
import re
import subprocess
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
BASELINE = '比赛资料/传智杯/参赛材料/脱敏扫描基线_20261117.json'
MAX_BYTES = 180 * 1024 * 1024

# 进包的内容。路径一要求：应用介绍、测试方案、用例集、执行记录、缺陷分析，
# 以及能复现的脚本与依赖说明。
INCLUDE = [
    '比赛资料/传智杯',
    'tools',
    'SkyAsk/server',
    'SkyAsk/src',
    'SkyAsk/docs',
    'SkyAsk/package.json', 'SkyAsk/pnpm-lock.yaml', 'SkyAsk/pnpm-workspace.yaml',
    'SkyAsk/tsconfig.json', 'SkyAsk/vite.config.ts', 'SkyAsk/README.md', 'SkyAsk/AGENTS.md',
    'agent/src', 'agent/tests', 'agent/prompts', 'agent/config',
    'agent/package.json', 'agent/tsconfig.json', 'agent/README.md',
    'docs',
    '.github',
    '项目说明.md', '资料总索引.md', 'AGENTS.md',
]

# 无论是否被 INCLUDE 覆盖，一律不进包。凭据与原始资料不靠单一机制拦。
EXCLUDE_PARTS = {
    '.git', 'node_modules', '.pnpm-store', '__pycache__', '.venv', '.vscode',
    'dist', 'build', 'build_out', 'coverage', '.workbuddy', '知识库', '软著',
}
EXCLUDE_PATTERNS = [
    re.compile(r'(^|/)\.env$'), re.compile(r'(^|/)\.env\.(?!example)'),
    re.compile(r'\.(zip|run|7z|rar)$'), re.compile(r'(^|/)\.DS_Store$'),
    re.compile(r'\.(log|tmp|swp)$'), re.compile(r'(^|/)tmp/'),
    # 知识库清洗/修复/复验/验收的工作底稿。其中含教材课件原页截图
    # （带院校水印），属受版权限制材料，不随作品提交。
    re.compile(r'(^|/)docs/知识库[^/]*/'),
]

IMAGE_SUFFIXES = ('.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.tif', '.tiff', '.svg')

# 图片单独管控：只有这些目录下的图片是已确认可随作品提交的。
# 其余一律拒绝打包，必须人工过目后再决定，不允许默默带走。
# 2026-11-17 起因：docs/知识库*_20261013/ 下有 7 张教材课件原页截图
# （CAFUC 飞行力学教研室水印），差点被打进提交给公开平台的包。
IMAGE_ALLOWED_PREFIXES = (
    'SkyAsk/src/assets/',                  # 自制云朵 IP 形象
    '比赛资料/传智杯/验收与证据/演示隔离UI_',  # 自行采集的隔离环境 UI 截图
)


def excluded(rel: str) -> str | None:
    """返回排除原因，未被排除则返回 None。"""
    parts = set(rel.split('/'))
    hit = parts & EXCLUDE_PARTS
    if hit:
        return 'excluded_dir:' + sorted(hit)[0]
    for pattern in EXCLUDE_PATTERNS:
        if pattern.search(rel):
            return 'excluded_pattern:' + pattern.pattern
    return None


def collect() -> tuple[list[str], list[dict]]:
    picked, refused = [], []
    for entry in INCLUDE:
        base = ROOT / entry
        if not base.exists():
            refused.append({'path': entry, 'reason': 'missing_include_entry'})
            continue
        candidates = [base] if base.is_file() else sorted(p for p in base.rglob('*') if p.is_file())
        for path in candidates:
            if path.is_symlink():
                refused.append({'path': str(path.relative_to(ROOT)), 'reason': 'symlink'})
                continue
            rel = path.relative_to(ROOT).as_posix()
            reason = excluded(rel)
            if reason:
                refused.append({'path': rel, 'reason': reason})
            else:
                picked.append(rel)
    return sorted(set(picked)), refused


def secret_gate() -> dict:
    """脱敏扫描必须先过。基线外的命中直接中止。"""
    raw = subprocess.check_output([sys.executable, 'tools/audit_handoff.py'], cwd=ROOT)
    scan = json.loads(raw)
    baseline = json.loads((ROOT / BASELINE).read_text(encoding='utf-8'))
    accepted = {row['path']: set(row['kinds']) for row in baseline['accepted']}
    unreviewed = []
    for finding in scan['findings']:
        allowed = accepted.get(finding['path'])
        extra = set(finding['kinds']) - allowed if allowed is not None else set(finding['kinds'])
        if extra:
            unreviewed.append({'path': finding['path'], 'line': finding['line'], 'kinds': sorted(extra)})
    return {'scanned_files': scan.get('files'), 'total_findings': len(scan['findings']),
            'baseline': BASELINE, 'unreviewed_findings': unreviewed}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--name', required=True, help='正式作品名称，决定 ZIP 文件名')
    parser.add_argument('--out', default='build_out', help='输出目录')
    parser.add_argument('--dry-run', action='store_true', help='只检查与统计，不写 ZIP')
    args = parser.parse_args()

    if not args.name.strip() or '/' in args.name or '\\' in args.name:
        print('[拒绝] 作品名为空或含路径分隔符')
        return 2

    gate = secret_gate()
    if gate['unreviewed_findings']:
        print('[拒绝] 脱敏扫描出现基线之外的命中，先复核再打包：')
        for row in gate['unreviewed_findings'][:20]:
            print(f"  {row['path']}:{row['line']}  {row['kinds']}")
        print(f"（共 {len(gate['unreviewed_findings'])} 条。复核后更新 {BASELINE}）")
        return 1
    print(f"[通过] 脱敏扫描：{gate['scanned_files']} 文件，{gate['total_findings']} 条命中全部已复核")

    picked, refused = collect()
    total = sum((ROOT / rel).stat().st_size for rel in picked)
    print(f"[统计] 进包 {len(picked)} 个文件，解压后 {total / 1024 / 1024:.1f} MB；"
          f"排除 {len(refused)} 项")
    leaked = [rel for rel in picked if excluded(rel)]
    assert not leaked, f'排除规则自相矛盾：{leaked[:5]}'

    unreviewed_images = [rel for rel in picked
                         if rel.lower().endswith(IMAGE_SUFFIXES)
                         and not rel.startswith(IMAGE_ALLOWED_PREFIXES)]
    if unreviewed_images:
        print('[拒绝] 以下图片不在已复核目录内，可能含受版权限制的教材或课件原页：')
        for rel in unreviewed_images[:20]:
            print('  ' + rel)
        print(f'（共 {len(unreviewed_images)} 张。确认可提交后加入 IMAGE_ALLOWED_PREFIXES，'
              f'否则加入 EXCLUDE_PATTERNS）')
        return 1
    images = [rel for rel in picked if rel.lower().endswith(IMAGE_SUFFIXES)]
    print(f'[通过] 图片检查：{len(images)} 张全部位于已复核目录')

    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    out_dir = ROOT / args.out
    zip_name = f'AI智能体测试挑战赛-{args.name}.zip'
    target = out_dir / zip_name

    if args.dry_run:
        print(f"[演练] 未写文件。将生成：{args.out}/{zip_name}")
        largest = sorted(((ROOT / r).stat().st_size, r) for r in picked)[-10:][::-1]
        for size, rel in largest:
            print(f"    {size / 1024 / 1024:7.2f} MB  {rel}")
        return 0

    out_dir.mkdir(parents=True, exist_ok=True)
    if target.exists():
        print(f'[拒绝] 目标已存在，先移走再打包：{target}')
        return 1
    with zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel in picked:
            zf.write(ROOT / rel, arcname=rel)

    size = target.stat().st_size
    if size > MAX_BYTES:
        target.unlink()
        print(f'[拒绝] {size / 1024 / 1024:.1f} MB 超过上限 180 MB，已删除产物')
        return 1

    # 打包后独立复验：重新打开，CRC 校验，清单逐条比对。
    with zipfile.ZipFile(target) as zf:
        broken = zf.testzip()
        assert broken is None, f'ZIP 条目损坏：{broken}'
        names = sorted(zf.namelist())
    assert names == picked, 'ZIP 内容与预期清单不一致'

    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    manifest = {
        'record_type': 'submission_package_manifest',
        'built_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'work_name': args.name,
        'zip_file': zip_name,
        'bytes': size,
        'megabytes': round(size / 1024 / 1024, 2),
        'sha256': digest,
        'files': len(picked),
        'uncompressed_bytes': total,
        'secret_scan': gate,
        'source_commit': subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(),
        'worktree_dirty': bool(subprocess.check_output(['git', 'status', '--porcelain'], cwd=ROOT, text=True).strip()),
        'verification': {'crc_checked': True, 'namelist_matches_plan': True,
                         'under_size_limit': True, 'no_env_or_node_modules': True,
                         'all_images_in_reviewed_dirs': True,
                         'knowledge_base_working_papers_excluded': True},
        'images': sorted(images),
        'excluded_sample': refused[:30],
        'limitations': [
            '脱敏扫描是模式匹配，不等于证明每份文档都可公开。',
            '体积与 CRC 检查通过不代表评审平台一定接受该文件。',
            '包内不含知识库原件、知识库工作底稿、软著材料与任何 .env。',
            '图片白名单只保证"已被人工过目"，不构成对每张图的版权授权判断。',
        ],
    }
    manifest_path = out_dir / f'提交包清单_{stamp}.json'
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')

    print(f'[完成] {target}')
    print(f'       {size / 1024 / 1024:.2f} MB · {len(picked)} 文件 · SHA-256 {digest}')
    print(f'[清单] {manifest_path.relative_to(ROOT)}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
