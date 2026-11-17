"""Collect the complete existing four-subject material set without dropping source drafts."""
from pathlib import Path
import hashlib
import json
import re
import shutil
import zipfile

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / '知识库/管理/工作资料/其他四科'
OUT = ROOT / '知识库/管理/历史整理/四科归集包_20261017'
SUBJECTS = [('S1-飞行系统', '01_飞行系统'), ('S2-飞行性能', '02_飞行性能'),
            ('S3-载物平衡与飞行计划', '03_载物平衡与飞行计划'), ('S4-航空气象', '04_航空气象')]
STAGES = ['01_原文清洗稿_仅本地', '02_知识点', '03_题目', '04_答案与评分依据']


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def main():
    if OUT.exists():
        raise SystemExit('输出目录已存在，拒绝覆盖。')
    OUT.mkdir()
    overview = ['# 其他四科完整资料', '', '本次补齐现有原文清洗稿、章节索引、专题、题目、评分框架及其图片依赖。此前182份包是精选知识点候选，不是其他四科全量资料。', '',
                '这里的“完整”指现有工作区这批材料全部归集，不表示原始PDF齐全、专业审核通过或课程内容全部覆盖。', '',
                '| 科目 | 来源清洗稿 | 章节索引与专题 | 题目集 | 答案框架 | 文件夹 |', '| --- | ---: | ---: | ---: | ---: | --- |']
    all_rows = []
    for code, folder in SUBJECTS:
        dest = OUT / folder
        dest.mkdir()
        docs = []
        stats = {}
        images = set()
        for stage in STAGES:
            paths = sorted((SRC / stage / code).glob('*.md'))
            stats[stage] = len(paths)
            for source in paths:
                relative = source.relative_to(SRC)
                target = dest / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, target)
                assert sha(source) == sha(target)
                docs.append(target)
                all_rows.append({'subject': code, 'type': stage, 'source': source.relative_to(ROOT).as_posix(),
                                 'file': target.relative_to(OUT).as_posix(), 'sha256': sha(target)})
                for match in re.finditer(r'!\[[^\]]*\]\(([^)]+)\)', source.read_text(encoding='utf-8-sig')):
                    raw = match.group(1).strip().strip('<>')
                    if re.match(r'^https?://', raw):
                        continue
                    image = (source.parent / raw).resolve()
                    assert image.is_file(), image
                    assert image.is_relative_to(SRC / '05_本地附件'), image
                    images.add(image)
        for image in sorted(images):
            target = dest / image.relative_to(SRC)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(image, target)
            assert sha(image) == sha(target)
            all_rows.append({'subject': code, 'type': '图片附件', 'source': image.relative_to(ROOT).as_posix(),
                             'file': target.relative_to(OUT).as_posix(), 'sha256': sha(target)})
        # Include already verified self-contained PDFs as an alternative for their three topics.
        old = ROOT / '知识库/管理/历史整理/专题录入包_20261017/01_按科目选择文件_待审核'
        matches = list(old.glob(f'*{code.split("-", 1)[1]}*/批次01/*.pdf'))
        for source in matches:
            target = dest / '06_图文专题PDF_与同ID的MD二选一' / source.name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            all_rows.append({'subject': code, 'type': '已检查图文PDF替代格式', 'source': source.relative_to(ROOT).as_posix(),
                             'file': target.relative_to(OUT).as_posix(), 'sha256': sha(target)})
        missing = []
        image_count = 0
        for p in docs:
            for m in re.finditer(r'!\[[^\]]*\]\(([^)]+)\)', p.read_text(encoding='utf-8-sig')):
                image_count += 1
                if not (p.parent / m.group(1).strip().strip('<>')).is_file():
                    missing.append(str(p))
        assert not missing, missing
        text = [f'# {code.split("-", 1)[1]}实际文件', '', '本文件夹收齐这批资料的现有文件，按原目录保留编号和图片引用。源稿状态未改变，未实际上传女娲。', '',
                '## 文件数量', '', f'- 来源清洗稿：{stats[STAGES[0]]}份。', f'- 章节索引及知识专题：{stats[STAGES[1]]}份。',
                f'- 题目集：{stats[STAGES[2]]}份。', f'- 答案编写框架：{stats[STAGES[3]]}份；缺答案的框架不能用于评分。',
                f'- 正文引用的图片：{len(images)}个文件，{image_count}处引用全部检查通过。', '',
                '## 具体文件', '']
        text += [f'- [{p.name}](<{p.relative_to(dest).as_posix()}>)' for p in docs]
        text += ['', '## 女娲选择文件时', '',
                 '先区分目的：01是现有课程来源文字，02含章节定位索引和少量知识专题；03是题目，04是评分框架。不要把题目、答案、清单、Word副本和历史记录混入学生普通知识库。',
                 '资料仍未专业审核，源稿保留原有用途限制；逐来源范围未核实前不得将整包作为公开发布语料。',
                 'ZIP用于本地解压，不直接上传ZIP。纯文字MD可按相应使用范围录入；带图MD与05附件已在本地保留相对路径，但女娲不一定保留这种路径关系，须验证实际解析。06中的PDF已嵌图，与同ID的MD二选一，不重复导入。',
                 '完整课程PDF原件未在本机找到，本包不能冒充原始PDF集合。']
        (dest / '00_文件目录与使用说明.md').write_text('\n'.join(text) + '\n', encoding='utf-8')
        archive = OUT / (folder + '.zip')
        with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
            for p in sorted(dest.rglob('*')):
                if p.is_file():
                    z.write(p, p.relative_to(OUT).as_posix())
        with zipfile.ZipFile(archive) as z:
            assert z.testzip() is None
        vals = [stats[x] for x in STAGES]
        overview.append(f'| {code.split("-",1)[1]} | {vals[0]} | {vals[1]} | {vals[2]} | {vals[3]} | [{folder}](<{folder}/00_文件目录与使用说明.md>) |')
        print(json.dumps({'subject': code, 'counts': stats, 'image_files': len(images), 'pdfs': len(matches), 'zip': str(archive), 'zip_bytes': archive.stat().st_size}, ensure_ascii=False))
    assert sum(r['type'] == STAGES[0] for r in all_rows) == 125
    assert sum(r['type'] == STAGES[1] for r in all_rows) == 44
    (OUT / '00_四科文件总目录.md').write_text('\n'.join(overview) + '\n', encoding='utf-8')
    (OUT / '文件指纹清单_不要上传.json').write_text(json.dumps(all_rows, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    main()
