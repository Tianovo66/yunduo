"""Local integrity checks and retrieval evidence; does not approve or upload content."""
from pathlib import Path
import sys,json,re,zipfile,collections,math,hashlib,unicodedata,shutil
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'tools/original-practice-plugin/.build-deps'))
sys.path.insert(0,str(ROOT/'tools'))
import yaml
import gen_knowledge as gen
from knowledge_profiles import PROFILES
KB=ROOT/'知识库/管理/工作资料/飞行原理'
OUT=ROOT/'docs/知识库修复_20261013'
OUT.mkdir(exist_ok=True)
mapping=json.loads((KB/'00_管理_仅本地/_机器数据_题目编排映射.json').read_text(encoding='utf-8'))['映射']
expected=set()
for qid,v in mapping.items():
    expected.add(f"03_题干/FXYL/{v['归类章节']}/{v['文件名']}")
    expected.add(f"04_答案与评分依据/FXYL/{v['归类章节']}/{qid}_评分依据.md")
gen.load_kps()
for ch,items in gen._chapter_kps.items():
    if ch in gen.SKIP_CHAPTERS:continue
    for kpid,no,name in items:
        if kpid=='KP-C08-029':name='180度定点无功率进近'
        expected.add(f'02_知识点/FXYL/{ch}/{kpid}_{gen.safe_name(name)}.md')
backup=OUT/'修改前备份_211409.zip'
cleanup_log=OUT/'旧路径清理清单.json'
removed=json.loads(cleanup_log.read_text(encoding='utf-8')) if cleanup_log.exists() else []
with zipfile.ZipFile(backup) as z:
    archived={n.replace('\\','/') for n in z.namelist()}
    for layer in ['02_知识点','03_题干','04_答案与评分依据']:
        formal=KB/layer/'FXYL'
        for p in formal.rglob('*.md'):
            rel=p.relative_to(KB).as_posix()
            if rel in expected:continue
            assert not p.is_symlink() and p.resolve().is_relative_to(formal.resolve()),p
            assert any(n==rel or n.endswith('/'+rel) for n in archived),f'No backup: {rel}'
            removed.append(rel)
            p.unlink()
(OUT/'旧路径清理清单.json').write_text(json.dumps(removed,ensure_ascii=False,indent=2),encoding='utf-8')

rows=[]
for rel in sorted(expected):
    p=KB/rel
    assert p.is_file(),rel
    text=p.read_text(encoding='utf-8')
    m=re.match(r'^---\s*\n(.*?)\n---(?:\n|$)',text,re.S)
    assert m,rel
    meta=yaml.safe_load(m[1])
    def section(name):
        x=re.search(r'^## '+re.escape(name)+r'\s*\n(.*?)(?=^## |\Z)',text,re.S|re.M)
        return x[1].strip() if x else ''
    r={'file':rel,'meta':meta,'text':text}
    for field,name in [('core','核心结论'),('conditions','适用条件'),('detail','详细说明'),('formula','公式与符号'),('relations','相关知识点'),('stem','完整题干'),('options','选项'),('answer','原资料参考答案'),('rubric','评分要点'),('graph','必要图表说明')]:r[field]=section(name)
    rows.append(r)
sets={prefix:[r for r in rows if r['file'].startswith(prefix)] for prefix in ['02_','03_','04_']}
assert [len(sets[k]) for k in sets]==[172,322,322]
for group in sets.values():assert len({r['meta']['ID'] for r in group})==len(group)
kps={r['meta']['ID']:r for r in sets['02_']}
qs={r['meta']['ID']:r for r in sets['03_']}
answers={r['meta']['ID']:r for r in sets['04_']}
assert qs.keys()==answers.keys()
for qid,r in qs.items():
    assert r['meta']['知识点ID'].split('（')[0] in kps,qid
    assert (KB/answers[qid]['meta']['关联文档']).is_file(),qid
    normalized=re.sub(r'\s+','',unicodedata.normalize('NFKC',r['stem']))
    assert hashlib.sha256(normalized.encode()).hexdigest()==r['meta']['题干指纹SHA256'],qid
for r in rows:
    assert r['meta']['审核状态']=='未审核'
    assert r['meta']['可用于正式判分'] is False
for r in kps.values():
    assert r['core'] and r['conditions']
    assert not re.search('机器摘录|仍需人工精炼|未从原文抽得|未发现正文',r['core']+r['conditions'])
    for loc in r['meta']['来源位置']:
        assert loc['PDF物理页'] in gen.load_corpus(loc['来源ID'])
for qid,kp in {'Q-HWK-004':'KP-C01-003','Q-HWK-049':'KP-C04-002','Q-HWK-063':'KP-C03-012','Q-HWK-065':'KP-C07-001'}.items():
    assert qs[qid]['meta']['知识点ID'].split('（')[0]==kp
for id in ['Q-HWK-051','Q-HWK-052','Q-HWK-053']:
    assert 'img-04' in qs[id]['graph']
assert math.isclose(1101.6/3.6/340,.9)
assert math.isclose(((460+500+490+520)/4)*.95,467.875)
assert math.isclose(((840+890+880+940)/4)*.95,843.125)
(OUT/'audit-rows.json').write_text(json.dumps(rows,ensure_ascii=False,indent=1),encoding='utf-8')

# Character bigram BM25 is a local baseline, not the Nuwa vector retriever.
def tokens(text):
    s=re.sub(r'[^\w\u4e00-\u9fff]','',text.lower())
    return [s[i:i+2] for i in range(len(s)-1)]
docs={id:collections.Counter(tokens(r['core']+' '+r['conditions']+' '+r['detail']+' '+str(r['meta'].get('别名',[]))+' '+r['text'].split('## 核心结论')[0])) for id,r in kps.items()}
df=collections.Counter(t for d in docs.values() for t in d)
avg=sum(sum(d.values()) for d in docs.values())/len(docs)
queries=[
('为什么空气变热不能直接断定密度一定变小','KP-C01-003'),
('连续介质模型里流体受到哪些力','KP-C01-002'),
('静止液体的压力梯度和重力有什么关系','KP-C02-001'),
('质量守恒如何解释管道变细流速增加','KP-C02-007'),
('总压静压动压的区别与适用条件','KP-C02-008'),
('皮托管怎么测出速度','KP-C02-009'),
('TAS和GS能否互相代替','KP-C02-010'),
('飞机基本飞行仪表有哪几个','KP-C03-002'),
('升力系数固定时速度翻倍的升力','KP-C03-011'),
('平飞时速度翻倍升力是否四倍','KP-C07-001'),
('迎角变化怎样影响升力系数','KP-C03-012'),
('翼尖涡为什么产生诱导阻力','KP-C03-022'),
('最大升阻比和滑翔距离','KP-C03-024'),
('前缘缝翼如何推迟分离','KP-C03-027'),
('马赫数应该用真空速还是地速','KP-C04-002'),
('临界马赫数为何不等于飞机达到声速','KP-C04-009'),
('高空抖振边界图如何看','KP-C04-012'),
('轴功率与有效功率决定螺旋桨效率','KP-C05-008'),
('P-factor为什么有不对称拉力','KP-C05-012'),
('静稳定和动稳定有哪些区别','KP-C06-007'),
('荷兰滚为什么会偏航滚转耦合','KP-C06-015'),
('最小操纵速度VMCA的含义','KP-C06-026'),
('所需功率最小和所需拉力最小相同吗','KP-C07-003'),
('航程最长和航时最长是不是同一种速度','KP-C07-006'),
('Vx与Vy分别代表什么爬升能力','KP-C07-010'),
('稳定逆风对爬升率与对地梯度的影响','KP-C07-014'),
('平稳转弯坡度与载荷因数关系','KP-C07-017'),
('如何用两端数据线性插值查性能表','KP-C07-025'),
('限制载荷因数与极限载荷因数区别','KP-C09-008'),
('失速取决于速度还是临界迎角','KP-C09-002'),
('低空风切变与稳定风有哪些不同','KP-C09-010'),
('尾流涡旋产生与消散有什么特点','KP-C09-011'),
]
results=[]
for query,want in queries:
    ts=tokens(query)
    def score(id):
        d=docs[id];dl=sum(d.values())
        return sum(math.log(1+(len(docs)-df[t]+.5)/(df[t]+.5))*d[t]*2.2/(d[t]+1.2*(.25+.75*dl/avg)) for t in ts if d[t])
    ranked=sorted(docs,key=score,reverse=True)[:5]
    results.append({'query':query,'expected':want,'top5':ranked,'hit_at_5':want in ranked,'hit_at_1':want==ranked[0]})
(OUT/'本地检索实测.json').write_text(json.dumps({'method':'字符二元BM25；32条人工编写语义查询；非女娲向量检索验收','results':results},ensure_ascii=False,indent=2),encoding='utf-8')
(KB/'06_审核与检索验收/本地检索索引.json').write_text(json.dumps({'method':'本地字符二元BM25','documents':[{'id':id,'path':r['file'],'core':r['core'],'aliases':r['meta'].get('别名',[])} for id,r in kps.items()]},ensure_ascii=False,indent=1),encoding='utf-8')
summary={'formal_counts':{k:len(v) for k,v in sets.items()},'removed_old_paths':len(removed),'paired_questions':len(qs),'source_pages_valid':True,'stem_fingerprints_valid':True,'core_conditions_nonempty':172,'formula_profiles':sum(bool(p['formula']) for p in PROFILES.values()),'unreviewed':len(rows),'original_answer_missing':[id for id,r in answers.items() if '依据未提供' in r['answer']],'retrieval_queries':len(results),'retrieval_hit_at_1':sum(r['hit_at_1'] for r in results),'retrieval_hit_at_5':sum(r['hit_at_5'] for r in results),'eligible_export_count':0,'scope_limited':['KP-C03-007']}
(OUT/'修复自检结果.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
# Review and destination permission must both be explicit; no implicit export.
(KB/'06_审核与检索验收/导出准入检查.json').write_text(json.dumps({'required_review_state':'已专业核对','destination_permission':'逐文件对应目的地明确允许','eligible':[],'reason':'全部正式资料仍未获教员审核，上传范围待确认。','scanned_files':len(rows),'excluded_roots':['00_管理_仅本地','01_保真清洗稿_仅本地','05_本地图表附件','_旧产物_重跑前备份_20261013','02_知识点/_隔离_占位初稿(C10_C11)']},ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(summary,ensure_ascii=False))
