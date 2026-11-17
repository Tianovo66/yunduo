"""Local-only knowledge inventory and verified review snapshot. No uploads or DB writes."""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / '知识库/管理/历史整理/总整理_20261017'
CORPORA = ['知识库/原始资料/飞行原理', '知识库/管理/工作资料/飞行原理', '知识库/管理/工作资料/结构化底库', '知识库/管理/工作资料/其他四科', 'tools/_ocr_data', 'tools/_ocr_scratch']
SKIP = {'node_modules', '.git', '.pnpm-store', '.dart_tool', '__pycache__', '.workbuddy', 'codex-pair'}
ALLOWED = {'.md', '.json', '.jsonl', '.txt', '.png', '.jpg', '.jpeg', '.gif', '.emf', '.wmf', '.svg', '.webp', '.bmp', '.tif', '.tiff'}
SUBJECTS = [('飞行原理', 'FXYL'), ('飞行系统', 'S1-飞行系统'), ('飞行性能', 'S2-飞行性能'), ('载物平衡与飞行计划', 'S3-载物平衡与飞行计划'), ('航空气象', 'S4-航空气象')]


def sha(p):
    h = hashlib.sha256()
    with p.open('rb') as f:
        for part in iter(lambda: f.read(1024 * 1024), b''):
            h.update(part)
    return h.hexdigest()


def write(rel, value):
    p = OUT / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(value, (dict, list)):
        value = json.dumps(value, ensure_ascii=False, indent=2) + '\n'
    p.write_text(value, encoding='utf-8')


def link(p, label=None):
    return f'[{label or p.name}](<{p.as_posix()}>)'


def walk(base):
    for parent, dirs, files in os.walk(base):
        dirs[:] = sorted(d for d in dirs if d not in SKIP and not d.startswith('.'))
        for name in sorted(files):
            if name.startswith('.'):
                continue
            p = Path(parent) / name
            if p.is_file():
                yield p


def role(p):
    s = p.as_posix()
    if '_旧产物' in s or '_残留_' in s:
        return '历史备份，不作当前正文'
    if '_隔离_' in s:
        return '隔离占位稿，不进入当前正文'
    if 'Word版_' in s or p.suffix.lower() == '.docx' and '最新编排' in s:
        return 'Word对照副本，版本需核对'
    if 'tools/_ocr_' in s:
        return 'OCR中间产物，仅本地追溯'
    if '知识库/原始资料/飞行原理/' in s:
        return '飞行原理原始来源'
    if '知识库/管理/工作资料/结构化底库/' in s:
        return '结构化底库或构建说明，非新增独立内容'
    for part, label in [('04_答案', '答案与评分依据，受控核对'), ('03_题', '题干／题目集，待审核'), ('02_知识点', '知识稿／章节索引，待审核'), ('01_', '原文清洗稿，仅本地'), ('05_', '附件／图表，仅本地'), ('06_', '审核与验收记录'), ('07_', '历史导出规则／清单，不是可上传正文')]:
        if part in s:
            return label
    return '管理、来源或处理辅助文件'


def verify():
    m = json.loads((OUT / '06_盘点与校验/整理清单.json').read_text(encoding='utf-8'))
    errors = []
    for row in m['copied_files']:
        dst, src = OUT / row['destination'], ROOT / row['source']
        if not dst.is_file() or sha(dst) != row['sha256']:
            errors.append({'type': 'snapshot_changed_or_missing', 'path': str(dst)})
        if not src.is_file() or sha(src) != row['sha256']:
            errors.append({'type': 'source_changed_or_missing', 'path': str(src)})
    print(json.dumps({'copied_files': len(m['copied_files']), 'errors': errors, 'ok': not errors}, ensure_ascii=False))
    return 1 if errors else 0


def main():
    if OUT.exists():
        raise SystemExit('输出目录已存在；为保护人工修改不覆盖。使用 --verify 校验。')
    OUT.mkdir()
    inventory = []
    for group in CORPORA:
        for p in walk(ROOT / group):
            inventory.append({'path': p.relative_to(ROOT).as_posix(), 'bytes': p.stat().st_size,
                              'sha256': sha(p), 'extension': p.suffix.lower(), 'role': role(p)})
    by_hash = defaultdict(list)
    for row in inventory:
        by_hash[row['sha256']].append(row)
    duplicates = [{'sha256': h, 'bytes_each': rows[0]['bytes'], 'paths': [r['path'] for r in rows]}
                  for h, rows in by_hash.items() if len(rows) > 1]
    write('06_盘点与校验/全部知识相关文件.json', inventory)
    write('06_盘点与校验/字节完全相同的文件组.json', duplicates)

    # The copies preserve original directory relationships, IDs, text and image paths.
    mappings = [('知识库/管理/工作资料/飞行原理', '02_当前整理稿_仅本地核对/飞行原理'),
                ('知识库/管理/工作资料/其他四科', '02_当前整理稿_仅本地核对/其他四科')]
    copied = []
    index = {r['path']: r for r in inventory}
    for origin, destination in mappings:
        for p in walk(ROOT / origin):
            rel = p.relative_to(ROOT / origin)
            if any(x.startswith(('_旧产物', '_隔离_', 'Word版_')) for x in rel.parts):
                continue
            if p.suffix.lower() not in ALLOWED:
                continue
            dst = OUT / destination / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(p, dst)
            row = index[p.relative_to(ROOT).as_posix()]
            if sha(dst) != row['sha256']:
                raise RuntimeError(f'复制指纹不一致：{dst}')
            copied.append({'source': row['path'], 'destination': dst.relative_to(OUT).as_posix(),
                           'sha256': row['sha256'], 'bytes': row['bytes']})

    references = []
    for row in copied:
        p = OUT / row['destination']
        if p.suffix != '.md':
            continue
        # Only Markdown image dependencies; URLs are never fetched.
        body = p.read_text(encoding='utf-8-sig')
        for match in re.finditer(r'!\[[^\]]*\]\((<[^>]+>|[^\n]+?)\)', body):
            target = match.group(1).strip()
            if target.startswith('<'):
                target = target[1:-1]
            else:
                target = re.split(r'\s+["\']', target, maxsplit=1)[0]
            if re.match(r'^(https?://|data:)', target):
                references.append({'file': row['destination'], 'target': target, 'status': 'external_not_fetched'})
                continue
            target = unquote(target.split('#', 1)[0])
            resolved = (p.parent / target).resolve()
            references.append({'file': row['destination'], 'target': target,
                               'status': 'exists' if resolved.is_file() else 'missing', 'resolved': str(resolved)})
    write('06_盘点与校验/正文图片链接校验.json', references)

    # Read-only structured-store inspection; no production/student database is opened.
    db = ROOT / '知识库/管理/工作资料/结构化底库/民航知识库.sqlite'
    with sqlite3.connect(db.as_uri() + '?mode=ro', uri=True) as conn:
        db_check = {'integrity_check': conn.execute('PRAGMA integrity_check').fetchone()[0],
                    'subjects': conn.execute('SELECT s.name, count(distinct so.id), count(c.id) FROM subjects s LEFT JOIN sources so ON so.subject_id=s.id LEFT JOIN chunks c ON c.source_id=so.id GROUP BY s.id').fetchall(),
                    'sources': conn.execute('SELECT count(*) FROM sources').fetchone()[0],
                    'chunks': conn.execute('SELECT count(*) FROM chunks').fetchone()[0]}
    jsonl_checks, canonical = [], {}
    jsonl_files = [ROOT / '知识库/管理/工作资料/结构化底库/知识块.jsonl'] + sorted(p for p in (ROOT / '知识库/管理/工作资料/结构化底库').glob('*.jsonl') if p.name != '知识块.jsonl')
    for p in jsonl_files:
        records, bad, subjects, seen, mismatch = 0, [], Counter(), set(), []
        with p.open(encoding='utf-8-sig') as f:
            for lineno, line in enumerate(f, 1):
                if not line.strip():
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    bad.append(lineno)
                    continue
                records += 1
                subjects[obj.get('subject', '未标注')] += 1
                key = obj.get('id')
                if key in seen:
                    bad.append(lineno)
                seen.add(key)
                digest = hashlib.sha256(json.dumps(obj, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
                if p.name == '知识块.jsonl':
                    canonical[key] = digest
                elif canonical.get(key) != digest:
                    mismatch.append(key)
        jsonl_checks.append({'file': p.name, 'records': records, 'subjects': dict(subjects), 'invalid_or_duplicate_id_lines': bad,
                             'different_from_combined_ids': mismatch})
    write('06_盘点与校验/结构化知识库检查.json', {'sqlite': db_check, 'jsonl': jsonl_checks})

    # Source registries point at another machine; preserve the distinction from local snapshots.
    registry_path = ROOT / '知识库/管理/工作资料/其他四科/00_管理_仅本地/来源详情.json'
    registry = json.loads(registry_path.read_text(encoding='utf-8-sig'))
    external_root = Path(r'C:\Users\LOCAL_USER\Desktop\fxy')
    source_checks = [{'source_id': x.get('来源ID'), 'registered_relative_path': x.get('原始位置'),
                      'expected_original': str(external_root / x.get('原始位置', '')),
                      'original_exists_on_this_machine': (external_root / x.get('原始位置', '')).is_file()}
                     for x in registry]
    write('06_盘点与校验/其他四科原件路径核查.json', source_checks)

    package = json.loads((ROOT / '知识库/管理/工作资料/其他四科/打包清单.json').read_text(encoding='utf-8-sig'))
    package_results = []
    for x in package['files']:
        p = ROOT / '知识库/管理/工作资料/其他四科' / x['path']
        package_results.append({'path': x['path'], 'exists': p.is_file(),
                                'hash_matches': p.is_file() and sha(p) == x['sha256']})
    write('06_盘点与校验/20261015打包清单复核.json', package_results)

    pdf_rows = []
    from pypdf import PdfReader
    for p in sorted((ROOT / '知识库/原始资料/飞行原理').rglob('*.pdf')):
        try:
            n, error = len(PdfReader(str(p)).pages), None
        except Exception as exc:
            n, error = None, type(exc).__name__
        pdf_rows.append({'path': p.relative_to(ROOT).as_posix(), 'bytes': p.stat().st_size, 'pages': n,
                         'over_100MB': p.stat().st_size > 100_000_000, 'over_500pages': n is not None and n > 500, 'error': error})
    write('06_盘点与校验/原始PDF大小与页数.json', pdf_rows)

    # Organize five subject entry points without changing IDs or mixed-source references.
    overview = []
    shortcut_targets = []
    for number, (name, code) in enumerate(SUBJECTS, 1):
        folder = OUT / f'01_按科目查找/{number:02d}_{name}'
        folder.mkdir(parents=True)
        if code == 'FXYL':
            base = OUT / '02_当前整理稿_仅本地核对/飞行原理'
            stages = [('知识点', base / '02_知识点/FXYL'), ('题干', base / '03_题干/FXYL'), ('答案与评分依据', base / '04_答案与评分依据/FXYL'),
                      ('原文清洗稿', base / '01_保真清洗稿_仅本地/FXYL')]
            state = '172份知识点、322份题干、322份评分依据；保留首次来源ID；全部待专业审核。10份类别／章节占位稿已排除，仍留原目录。'
        else:
            base = OUT / '02_当前整理稿_仅本地核对/其他四科'
            stages = [('章节索引与知识专题', base / '02_知识点' / code), ('原文清洗稿', base / '01_原文清洗稿_仅本地' / code),
                      ('题目集', base / '03_题目' / code), ('答案编写框架', base / '04_答案与评分依据' / code)]
            state = {'S1-飞行系统': '12份章节索引，31道简答题，尚无参考答案。',
                     'S2-飞行性能': '11份章节索引、1份专题；另有5077个结构化知识块，不能与清洗稿重复计数。',
                     'S3-载物平衡与飞行计划': '11份章节索引、2份专题；另有959个结构化知识块，来源版本需核对。',
                     'S4-航空气象': '7份专题、29道电报题及6道综合题；答案未编写，包含图表和日期冲突待核对。'}[code]
        lines = [f'# {name}资料入口', '', f'2026-10-17本地归集。{state}', '', '这里的“当前”指选用的整理版本，不表示内容已专业审核或已上传女娲。', '']
        for label, p in stages:
            fs = sorted(p.rglob('*.md')) if p.exists() else []
            lines += [f'## {label}（{len(fs)}份Markdown）', '']
            if fs:
                lines += [link(p, '打开文件夹'), '']
                lines += [f'- {link(f)}' for f in fs]
                lines.append('')
                shortcut_targets.append({'destination': str(folder / f'{label}.lnk'), 'target': str(p)})
            else:
                lines += ['当前没有此类文件；不创建示例题或答案补齐。', '']
        if code != 'FXYL' and code != 'S4-航空气象':
            jp = ROOT / '知识库/管理/工作资料/结构化底库' / f'{name}.jsonl'
            lines += ['## 结构化底库', '', link(jp), '', '这是相同来源的另一种表示，不能与总JSONL和SQLite累计为新内容。', '']
        write(folder.relative_to(OUT) / '本科学科目录.md', '\n'.join(lines))
        overview.append((name, state, folder / '本科学科目录.md'))

    root_stats = []
    for name in CORPORA:
        rows = [x for x in inventory if x['path'].startswith(name + '/')]
        root_stats.append({'root': name, 'files': len(rows), 'bytes': sum(x['bytes'] for x in rows), 'extensions': dict(Counter(x['extension'] for x in rows))})
    summary = {'date': '2026-10-17', 'scan_scope': 'D:/yun_duo，排除依赖、隐藏配置及代码运行数据；知识候选另行记录',
               'roots': root_stats, 'inventory_files': len(inventory), 'exact_duplicate_groups': len(duplicates),
               'duplicate_extra_bytes': sum(x['bytes_each'] * (len(x['paths']) - 1) for x in duplicates),
               'snapshot_files': len(copied), 'snapshot_bytes': sum(x['bytes'] for x in copied),
               'image_links': len(references), 'missing_image_links': [x for x in references if x['status'] == 'missing'],
               'package_checked': len(package_results), 'package_mismatches': [x for x in package_results if not x['hash_matches']],
               'registered_source_entries': len(source_checks), 'registered_source_missing_here': sum(not x['original_exists_on_this_machine'] for x in source_checks),
               'sqlite': db_check, 'jsonl': jsonl_checks, 'pdf_over_limits': [x for x in pdf_rows if x['over_100MB'] or x['over_500pages']],
               'created_at': datetime.now().astimezone().isoformat()}
    write('06_盘点与校验/整理清单.json', {'summary': summary, 'copied_files': copied})

    readme = ['# 五科知识库总整理', '', '整理日期：2026-10-17。正式知识库存女娲；本目录是本地查找、核对与后续录入准备入口，尚未上传。', '',
              '## 从这里开始', '', '| 科目 | 当前资料与缺口 | 入口 |', '| --- | --- | --- |']
    readme += [f'| {name} | {state} | {link(p, "打开学科目录")} |' for name, state, p in overview]
    readme += ['', '## 本次实际做了什么', '',
               f'- 扫描整个工作区的资料候选，集中登记{len(inventory)}个知识相关文件；按SHA-256识别字节完全相同的副本，未删除原件。',
               f'- 当前本地核对快照共{len(copied)}个文件，约{summary["snapshot_bytes"]/1048576:.1f}MB，全部逐一比对来源指纹；保留原文、编号、目录结构和必要图表。',
               '- 飞行原理选用当前172份知识点及题干／评分依据；排除旧重跑备份和10份隔离占位稿。其他四科选用10月15日Markdown，不混入Word重复版。',
               '- 原始PDF、SQLite／JSONL、OCR缓存、历史备份保留原位，通过下面入口查找；结构化底库与现有Markdown不是额外学科或新的独立内容。',
               '- 当前知识稿／章节索引共216份：172份飞行原理知识点＋34份其他四科章节索引＋10份专题。索引不算已写完的知识主题。',
               '- 飞行原理有322对题干与评分依据；其他四科有3个题目集共66题，参考答案缺失，不把两种题目存储单位直接相加为文件数。', '',
               '## 文件夹说明', '',
               '| 文件夹 | 用途 |', '| --- | --- |',
               '| 01_按科目查找 | 五科学科目录和本地文件夹快捷方式 |',
               '| 02_当前整理稿_仅本地核对 | 实际复制的当前Markdown、管理记录和附件，保留相对引用 |',
               '| 03_原始资料入口 | 原始飞行原理目录与其他四科缺原件说明 |',
               '| 04_结构化底库与历史入口 | SQLite／JSONL、OCR中间产物、Word和旧备份入口 |',
               '| 05_女娲录入准备 | 平台录入建议、现有缺口；没有将未经审核资料放成可上传包 |',
               '| 06_盘点与校验 | 全文件清单、指纹、重复、复制清单、数据库与图片校验 |', '',
               '## 当前核查结论', '',
               f'- SQLite只读integrity_check：{db_check["integrity_check"]}；{db_check["sources"]}条来源、{db_check["chunks"]}个知识块。三份分科JSONL与总JSONL逐条比对，结果见校验报告。',
               f'- Markdown图片引用检查{len(references)}处，其中本地缺失{len(summary["missing_image_links"])}处；具体位置见校验报告。',
               f'- 10月15日包内清单复查{len(package_results)}项，指纹不一致或缺失{len(summary["package_mismatches"])}项。',
               f'- 其他四科登记的{len(source_checks)}项来源原件有{summary["registered_source_missing_here"]}项在本机登记路径不存在；本地清洗稿与附件仍在，不代表原始文件丢失。', '',
               '完整问题与处理次序：' + link(OUT / '05_女娲录入准备/待处理事项.md') + '。', '',
               '本目录是固定日期快照。继续整理时优先修改原整理目录；快照如需刷新，应先确认人工改动并重新生成指纹，不在多个副本中同时维护。']
    write('00_先看这里.md', '\n'.join(readme) + '\n')

    raw = ['# 原始资料入口', '', link(ROOT / '知识库/原始资料/飞行原理', '飞行原理原始PDF／Word目录'), '',
           '其他四科登记原始根目录：`C:/Users/LOCAL_USER/Desktop/fxy`，本机不存在。本次仅找到复制进工作区的清洗稿、附件与结构化底库，未找到完整四科原件集合。', '',
           '没有猜测替换来源位置。来源详情与路径核查保留在06目录；需补回原始根目录后按登记指纹匹配。', '',
           '| 原始PDF | 页数 | MB | 女娲截图限制检查 |', '| --- | ---: | ---: | --- |']
    for x in pdf_rows:
        state = '；'.join(t for flag, t in [(x['over_100MB'], '超过100MB'), (x['over_500pages'], '超过500页')] if flag) or '按100MB十进制和500页检查未超限；实际以上传提示为准'
        raw.append(f'| {link(ROOT / x["path"])} | {x["pages"]} | {x["bytes"]/1048576:.2f} | {state} |')
    write('03_原始资料入口/原件目录与PDF限制.md', '\n'.join(raw) + '\n')

    history = ['# 结构化底库、历史与重复说明', '',
               '- ' + link(ROOT / '知识库/管理/工作资料/结构化底库', '三科SQLite／JSONL底库') + '：总JSONL6092条与三份分科JSONL属于同一批内容；不同时录入重复版本。',
               '- ' + link(ROOT / 'tools/_ocr_data', '飞行原理OCR中间文件') + '：仅用于回查，不是当前知识正文。',
               '- ' + link(ROOT / 'tools/_ocr_scratch', 'OCR临时恢复记录') + '：保留原位。',
               '- ' + link(ROOT / '知识库/管理/工作资料/飞行原理/_旧产物_重跑前备份_20261013', '飞行原理历史重跑备份') + '：不与当前知识稿混用。',
               '- ' + link(ROOT / '知识库/管理/工作资料/飞行原理/02_知识点/_隔离_占位初稿(C10_C11)', '10份隔离占位稿') + '：不是审核知识主题。',
               '- ' + link(ROOT / '知识库/管理/工作资料/其他四科/Word版_照片视频不变', 'Word副本') + '：保留供对照，实际同步状态需核对；当前本地核对集合选择Markdown。', '',
               f'全范围找到{len(duplicates)}组字节完全相同的文件；额外副本字节合计约{summary["duplicate_extra_bytes"]/1048576:.1f}MB。只做登记，没有删除。',
               '不同格式或不同版本的文件即使名称相近也不自动视为相同内容；SQLite、分科JSONL与清洗稿的语义重叠另行说明。', '',
               link(OUT / '06_盘点与校验/字节完全相同的文件组.json', '全部完全重复分组')]
    write('04_结构化底库与历史入口/重复与版本说明.md', '\n'.join(history) + '\n')

    problems = ['# 待处理事项与本次结果', '',
                '1. 其他四科原始根目录当前不可用：已有清洗与图片能阅读，但公式、性能表和出处原页的全面回查需要补回原件。',
                '2. 专业审核尚未完成：飞行原理172份知识稿与其他四科10份专题不能自动标成审核通过。34份章节索引主要用于找来源，仍需按学习问题编排。',
                '3. 其他四科66题缺参考答案，3份答案文件仅为编写框架；飞行原理322份评分依据也需逐题专业核对。',
                '4. 最新资料验收记录列有气象日期、原表数值与编码冲突，以及旧PPT当前编辑顺序未还原的问题，须保留并核对。',
                '5. 平台目的地已由用户确认为女娲；历史源文档的“目的地待定”是旧记录，不再作为当前技术选择。逐来源的使用范围、专业审核、模型与自建服务器数据流仍分别核对。',
                '6. 本轮未上传、未改知识内容、未生成模型答案，也未把当前整理快照包装成正式生产知识库。', '',
                '## 本轮机器核查', '', f'- 源文件扫描：{len(inventory)}个；当前核对快照：{len(copied)}个，逐一SHA-256相同。',
                f'- 图片引用：{len(references)}处；缺失：{len(summary["missing_image_links"])}处。',
                f'- 既有打包清单：{len(package_results)}项；差异：{len(summary["package_mismatches"])}项。',
                f'- 原始PDF超过截图页数或保守大小阈值：{len(summary["pdf_over_limits"])}份；详见原件目录。', '',
                '## 图片引用缺口', '']
    problems += [f'- `{x["file"]}` → `{x["target"]}`' for x in summary['missing_image_links']] or ['无缺失。']
    problems += ['', '## 既有清单差异', '']
    problems += [f'- `{x["path"]}`：存在={x["exists"]}，指纹相同={x["hash_matches"]}。不擅自用旧清单覆盖当前文件。' for x in summary['package_mismatches']] or ['无差异。']
    write('05_女娲录入准备/待处理事项.md', '\n'.join(problems) + '\n')
    write('05_女娲录入准备/录入次序与分库建议.md', '''# 女娲录入次序与分库建议

目的地：女娲平台知识库。用户2026-10-16截图流程为“添加内容→上传→创建设置→数据处理”。截图显示最多300文件、每文件不超过100MB、PDF最多500页；实际上传时以平台当前提示为准。

本目录仅本地准备，没有自动导出或上传资料。后续优先从五科学科目录选择已审核且使用范围明确的内容，而不是拖入整个总整理文件夹。

建议按五科组织知识库，保持科目标签与来源版本。用于学生问答的知识与题目参考答案、评分依据分开控制；不能仅因目录分开就假定平台权限隔离已经成立，需实际验证节点可见范围。

1. 飞行原理：先核对172份知识稿，再按专题选择；题干和答案不混入学生普通知识检索。
2. 飞行系统、飞行性能、载物平衡与飞行计划：章节索引只作定位；结合已有专题和清洗稿精炼学习主题，核对原页后进入平台。
3. 航空气象：7份专题结合原图核对，电报与综合题等参考答案补齐后再启用练习评分。
4. 含图Markdown上传后必须验证平台能否处理相对图片附件；本地图片链接正常不代表平台上传后也能显示。未验证前不把图片题当成可用功能。
5. SQLite、总JSONL与分科JSONL是同源表示；若选择Markdown录入，不再叠加这些文件造成重复召回。当前平台能否识别JSONL记录结构尚未验证。
6. 管理日志、OCR缓存、脚本、历史备份、Word副本、待审登记和机器校验JSON留在本地，不进入学生检索库。

录入后逐项核对：实际分段、公式／单位、图表、来源定位、空检索、版本区分、答案权限、工作流输入输出及正式发布态。
''')

    shortcut_targets += [
        {'destination': str(OUT / '03_原始资料入口/飞行原理原始资料.lnk'), 'target': str(ROOT / '知识库/原始资料/飞行原理')},
        {'destination': str(OUT / '04_结构化底库与历史入口/SQLite与JSONL底库.lnk'), 'target': str(ROOT / '知识库/管理/工作资料/结构化底库')},
        {'destination': str(OUT / '04_结构化底库与历史入口/Word副本_仅对照.lnk'), 'target': str(ROOT / '知识库/管理/工作资料/其他四科/Word版_照片视频不变')},
        {'destination': str(OUT / '04_结构化底库与历史入口/历史重跑备份_不录入.lnk'), 'target': str(ROOT / '知识库/管理/工作资料/飞行原理/_旧产物_重跑前备份_20261013')},
    ]
    write('06_盘点与校验/快捷方式目标.json', shortcut_targets)
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--verify', action='store_true')
    args = parser.parse_args()
    if args.verify:
        raise SystemExit(verify())
    main()
