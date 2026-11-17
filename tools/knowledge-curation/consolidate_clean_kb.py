"""Clean retrieval content; keep source/audit material outside the upload tree."""
from pathlib import Path
from collections import Counter
import hashlib, json, re
from html import escape

ROOT = Path(__file__).resolve().parents[2]
KB = ROOT / '知识库'
P = ROOT / '知识库/管理/工作资料/飞行原理'
L = ROOT / '知识库/管理/工作资料/其他四科'
SKIP_SECTIONS = {'来源与版本', '来源及版本', '来源名称补充', '来源、版本与定位', '相关知识点', '相关主题', '后续处理', '本章资料范围'}
TEMPLATES = ('本条以概念、条件和资料定位说明为主', '未设置无依据的关联', '以上为对应本地资料的复核位置',
             '整理说明与公式规范化属于', '本条为AI整理', '本条尚缺', '本地资料未提供', '原图核对入口',
             '本页无独立公式', '无独立公式', '原页无计算公式', '本文件不提供', '本条未附',
             '此处不附', '原页没有完整燃油计划公式')
META = re.compile(r'AI整理|AI 原|AI核对|专业审核|教员审核|上传范围|可导出|指纹|审核状态|来源ID|本地核对|核对原页|待核对|待人工|未专业|未审核|OCR|原图核对|00_管理|01_保真|01_原文|05_本地')


def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def scrub(s):
    s = re.sub(r'<!--.*?-->', '', s)
    s = re.sub(r'【来源[:：].*?】', '', s)
    s = re.sub(r'[（(]SRC-[^）)]*[）)]', '', s)
    s = re.sub(r'SRC-[A-Z0-9]+(?:-[A-Z0-9]+)*[^；。\n]*[；。]?', '', s)
    s = re.sub(r'KP-(?:C\d+-\d+|S\d-(?:CH)?\d+)\s*', '', s)
    s = re.sub(r'[（(][^）)]*(?:OCR|未专业|AI 原图|引用前|核对原页|纵向合并)[^）)]*[）)]', '', s)
    s = re.sub(r'\[原始EMF\]\([^)]+\)', '', s)
    s = re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', s)
    s = re.sub(r'\b(?:CAFUC|CA FUC)\b', '', s)
    s = re.sub(r'飞行力学教研室|飞行技术学院飞行力学教研室', '', s)
    s = re.sub(r'\s+[；，。]\s*[；，。]', '。', s)
    s = re.sub(r' {2,}', ' ', s)
    s = s.replace('本地课件以C919介绍我国干线民用飞机研制，并记载其2017年5月5日首飞；相邻课件以长期奋斗、攻关、吃苦和奉献阐释大飞机精神。',
                  'C919于2017年5月5日首飞。大飞机精神包括长期奋斗、攻关、吃苦和奉献。')
    s = s.replace('本地课件以C919融合式翼梢小翼说明有限翼展机翼的气动设计，并联系大飞机精神。', 'C919采用融合式翼梢小翼。')
    return s.strip()


def clean(source, topic):
    raw = source.read_text(encoding='utf-8-sig')
    raw = re.sub(r'\A---\s*\n.*?\n---\s*\n', '', raw, flags=re.S)
    lines = raw.splitlines()
    title = next((s[2:].strip() for s in lines if s.startswith('# ')), source.stem)
    title = re.sub(r'^KP-[\w-]+\s+', '', title)
    title = re.sub(r'^\d+-第', '第', title)
    out, removed, assets = [], [], {}
    skip = False
    seen, buffer = set(), []

    def flush():
        if not buffer:
            return
        block = '\n'.join(buffer).strip()
        buffer.clear()
        normalized = re.sub(r'\s+', '', block)
        if normalized and normalized not in seen:
            seen.add(normalized)
            out.extend([block, ''])

    for line in lines:
        original = line
        line = line.strip()
        if line.startswith('## '):
            flush()
            heading = line[3:].strip()
            if META.search(heading):
                removed.append(original)
                continue
            skip = heading in SKIP_SECTIONS
            if skip:
                removed.append(original)
                continue
            if re.fullmatch(r'第\s*\d+\s*页', heading):
                continue
            if heading.startswith('原表 '):
                heading = '气象术语与符号'
            out.extend(['## ' + heading, ''])
            continue
        if skip:
            if line:
                removed.append(original)
            continue
        if line.startswith('# '):
            continue
        if not line:
            flush()
            continue
        if line.startswith('>') or line.startswith('<!--') or line.startswith('学科：'):
            removed.append(original)
            continue
        if any(t in line for t in TEMPLATES):
            removed.append(original)
            continue
        # Extract image dependencies before removing source/processing labels.
        def image(m):
            path = (source.parent / m.group(2).strip().strip('<>')).resolve()
            if not path.is_file():
                raise RuntimeError(f'图片缺失：{path}')
            token = f'@@IMAGE{len(assets) + 1}@@'
            assets[token] = str(path)
            return token
        line = re.sub(r'!\[([^\]]*)\]\(([^)]+)\)', image, line)
        # Remove source-table row coordinates without removing substantive columns.
        if line.startswith('|'):
            cells = [c.strip() for c in line.strip('|').split('|')]
            if cells and (cells[0] == '原表行' or re.fullmatch(r'T\d+-R\d+', cells[0])):
                cells = cells[1:]
            cells = [re.sub(r'^单元格 C\d+$', '', c) for c in cells]
            cells = [scrub(c.replace('<br>', ' ')) for c in cells]
            cells = [c.replace('（纵向合并起点）', '').replace('（纵向合并延续）', '') for c in cells]
            line = '| ' + ' | '.join(cells) + ' |'
            if not any(c and not re.fullmatch('[-:]+', c) for c in cells):
                continue
        else:
            line = scrub(line)
        if META.search(line):
            # Keep the actual scientific statement, remove only the processing sentence.
            sentences = re.split(r'(?<=[。！？])', line)
            kept = [s for s in sentences if s.strip() and not META.search(s)]
            removed.append(original)
            line = ''.join(kept).strip()
        if not line or re.fullmatch(r'[\d\s\-—_·]+', line):
            continue
        if not topic and len(line) < 55 and re.search(r'本章主要内容|学习目标|目录|课程编号|学时/学分|先修课程|开课教研室|教学形式|结业要求', line):
            removed.append(original)
            continue
        if line == title:
            continue
        if topic and '；' in line and all(t.strip('。； ') == title for t in line.split('；') if t.strip('。； ')):
            continue
        buffer.append(line)
    flush()
    # Remove headings left empty after removing the administrative/template paragraphs.
    text = '\n'.join(out)
    text = re.sub(r'^## [^\n]+\n(?:\s*\n)*(?=## |\Z)', '', text, flags=re.M)
    text = re.sub(r'\n{3,}', '\n\n', text).strip()
    if not text:
        return None
    return title, '# ' + title + '\n\n' + text + '\n', assets, removed


def render_pdf(text, assets, target):
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Image, Spacer, Table, TableStyle
    from reportlab.lib import colors
    font = 'KBChinese'
    if font not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont(font, r'C:\Windows\Fonts\msyh.ttc', subfontIndex=0))
        pdfmetrics.registerFontFamily(font, normal=font, bold=font, italic=font, boldItalic=font)
    styles = {k: ParagraphStyle(k, fontName=font, fontSize=z, leading=l, wordWrap='CJK', spaceAfter=7, keepWithNext=(k != 'body'))
              for k, z, l in [('title', 17, 24), ('head', 12, 18), ('body', 10, 15)]}
    flow, para, rows = [], [], []
    width = A4[0] - 88

    def inline(s):
        s = escape(s.replace('−', '-'))
        return re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', s).replace('`', '')

    def picture(token, w=width, h=330):
        image = Image(assets[token])
        ratio = min(w / image.imageWidth, h / image.imageHeight, 1)
        image.drawWidth = image.imageWidth * ratio
        image.drawHeight = image.imageHeight * ratio
        return image

    def cell(s, w):
        blocks = []
        for part in re.split(r'(@@IMAGE\d+@@)', s):
            if part in assets:
                blocks.append(picture(part, w - 10, 90))
            elif part.strip():
                blocks.append(Paragraph(inline(part), styles['body']))
        return blocks or ''

    def flush():
        if para:
            block = ' '.join(para)
            for part in re.split(r'(@@IMAGE\d+@@)', block):
                if part in assets:
                    flow.extend([picture(part), Spacer(1, 8)])
                elif part.strip():
                    flow.append(Paragraph(inline(part), styles['body']))
            para.clear()

    def flush_table():
        if not rows:
            return
        n = max(map(len, rows))
        widths = [width / n] * n
        # Never let a giant OCR table cell cause an unbreakable page-sized row.
        if any(max(map(len, row), default=0) > 1800 for row in rows):
            for row in rows:
                for content in row:
                    para.append(content)
                flush()
        else:
            cells = [[cell(s, widths[i]) for i, s in enumerate(row + [''] * (n - len(row)))] for row in rows]
            t = Table(cells, colWidths=widths, repeatRows=1, hAlign='LEFT')
            t.setStyle(TableStyle([('VALIGN', (0, 0), (-1, -1), 'TOP'), ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#F3F4F5')),
                                   ('LINEBELOW', (0, 0), (-1, -1), .3, colors.HexColor('#DDDDDD')),
                                   ('LEFTPADDING', (0, 0), (-1, -1), 5), ('RIGHTPADDING', (0, 0), (-1, -1), 5)]))
            flow.extend([t, Spacer(1, 9)])
        rows.clear()

    for line in text.splitlines():
        line = line.strip()
        if line.startswith('|') and line.endswith('|'):
            flush()
            data = [s.strip() for s in line[1:-1].split('|')]
            if not all(re.fullmatch('[-:]+', s) for s in data):
                rows.append(data)
            continue
        flush_table()
        if line.startswith('# '):
            flush(); flow.append(Paragraph(inline(line[2:]), styles['title']))
        elif line.startswith('## '):
            flush(); flow.append(Paragraph(inline(line[3:]), styles['head']))
        elif line:
            para.append(line)
        else:
            flush()
    flush_table(); flush()
    SimpleDocTemplate(str(target), pagesize=A4, leftMargin=44, rightMargin=44, topMargin=38, bottomMargin=38,
                      title=text.splitlines()[0][2:], author='').build(flow)


def main():
    upload = KB / '上传女娲'
    admin = KB / '管理'
    if upload.exists():
        raise SystemExit('上传目录已存在，拒绝覆盖人工修改。')
    admin.mkdir(parents=True, exist_ok=True)
    jobs = [(p, '飞行原理', True) for p in sorted((P / '02_知识点/FXYL').rglob('*.md'))]
    for d in sorted((L / '01_原文清洗稿_仅本地').iterdir()):
        if d.is_dir():
            for p in sorted(d.glob('*.md')):
                sid = p.name.split('_')[0]
                if sid not in {'SRC-P085', 'SRC-M12', 'SRC-M13', 'SRC-M14'}:
                    jobs.append((p, d.name.split('-', 1)[1], False))
    for p in sorted((L / '02_知识点').rglob('*.md')):
        if '-CH' not in p.name:
            jobs.append((p, p.parent.name.split('-', 1)[1], True))
    mapping, audits, omitted = [], [], []
    for source, subject, topic in jobs:
        result = clean(source, topic)
        if result is None:
            omitted.append(str(source))
            continue
        title, text, assets, removed = result
        directory = upload / subject
        directory.mkdir(parents=True, exist_ok=True)
        filename = source.stem if subject == '飞行原理' else re.sub(r'^SRC-[A-Z0-9]+_', '', source.stem)
        filename = re.sub(r'[<>:"/\\|?*]', '_', filename).rstrip('. ')
        target = directory / (filename + ('.pdf' if assets else '.md'))
        if target.exists():
            target = directory / (filename + '_' + source.stem.split('_')[0] + target.suffix)
        if assets:
            render_pdf(text, assets, target)
        else:
            target.write_text(text, encoding='utf-8')
        # Keep the renderer input and removal audit out of retrieval.
        preview = admin / '正文核对' / subject / (target.stem + '.md')
        preview.parent.mkdir(parents=True, exist_ok=True)
        preview.write_text(text, encoding='utf-8')
        mapping.append({'subject': subject, 'source': source.relative_to(ROOT).as_posix(), 'source_sha256': sha(source),
                        'upload_file': target.relative_to(KB).as_posix(), 'upload_sha256': sha(target),
                        'review': '用户2026-10-17确认已审核；未冒称为独立专家复审', 'images': assets})
        audits.append({'file': target.relative_to(KB).as_posix(), 'removed': removed})
        print(subject, target.name, flush=True)
    (admin / '来源与文件对应.json').write_text(json.dumps(mapping, ensure_ascii=False, indent=2), encoding='utf-8')
    (admin / '清理记录.json').write_text(json.dumps(audits, ensure_ascii=False, indent=2), encoding='utf-8')
    (admin / '空正文排除记录.json').write_text(json.dumps(omitted, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'counts': dict(Counter(x['subject'] for x in mapping)), 'total': len(mapping),
                      'pdf': sum(x['upload_file'].endswith('.pdf') for x in mapping), 'empty_excluded': len(omitted)}, ensure_ascii=False))


if __name__ == '__main__':
    main()
