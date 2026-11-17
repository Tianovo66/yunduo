"""Repair active local references after the explicitly requested directory consolidation."""
from pathlib import Path
import json, os, re, sys

ROOT = Path(__file__).resolve().parents[2]
ADMIN = ROOT / '知识库/管理'
MOVES = [
 ('feixing_yuanli', '知识库/原始资料/飞行原理'),
 ('民航知识库整理', '知识库/管理/工作资料/飞行原理'),
 ('民航Agent知识库', '知识库/管理/工作资料/结构化底库'),
 ('最新编排结果_2026-10-15', '知识库/管理/工作资料/其他四科'),
 ('知识库总整理_20261017', '知识库/管理/历史整理/总整理_20261017'),
 ('女娲知识库录入包_20261017', '知识库/管理/历史整理/专题录入包_20261017'),
 ('其他四科完整资料_20261017', '知识库/管理/历史整理/四科归集包_20261017'),
 ('女娲知识库录入包_20261017.zip', '知识库/管理/历史整理/女娲知识库录入包_20261017.zip'),
 ('女娲知识库录入包_20261017.zip.sha256', '知识库/管理/历史整理/女娲知识库录入包_20261017.zip.sha256'),
 ('归档/AIC2026', '比赛资料/AIC2026'),
 ('docs/AIC2026_正式提交版', '比赛资料/AIC2026/报告/正式提交版'),
 ('docs/AIC2026_软件创新申报草稿', '比赛资料/AIC2026/报告/软件创新申报草稿'),
 ('docs/2026AIC_赛道评估与软件创新提交清单.md', '比赛资料/AIC2026/参赛评估与提交清单.md'),
 ('附件1AIC·智能体互联竞赛规则及作品提交要求.pdf', '比赛资料/AIC2026/规则/附件1AIC·智能体互联竞赛规则及作品提交要求.pdf')]


def mapped(path):
    path = Path(path)
    for old, new in sorted(MOVES, key=lambda x: -len(x[0])):
        src = ROOT / old
        if path == src or path.is_relative_to(src):
            return ROOT / new / path.relative_to(src)
    return path


def active():
    for name in ['AGENTS.md', '项目说明.md']:
        yield ROOT / name
    for top in ['docs', '比赛资料', '归档/AIC2026', 'tools', 'SkyAsk/docs', 'SkyAsk/server/db/seeds']:
        for parent, dirs, files in os.walk(ROOT / top):
            dirs[:] = [d for d in dirs if d not in {'node_modules', '__pycache__', '.build-deps', 'output', '_ocr_data', '_ocr_scratch'} and not d.startswith('.')]
            for name in files:
                p = Path(parent) / name
                if p.suffix.lower() in {'.md', '.py', '.ps1', '.mjs', '.cjs', '.js'} and name != 'retarget_after_consolidation.py' and name != 'reorganize_workspace_kb.ps1':
                    yield p


def prepare():
    records = []
    for p in active():
        try:
            text = p.read_text(encoding='utf-8-sig')
        except (UnicodeError, OSError):
            continue
        links = []
        if p.suffix == '.md':
            for match in re.finditer(r'(?<!!)\[[^\]]*\]\((<[^>]+>|[^)]+)\)', text):
                target = match.group(1).strip().strip('<>')
                if re.match(r'^[a-z]+://', target, re.I) or target.startswith('#'):
                    continue
                base, sep, anchor = target.partition('#')
                absolute = (p.parent / base).resolve() if not Path(base).is_absolute() else Path(base)
                if not absolute.exists():
                    continue
                newp, newtarget = mapped(p), mapped(absolute)
                if newp != p or newtarget != absolute:
                    replacement = os.path.relpath(newtarget, newp.parent).replace('\\', '/') + (sep + anchor if sep else '')
                    links.append([match.group(1), '<' + replacement + '>'])
        records.append({'old': str(p), 'new': str(mapped(p)), 'links': links})
    (ADMIN / '活动文件路径修复计划.json').write_text(json.dumps(records, ensure_ascii=False, indent=2), encoding='utf-8')
    print('planned', len(records))


def repair():
    records = json.loads((ADMIN / '活动文件路径修复计划.json').read_text(encoding='utf-8'))
    changed = []
    for row in records:
        p = Path(row['new'])
        if not p.is_file():
            raise RuntimeError('活动文件迁移后不存在：' + str(p))
        data = p.read_bytes(); bom = data.startswith(b'\xef\xbb\xbf')
        text = data.decode('utf-8-sig'); original = text
        for oldlink, newlink in row['links']:
            text = text.replace('](' + oldlink + ')', '](' + newlink + ')')
        for old, new in sorted(MOVES, key=lambda x: -len(x[0])):
            for oldpath, newpath in [(str(ROOT / old), str(ROOT / new)), ((ROOT / old).as_posix(), (ROOT / new).as_posix()),
                                     (str(ROOT / old).replace('\\', '\\\\'), str(ROOT / new).replace('\\', '\\\\'))]:
                text = text.replace(oldpath, newpath)
            text = text.replace(old + '/', new + '/').replace(old.replace('/', '\\') + '\\', new.replace('/', '\\') + '\\')
            # Module-level ROOT / 'name' and ROOT/'name' paths.
            if p.suffix != '.md':
                text = text.replace("'" + old + "'", "'" + new + "'").replace('"' + old + '"', '"' + new + '"')
        if text != original:
            text = text.replace('\r\r\n', '\n').replace('\r\n', '\n')
            p.write_text(text, encoding='utf-8-sig' if bom else 'utf-8', newline='\n')
            changed.append(str(p))
    # This is an active mapping, not the immutable historical manifests.
    p = ADMIN / '来源与文件对应.json'
    rows = json.loads(p.read_text(encoding='utf-8'))
    for row in rows:
        row['source'] = mapped(ROOT / row['source']).relative_to(ROOT).as_posix()
        row['images'] = {k: str(mapped(Path(v))) for k, v in row['images'].items()}
    p.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding='utf-8')
    (ADMIN / '已修复活动文件.json').write_text(json.dumps(changed, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'changed': len(changed), 'files': changed}, ensure_ascii=False))


if __name__ == '__main__':
    prepare() if '--prepare' in sys.argv else repair()
