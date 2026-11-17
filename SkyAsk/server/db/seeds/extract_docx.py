import zipfile, os
from xml.etree import ElementTree as ET

W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
path = r"D:\yun_duo\知识库\原始资料\飞行原理\homework_answers.docx"
out = r"D:\yun_duo\SkyAsk\server\db\seeds\_docx_raw.txt"

def get_text(elem):
    return ''.join(t.text or '' for t in elem.iter('{%s}t' % W))

text_parts = []
with zipfile.ZipFile(path) as z:
    data = z.read('word/document.xml')
root = ET.fromstring(data)
body = root.find('{%s}body' % W)
for child in body.iter():
    tag = child.tag.split('}')[-1]
    if tag == 'p':
        txt = get_text(child).strip()
        if not txt:
            continue
        style = ''
        ppr = child.find('{%s}pPr' % W)
        if ppr is not None:
            ps = ppr.find('{%s}pStyle' % W)
            if ps is not None:
                style = ps.get('{%s}val' % W, '')
        prefix = ('[%s] ' % style) if (style.startswith('Heading') or style.startswith('Title')) else ''
        text_parts.append(prefix + txt)
    elif tag == 'tbl':
        text_parts.append('---TABLE---')
        for row in child.iter('{%s}tr' % W):
            cells = [get_text(tc).replace('\n', ' ') for tc in row.iter('{%s}tc' % W)]
            text_parts.append(' | '.join(cells))
        text_parts.append('---ENDTABLE---')

full = '\n'.join(text_parts)
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, 'w', encoding='utf-8') as f:
    f.write(full)
print("CHARS:", len(full), "PARAS:", len(text_parts))
print("FIRST 2000 CHARS:")
print(full[:2000])
