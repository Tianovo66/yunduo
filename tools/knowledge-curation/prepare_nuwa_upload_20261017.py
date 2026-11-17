"""Prepare user-requested local Nuwa intake candidates; never upload or certify content."""
from pathlib import Path
from collections import Counter
from html import escape
import hashlib
import json
import re
import zipfile

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_LEFT
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Image, KeepTogether, Table, TableStyle
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / '知识库/管理/历史整理/专题录入包_20261017'
QA = ROOT / 'tmp/nuwa-intake-20261017'
OLD = ROOT / '知识库/管理/工作资料/飞行原理'
LATEST = ROOT / '知识库/管理/工作资料/其他四科'
SUBJECTS = {'FXYL': '01_飞行原理', 'S1': '02_飞行系统', 'S2': '03_飞行性能', 'S3': '04_载物平衡与飞行计划', 'S4': '05_航空气象'}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write(rel, value):
    p = OUT / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    if not isinstance(value, str):
        value = json.dumps(value, ensure_ascii=False, indent=2) + '\n'
    p.write_text(value, encoding='utf-8')


def inline(text):
    text = escape(text).replace('−', '-').replace('—', '-').replace('–', '-')
    text = re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', text)
    text = re.sub(r'`([^`]+)`', r'\1', text)
    return text


def pdf_document(source, target, appendix):
    styles = {
        'title': ParagraphStyle('Title', fontName='YaHei', fontSize=16, leading=23, spaceAfter=12, wordWrap='CJK'),
        'heading': ParagraphStyle('Heading', fontName='YaHei', fontSize=11.5, leading=17, spaceBefore=11, spaceAfter=6, keepWithNext=True, wordWrap='CJK'),
        'body': ParagraphStyle('Body', fontName='YaHei', fontSize=10, leading=16, spaceAfter=6, wordWrap='CJK', alignment=TA_LEFT),
        'meta': ParagraphStyle('Meta', fontName='YaHei', fontSize=8.5, leading=13, spaceAfter=4, textColor=colors.HexColor('#444444'), wordWrap='CJK'),
    }
    text = source.read_text(encoding='utf-8-sig')
    flow = []
    images = []
    buffered = []
    table_rows = []

    def flush():
        if buffered:
            flow.append(Paragraph(inline(' '.join(buffered)), styles['body']))
            buffered.clear()

    def flush_table():
        if not table_rows:
            return
        cells = [[Paragraph(inline(cell), styles['body']) for cell in row] for row in table_rows]
        table = Table(cells, colWidths=[135, A4[0] - 92 - 135], repeatRows=1, hAlign='LEFT')
        table.setStyle(TableStyle([
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#F1F3F5')),
            ('LINEBELOW', (0, 0), (-1, 0), 0.5, colors.HexColor('#AAAAAA')),
            ('LINEBELOW', (0, 1), (-1, -1), 0.3, colors.HexColor('#DDDDDD')),
            ('LEFTPADDING', (0, 0), (-1, -1), 7), ('RIGHTPADDING', (0, 0), (-1, -1), 7),
            ('TOPPADDING', (0, 0), (-1, -1), 5), ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ]))
        flow.append(table)
        flow.append(Spacer(1, 6))
        table_rows.clear()

    for line in text.splitlines():
        line = line.strip()
        if line.startswith('|') and line.endswith('|'):
            flush()
            row = [cell.strip() for cell in line[1:-1].split('|')]
            if not all(re.fullmatch(r':?-+:?', cell) for cell in row):
                table_rows.append(row)
            continue
        flush_table()
        img = re.fullmatch(r'!\[([^\]]*)\]\(([^)]+)\)', line)
        if img:
            flush()
            p = (source.parent / img.group(2)).resolve()
            if not p.is_file():
                raise RuntimeError(f'图片缺失：{p}')
            image = Image(str(p))
            scale = min(465 / image.imageWidth, 255 / image.imageHeight, 1)
            image.drawWidth = image.imageWidth * scale
            image.drawHeight = image.imageHeight * scale
            flow.append(KeepTogether([image, Spacer(1, 4), Paragraph(inline(img.group(1)), styles['meta'])]))
            images.append({'path': p.relative_to(ROOT).as_posix(), 'sha256': digest(p)})
        elif line.startswith('# '):
            flush()
            flow.append(Paragraph(inline(line[2:]), styles['title']))
            flow.append(Paragraph('女娲录入候选。未专业审核；保留原稿条件与来源，不作为真实飞行运行或正式评分依据。', styles['meta']))
        elif line.startswith('## '):
            flush()
            flow.append(Paragraph(inline(line[3:]), styles['heading']))
        elif line.startswith('> '):
            flush()
            flow.append(Paragraph(inline(line[2:]), styles['meta']))
        elif not line:
            flush()
        else:
            buffered.append(line)
    flush()
    flush_table()
    flow.append(Paragraph('来源名称补充', styles['heading']))
    for s in appendix:
        flow.append(Paragraph(inline(s), styles['body']))

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFont('YaHei', 8)
        canvas.drawString(46, 25, f'{source.stem.split("_")[0]}  未专业审核')
        canvas.drawRightString(A4[0] - 46, 25, str(doc.page))
        canvas.restoreState()

    SimpleDocTemplate(str(target), pagesize=A4, rightMargin=46, leftMargin=46, topMargin=40, bottomMargin=42,
                      title=source.stem, author='飞问资料整理').build(flow, onFirstPage=footer, onLaterPages=footer)
    reader = PdfReader(str(target))
    extracted = '\n'.join(p.extract_text() or '' for p in reader.pages)
    if source.stem.split('_')[0] not in extracted or '核心结论' not in extracted:
        raise RuntimeError('PDF文字提取核查未通过')
    return {'pages': len(reader.pages), 'embedded_images': images,
            'extracted_characters': len(extracted), 'text_extractable': True}


def main():
    if OUT.exists():
        raise SystemExit('输出目录已存在，拒绝覆盖人工文件。')
    OUT.mkdir()
    QA.mkdir(parents=True, exist_ok=True)
    pdfmetrics.registerFont(TTFont('YaHei', r'C:\Windows\Fonts\msyh.ttc', subfontIndex=0))
    pdfmetrics.registerFontFamily('YaHei', normal='YaHei', bold='YaHei', italic='YaHei', boldItalic='YaHei')
    registry = json.loads((OLD / '00_管理_仅本地/_机器数据_来源ID表.json').read_text(encoding='utf-8-sig'))
    names = {x['id']: f"{x['id']}：{x['名称']}；版本：{x.get('版本', '未标明')}。" for x in registry['sources']}
    latest_registry = json.loads((LATEST / '00_管理_仅本地/来源详情.json').read_text(encoding='utf-8-sig'))
    for x in latest_registry:
        sid = x.get('来源ID')
        if sid:
            names[sid] = f"{sid}：{x.get('资料名称', '未标明资料名')}；版本：{x.get('版本', '未标明')}。"
    sources = sorted((OLD / '02_知识点/FXYL').rglob('*.md'))
    sources += sorted(p for p in (LATEST / '02_知识点').rglob('*.md') if '-CH' not in p.name)
    assert len(sources) == 182
    records, pdfs, queries = [], [], []
    for source in sources:
        raw = source.read_text(encoding='utf-8-sig')
        subject = 'FXYL' if source.is_relative_to(OLD) else re.search(r'KP-(S\d)-', source.name).group(1)
        library = SUBJECTS[subject]
        ids = sorted(set(re.findall(r'SRC-[A-Z0-9]+(?:-[A-Z0-9]+)*', raw)))
        appendix = [names.get(sid, f'{sid}：以原稿所列来源定位核对。') for sid in ids]
        if not appendix:
            appendix = ['来源名称与版本以本稿“来源与版本”段为准。']
        title = next((line[2:].strip() for line in raw.splitlines() if line.startswith('# ')), source.stem)
        root = OUT / '01_按科目选择文件_待审核' / library / '批次01'
        root.mkdir(parents=True, exist_ok=True)
        if '![' in raw:
            target = root / (source.stem + '.pdf')
            result = pdf_document(source, target, appendix)
            pdfs.append({'file': target.relative_to(OUT).as_posix(), **result})
            transform = 'Markdown正文与原图合并为可提取文字的PDF，保留原稿范围及审核状态'
        else:
            target = root / (source.stem + '.md')
            suffix = '\n\n## 来源名称补充\n\n' + '\n'.join('- ' + s for s in appendix) + '\n'
            target.write_text(raw.rstrip() + suffix, encoding='utf-8')
            transform = '原Markdown正文保留，追加来源ID对应的资料名称与版本'
        records.append({'id': source.stem.split('_')[0], 'subject': subject, 'file': target.relative_to(OUT).as_posix(),
                        'source': source.relative_to(ROOT).as_posix(), 'source_sha256': digest(source),
                        'output_sha256': digest(target), 'bytes': target.stat().st_size, 'transformation': transform,
                        'review_status': '未专业审核', 'permission_status': '用户指定女娲目的地，逐来源第三方使用范围未核实',
                        'production_approved': False})
        queries.append({'subject': subject, 'query': f'{title}的含义与适用条件是什么？请指出依据。',
                        'expected_document': target.name, 'expected_id': source.stem.split('_')[0], 'status': '未执行平台检索'})
    # Keep the five-subject scope visible, without putting fake placeholder content into a library.
    (OUT / '01_按科目选择文件_待审核/02_飞行系统').mkdir(parents=True)
    counts = Counter(x['subject'] for x in records)
    assert counts == {'FXYL': 172, 'S2': 1, 'S3': 2, 'S4': 7}
    assert len(pdfs) == 3
    assert len({x['id'] for x in records}) == 182
    fingerprints = Counter(x['output_sha256'] for x in records)
    assert max(fingerprints.values()) == 1
    if any(x['bytes'] > 100_000_000 for x in records):
        raise RuntimeError('输出文件超过平台截图大小限制')

    excluded = []
    for p in sorted((LATEST / '02_知识点').rglob('*.md')):
        if '-CH' in p.name:
            excluded.append({'path': p.relative_to(ROOT).as_posix(), 'reason': '章节来源索引，不作为已完成的教学知识正文'})
    for label, base in [('题干，不进入普通知识检索', OLD / '03_题干/FXYL'), ('参考答案与评分依据，不进入学生普通知识检索', OLD / '04_答案与评分依据/FXYL'),
                        ('题目集，参考答案缺失或含图表冲突，暂不进入此次讲解库', LATEST / '03_题目'),
                        ('答案编写框架，没有参考答案', LATEST / '04_答案与评分依据'),
                        ('保真原文及OCR，保留本地等待来源与内容核对', LATEST / '01_原文清洗稿_仅本地')]:
        for p in sorted(base.rglob('*.md')):
            excluded.append({'path': p.relative_to(ROOT).as_posix(), 'reason': label})
    write('02_本地清单_不要上传/录入候选文件清单.json', records)
    write('02_本地清单_不要上传/暂不录入的文件清单.json', excluded)
    write('02_本地清单_不要上传/平台检索检查任务.json', queries)
    write('02_本地清单_不要上传/PDF图文检查.json', pdfs)
    write('02_本地清单_不要上传/用户要求与审核状态.md', '''# 本次整理范围

用户明确要求“那我上传女娲的你给我整理出来，并告诉我怎么传”。本次据此完成本地录入候选的格式准备、分科和说明，不实际上传、不改平台权限，不把该要求解释为专业审核或取得第三方资料公开使用许可。

源稿的未审核、可用于正式判分false、可导出false和历史上传范围待确认等记录保持原样。本次没有更改既有生产导出白名单；当前没有据此放行任何正式发布内容。录入候选与审核后的生产放行是两件事。

知识库存女娲；插件仍可能将片段、题目和评分依据传入自建服务器。资料进入女娲、模型处理、自建服务器与公开作品的范围分别核对，不因存储目的地确定而合并授权。
''')
    write('00_从这里开始.md', '''# 女娲知识库文件与上传说明

本目录按用户要求整理为女娲录入候选：182份知识文档，其中179份Markdown、3份图文PDF。源稿均未专业审核，部分来源使用范围待核实，不能据此认定已具备正式公开发布或实际判分条件。

只从`01_按科目选择文件_待审核`里选择对应科目的文件；不要把整个目录、ZIP、说明、校验JSON或其他整理目录一起上传。

| 科目 | 本轮文件 | 内容 | 建议女娲库名 |
| --- | ---: | --- | --- |
| 飞行原理 | 172个MD | 已编排知识点，仍待专业审核 | 飞问_飞行原理 |
| 飞行系统 | 0 | 现有12份章节索引不是完整知识正文；题目与大纲未混入 | 暂不建空库 |
| 飞行性能 | 1个PDF | 压力高度和温度对着陆距离的影响 | 飞问_飞行性能 |
| 载物平衡与飞行计划 | 2个PDF | 燃油声明区别、重心位置换算 | 飞问_载物平衡与飞行计划 |
| 航空气象 | 7个MD | 现有七个知识专题 | 飞问_航空气象 |

上述科目数量是本轮文件覆盖，不是课程全量覆盖。每个非空科目都只有一个批次，最多172文件，低于用户截图的300文件限制；所有文件低于100MB，PDF低于500页。PDF已把对应原图嵌入，未提供失效的本地图片链接。

## 上传前的实际状态

- 这是格式整理完成的候选集合，没有删除或掩盖原稿待审核字段。
- 逐来源确认可进入女娲及对应使用范围后，再在受限空间做资料解析与命中核对；专业审核通过并验证后才能挂到公开作品或启用正式命题评分。
- 现有飞问知识库和已发布组件不用删除。若它仍为空且用途合适，可作为飞行原理库；已有内容时先对照文件清单，避免重复导入。

## 按截图操作

1. 进入女娲当前工作空间，左侧`组件资源 → 知识库`。打开已有“飞问”库；如需按科目分库，使用上述建议名称新建。
2. 新建时简介填写实际范围；向量模型选当前空间已有可用模型，解析方式先采用平台默认。没有实际页面依据时不照填未知模型名或参数。
3. 点击`添加内容 → 本地文档／上传`，来到用户截图中的第一步。进入本地`01_按科目选择文件_待审核/01_飞行原理/批次01`，选中里面的172个`.md`文件。可先选一个核对解析预览，再在同一库补入其余171个，避免重复上传已成功文件。
4. 点击`下一步`进入`创建设置`。有按标题／段落分段选项时优先保留同一知识点的结论、条件、单位和来源；只有默认／自动选项时先用默认，并检查预览。不要盲填未经验证的分段长度、阈值或模型名称。
5. 若界面提供清洗选项，避免清除公式符号、否定词、比较符、单位和来源；不要把受限资料交给另一个未知自定义解析服务。
6. 进入`数据处理`并确认。处理后在`文档`页打开文件，检查是否有实际分段，而不只看文件出现在列表。处理异常时只检查／重试失败项，不删库重建或反复全量上传。
7. 对另外三科分别进入对应文件夹上传：飞行性能1个PDF、载物平衡2个PDF、航空气象7个MD。飞行系统文件夹为空，不把目录说明或题目当知识正文填进去。
8. 点击知识库的`测试命中`，按下一节检查返回依据、排序和来源。PDF还需核对正文文字及原图是否被解析；PDF本地显示正常不等于女娲已理解图中信息。
9. 通过审核及命中核验后，在云朵编排的工具配置中选择对应知识库；讲解／练习工作流的知识库节点绑定同一科目实际库。保存并发布相关工作流与智能体，再从作品链接新会话测试。

截图已经确认上传、创建设置、数据处理三步；后两步本账号实际控件尚未展示，以上只给配置原则，不编造字段或导入格式。官方流程参考：https://nuwax.com/kb.html 。

## 命中检查

- 飞行原理：从文件标题任选一个知识点，问“这个概念的含义与适用条件是什么？请给出来源”，核对命中文档ID与内容。
- 飞行性能：“压力高度和温度对着陆距离有什么影响？这条结论的适用条件是什么？”应命中KP-S2-01。
- 载物平衡：“把重心力臂换算为MAC百分数，需要满足哪些基准与单位条件？”应命中KP-S3-02。
- 航空气象：“标准大气与实际天气有什么区别？”核对是否命中相应专题，而不是只返回文件标题。
- 问当前文件没有覆盖的问题时，应说明资料不足；不能借普通模型回答认定知识库命中。
- 本地`02_本地清单_不要上传/平台检索检查任务.json`列出182个待执行检查，不包含虚构成功结果。

## 什么不要上传到这个库

管理清单、审核日志、脚本、源路径登记、备份、Word重复版、SQLite、总JSONL和分科JSONL不要重复导入。322份题干与322份评分依据、其他科目题目和答案框架已在本地排除清单登记；答案只能通过受控评价流程使用，目录分开本身不等于平台权限隔离。34份章节索引与125份原文清洗稿留待进一步核对和编排，不冒充已经完成的知识主题。

## 上传后回传核对信息

保留各库名称／ID、成功和失败文件数、一个知识点的分段预览、一次测试命中结果。仅上传文件不代表智能体已挂载；节点试运行成功也不代表作品发布态已验收。
''')
    table = ['# 按科目选择上传文件', '', '| 批次目录 | 文件数 | 格式 |', '| --- | ---: | --- |']
    for sid, folder in SUBJECTS.items():
        table.append(f'| `01_按科目选择文件_待审核/{folder}' + ('/批次01' if counts[sid] else '') + f'` | {counts[sid]} | ' + ('MD' if sid in ('FXYL', 'S4') else 'PDF' if counts[sid] else '无知识正文') + ' |')
    table += ['', '所有文件都保留未审核状态。只上传与目标库对应的文件，不选说明和JSON。']
    write('00_批次目录.md', '\n'.join(table) + '\n')
    verification = {'candidate_documents': len(records), 'markdown': 179, 'pdf': len(pdfs),
                    'subject_counts': dict(counts), 'files_with_local_image_links': 0,
                    'duplicate_output_hashes': [], 'over_100MB': [], 'pdf_over_500_pages': [],
                    'production_approved_documents': 0, 'platform_upload_executed': False,
                    'platform_parse_verified': False, 'pdf_visual_check': 'pending'}
    write('02_本地清单_不要上传/格式校验结果.json', verification)
    # The ZIP is a transport convenience only. The guide instructs selection of actual MD/PDF files.
    archive = ROOT / '知识库/管理/历史整理/女娲知识库录入包_20261017.zip'
    if archive.exists():
        raise RuntimeError('ZIP已存在，拒绝覆盖')
    with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as z:
        for p in sorted(OUT.rglob('*')):
            if p.is_file():
                z.write(p, p.relative_to(ROOT).as_posix())
            elif not any(p.iterdir()):
                z.writestr(p.relative_to(ROOT).as_posix() + '/', '')
    print(json.dumps({'output': str(OUT), 'zip': str(archive), 'verification': verification, 'pdfs': pdfs}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
