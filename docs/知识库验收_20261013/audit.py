"""Read-only corpus inspection; outputs are audit evidence, not production content."""
from pathlib import Path
import sys, json, re, collections
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'tools/original-practice-plugin/.build-deps'))
import yaml
import pymupdf

root=ROOT/'知识库/管理/工作资料/飞行原理'
out=Path(__file__).resolve().parent
rows=[]
for p in sorted(root.rglob('*.md')):
    text=p.read_text(encoding='utf-8-sig')
    m=re.match(r'^---\s*\n(.*?)\n---(?:\n|$)',text,re.S)
    try: meta=yaml.safe_load(m[1]) if m else {}
    except Exception as e: meta={'_yaml_error':str(e)}
    def section(name):
        x=re.search(r'^## '+re.escape(name)+r'\s*\n(.*?)(?=^## |\Z)',text,re.S|re.M)
        return x[1].strip() if x else ''
    r={'file':p.relative_to(root).as_posix(),'meta':meta,'text':text}
    for field,name in [('core','核心结论'),('conditions','适用条件'),('detail','详细说明'),('formula','公式与符号'),('relations','相关知识点'),('stem','完整题干'),('options','选项'),('answer','原资料参考答案'),('rubric','评分要点'),('graph','必要图表说明'),('state','内容状态')]: r[field]=section(name)
    rows.append(r)
kp=[r for r in rows if r['file'].startswith('02_知识点/FXYL/')]
qs=[r for r in rows if r['file'].startswith('03_题干/')]
ans=[r for r in rows if r['file'].startswith('04_答案与评分依据/')]
raw=[r for r in rows if r['file'].startswith('01_')]
ids=lambda data:[r['meta'].get('ID') for r in data]
checks={
 'md_counts':dict(collections.Counter(r['file'].split('/')[0] for r in rows)),
 'formal_kp':len(kp),'questions':len(qs),'answers':len(ans),
 'yaml_errors':[r['file'] for r in rows if '_yaml_error' in r['meta']],
 'question_ids_without_answers':sorted(set(ids(qs))-set(ids(ans))),
 'answer_ids_without_questions':sorted(set(ids(ans))-set(ids(qs))),
 'duplicate_ids_per_set':{n:[x for x,c in collections.Counter(ids(d)).items() if c>1] for n,d in [('kp',kp),('questions',qs),('answers',ans)]},
 'question_type_counts':dict(collections.Counter(r['meta'].get('题型') for r in qs)),
 'review_states':dict(collections.Counter(r['meta'].get('审核状态') for r in kp+qs+ans)),
 'core_template_count':sum('以下为机器从教材摘录的首句' in r['core'] for r in kp),
 'conditions_template_count':sum('若下方详细说明中未明确列出条件' in r['conditions'] for r in kp),
 'no_explicit_formula_count':sum('未检得显式公式' in r['formula'] for r in kp),
 'answer_missing_files':[r['file'] for r in ans if '依据未提供' in r['answer'] or not r['answer']],
 'generic_rubric_count':sum('待人工' in r['rubric'] or '待教员' in r['rubric'] or '需人工' in r['rubric'] for r in ans),
 'review_files':[p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file() and p.relative_to(root).parts[0]=='06_审核与检索验收'],
 'export_files':[p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file() and p.relative_to(root).parts[0]=='07_按目的地导出'],
}
pagecounts=[]
for r in raw:
    pages=re.findall(r'^## 第\s*(\d+)\s*页',r['text'],re.M)
    blank=[]
    for m in re.finditer(r'^## 第\s*(\d+)\s*页\s*\n(.*?)(?=^## 第\s*\d+\s*页|\Z)',r['text'],re.S|re.M):
        if 'OCR未获得文本' in m[2] or '待OCR' in m[2]:blank.append(int(m[1]))
    pagecounts.append({'file':r['file'],'source':r['meta'].get('来源ID'),'declared':r['meta'].get('页数'),'page_sections':len(pages),'unreadable_pages':blank})
checks['raw_page_counts']=pagecounts
sources=json.loads((root/'00_管理_仅本地/_机器数据_来源ID表.json').read_text(encoding='utf-8'))['sources']
source_map={s['id']:s for s in sources};checks['source_count']=len(source_map)
source_pages={}
for sid,s in source_map.items():
    rel=s['rel'][0] if isinstance(s['rel'],list) else s['rel']
    p=ROOT/'知识库/原始资料/飞行原理'/rel
    if p.suffix=='.pdf':
        with pymupdf.open(p) as d:source_pages[sid]=len(d)
invalid=[]
for r in kp:
    for sid,pg in re.findall(r'【来源:\s*(SRC-[A-Z0-9-]+)\s*第(\d+)页】',r['detail']):
        if sid not in source_pages or int(pg)<1 or int(pg)>source_pages[sid]:invalid.append({'file':r['file'],'source':sid,'page':pg})
checks['invalid_page_citations']=invalid
checks['body_source_summary_mismatch']=[r['file'] for r in kp if '抽取自：SRC-BOK-001' in r['text'] and '【来源: SRC-BOK-001' not in r['detail']]
checks['related_reference_counts']=dict(collections.Counter(len(re.findall(r'KP-C\d{2}-\d{3}',r['relations'])) for r in kp))
checks['question_chapter_vs_kp_chapter_mismatch']=[]
for r in qs:
    ch=re.search(r'C\d{2}',str(r['meta'].get('章节ID','')))
    k=re.search(r'KP-(C\d{2})-',str(r['meta'].get('知识点ID','')))
    if ch and k and ch[0]!=k[1]:checks['question_chapter_vs_kp_chapter_mismatch'].append(r['file'])
checks['image_questions']=[{'file':r['file'],'stem':r['stem'],'graph':r['graph'],'state':r['state']} for r in qs if re.search('下图|如图|图中|图表|拍照|绘图|画出',r['stem'])]
checks['related_ids_missing']=[{'file':r['file'],'id':i} for r in kp for i in set(re.findall(r'KP-C\d{2}-\d{3}',r['relations'])) if i not in set(ids(kp))]
for name,value in [('audit-rows.json',rows),('audit-summary.json',checks)]:
    (out/name).write_text(json.dumps(value,ensure_ascii=False,indent=2,default=str),encoding='utf-8')
for k,v in checks.items():
    if k not in ['raw_page_counts','image_questions','question_chapter_vs_kp_chapter_mismatch','body_source_summary_mismatch']:
        print(k,json.dumps(v,ensure_ascii=False))
print('raw_unreadable',[(r['source'],len(r['unreadable_pages'])) for r in pagecounts if r['unreadable_pages']])
print('chapter_mismatch',len(checks['question_chapter_vs_kp_chapter_mismatch']))
print('source_summary_mismatch',len(checks['body_source_summary_mismatch']))
print('image_questions',len(checks['image_questions']))
for name,src,page in [('lift-original','飞行2022课件/2022 第三章 飞机的低速空气动力.pdf',62),('mach-original','交通运输专业空气动力学与飞行原理课件/第5章 2024空气动力学与飞行原理.pdf',20),('empty-book-page','旧版飞行原理/第一部分飞行原理-操纵性和稳定性.pdf',18)]:
    with pymupdf.open(ROOT/'知识库/原始资料/飞行原理'/src) as d:d[page-1].get_pixmap(matrix=pymupdf.Matrix(1.4,1.4)).save(out/(name+'.png'))
