from pathlib import Path
import json,re,unicodedata
from docx import Document
ROOT=Path(__file__).resolve().parents[2]
OUT=Path(__file__).resolve().parent
rows=json.loads((OUT/'audit-rows.json').read_text(encoding='utf-8'))
qs={r['meta']['ID']:r for r in rows if r['file'].startswith('03_')}
ans={r['meta']['ID']:r for r in rows if r['file'].startswith('04_')}
def norm(s):return re.sub(r'\s+','',unicodedata.normalize('NFKC',s))
sources={}
for prefix,name in [('EXAM','exam_paper.docx'),('HWK','homework_answers.docx')]:
    current=None;n=0
    for p in Document(ROOT/'知识库/原始资料/飞行原理'/name).paragraphs:
        t=p.text.strip()
        m=re.match(r'^\d+[.．、]\s*(.*)',t)
        if m:
            n+=1;current={'stem':m[1],'options':[],'answer':''}
            sources[f'Q-{prefix}-{n:03d}']=current
        elif current and re.match(r'^[A-H][.．、]',t):current['options'].append(t)
        elif current and t.startswith('答案：'):current['answer']=re.split(r':x:|:white_check_mark:|（你选了|\(你选了',t[3:])[0].strip()
mismatches=[]
for id,s in sources.items():
    q=qs.get(id);a=ans.get(id)
    if not q or not a:
        mismatches.append({'id':id,'kind':'missing'});continue
    if norm(s['stem'])!=norm(q['stem']):mismatches.append({'id':id,'kind':'stem','source':s['stem'],'output':q['stem']})
    opts=[re.sub(r'^-\s*','',t).strip() for t in q['options'].splitlines() if t.strip().startswith('-')]
    if [norm(t) for t in s['options']]!=[norm(t) for t in opts]:mismatches.append({'id':id,'kind':'options','source':s['options'],'output':opts})
    if s['answer'] and norm(s['answer'])!=norm(a['answer']):mismatches.append({'id':id,'kind':'answer','source':s['answer'],'output':a['answer']})
result={'checked':len(sources),'mismatches':mismatches}
(OUT/'question-source-comparison.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(result,ensure_ascii=False))
