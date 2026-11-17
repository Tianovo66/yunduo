const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {createKnowledge}=require('../../SkyAsk/server/services/localKnowledge');
const {createLocalAgent}=require('../../SkyAsk/server/services/localAgent');
const suite=require('../../比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json');

async function fixture(t,documents=suite.evaluation_corpus.documents){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'cz005-rag-completion-'));
 t.after(async()=>{
  assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));
  assert.ok(path.basename(root).startsWith('cz005-rag-completion-'));
  await fs.rm(root,{recursive:true,force:true});
 });
 for(const doc of documents){
  const target=path.resolve(root,doc.path);assert.ok(target.startsWith(root+path.sep));
  await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,doc.text);
 }
 return {root,kb:createKnowledge({root})};
}

test('[CZ005:R014] actual duplicate source hits count as one pre-labelled evidence unit',async t=>{
 const direction=suite.evaluation_corpus.documents.find(d=>d.id==='lift-direction');
 const copy={...direction,id:'direction-copy',path:'飞行原理/08_方向副本.md'};
 const {kb}=await fixture(t,[...suite.evaluation_corpus.documents,copy]);
 const results=await kb.search('升力与相对气流的方向',{limit:3});
 const annotation=new Map([[direction.path,'lift-direction'],[copy.path,'lift-direction']]);
 const relevant=new Set(['lift-direction']);
 const rawRelevant=results.filter(s=>annotation.has(s.file));
 const uniqueRelevant=new Set(rawRelevant.map(s=>annotation.get(s.file)).filter(id=>relevant.has(id)));
 assert.ok(rawRelevant.some(s=>s.file===direction.path));assert.ok(rawRelevant.some(s=>s.file===copy.path));
 assert.ok(rawRelevant.length>uniqueRelevant.size);assert.equal(uniqueRelevant.size,1);
 const recall=uniqueRelevant.size/relevant.size;assert.equal(recall,1);assert.ok(recall<=1);
 t.diagnostic(JSON.stringify({scope:'authored_isolated_annotation_only',raw_result_count:results.length,
  raw_relevant_chunk_count:rawRelevant.length,unique_relevant_units:uniqueRelevant.size,relevant_unit_denominator:relevant.size,recall_at_3:recall}));
});

test('[CZ005:R016] fabricated quote is rejected and the acquired lease is released',async t=>{
 const {kb}=await fixture(t);let released=0,saved=0,generated=0;
 const repository={acquire:async()=>({state:{}}),save:async()=>{saved++;},release:async()=>{released++;}};
 const execute=createLocalAgent({knowledge:kb,practice:{},calculationRegistry:{tools:[]},repository,model:{
  complete:async()=>{assert.fail('clear concept question must not need planning');},
  object:async(_prompt,input)=>{generated++;assert.ok(input.sources.length);return {answer:'合成错误引用回答',citations:[{source_id:input.sources[0].id,quote:'本次原文中不存在的合成句子'}]};}
 }});
 let returned;
 await assert.rejects(async()=>{returned=await execute({user:1,thread:'quote-rejection',mode:'guide',message:'解释升力与相对气流方向'});},e=>e.statusCode===422);
 assert.equal(returned,undefined);assert.equal(generated,1);assert.equal(saved,0);assert.equal(released,1);
 const normalized=createLocalAgent({knowledge:kb,practice:{},calculationRegistry:{tools:[]},repository,model:{
  object:async(_prompt,input)=>{const s=input.sources.find(v=>v.text.includes('升力方向垂直于相对气流'));assert.ok(s);return {answer:'按隔离依据说明方向。',citations:[{source_id:s.id,quote:'升 力 方 向 垂 直 于 相 对 气 流'}]};}
 }});
 const positive=await normalized({user:1,thread:'quote-positive',mode:'guide',message:'解释升力与相对气流方向'});
 assert.ok(positive.sources.length);assert.equal(released,2);
});

test('[CZ005:R017] every returned citation resolves to frozen source text and line locator',async t=>{
 const {root,kb}=await fixture(t),checked=new Map();
 for(const query of ['升力 相对气流','简化公式 真空速','速度翻倍','具体机型 操作限制']){
  for(const source of await kb.search(query,{limit:10}))checked.set(source.id,source);
 }
 assert.ok(checked.size>=5);
 for(const source of checked.values()){
  assert.equal(path.isAbsolute(source.file),false);assert.equal(source.file.includes('..'),false);
  const file=path.resolve(root,source.file);assert.ok(file.startsWith(root+path.sep));
  const original=await fs.readFile(file,'utf8');const lines=original.replace(/\r\n/g,'\n').split('\n');
  assert.equal(source.locator_type,'markdown_lines');const locator=/^第(\d+)行起$/.exec(source.locator);assert.ok(locator);
  const start=Number(locator[1]);assert.ok(start>=1&&start<=lines.length);
  const normalize=text=>text.replace(/\s+/gu,'');
  assert.ok(normalize(lines.slice(start-1).join('\n')).startsWith(normalize(source.text)));
  assert.equal(source.id,createHash('sha256').update(source.file+'\n'+start+'\n'+source.text).digest('hex').slice(0,20));
 }
 t.diagnostic(JSON.stringify({resolved_sources:checked.size,corpus_id:suite.evaluation_corpus.id,scope:'retrieval_source_contract_only'}));
});

// Partial names cannot be counted as completed CZ005 cases by the main runner.
test('[RAG-PARTIAL:R003] formula evidence retains independently specified meanings and units',async t=>{
 const {kb}=await fixture(t),expected=suite.evaluation_corpus.documents.find(d=>d.id==='lift-formula');
 const results=await kb.search('简化升力公式与各参数单位',{limit:3});
 const source=results.find(s=>s.file===expected.path);assert.ok(source);
 for(const text of ['空气密度','真空速','参考面积','升力系数','kg/m³','m/s','m²','单位一致'])assert.ok(source.text.includes(text),text);
 t.diagnostic(JSON.stringify({case_id:'R003',retrieval_evidence_verified:true,answer_semantics_verified:false,source_id:source.id}));
});

test('[RAG-PARTIAL:R004] raw-query retrieval checks both pre-labelled formula and condition evidence',async t=>{
 const {kb}=await fixture(t),query='速度加倍时为什么升力是四倍';
 const results=await kb.search(query,{limit:3});
 const files=new Set(results.map(s=>s.file));
 const formula=suite.evaluation_corpus.documents.find(d=>d.id==='lift-formula');
 const scaling=suite.evaluation_corpus.documents.find(d=>d.id==='lift-scaling');
 const evidence={case_id:'R004',query,returned_files:[...files],formula_hit:files.has(formula.path),condition_hit:files.has(scaling.path),recall_at_k:null,answer_semantics_verified:false};
 t.diagnostic(JSON.stringify(evidence));
 assert.ok(evidence.formula_hit,'formula evidence is absent from raw-query top 3');
 assert.ok(evidence.condition_hit,'scaling precondition evidence is absent from raw-query top 3');
});

test('[RAG-PARTIAL:R018] boundary corpus separately records formula and condition retrieval',async t=>{
 const formula='简化升力公式 L = 0.5 × ρ × V² × S × CL；参数按一致单位给出。';
 const condition='适用条件：空气密度、参考面积、升力系数必须保持不变，速度翻倍才有四倍关系。';
 const text=['# 隔离跨块公式','隔离填充句。'.repeat(60),formula,'边界过渡说明。'.repeat(60),condition].join('\n');
 const {kb}=await fixture(t,[{path:'飞行原理/跨块公式.md',text}]);
 const results=await kb.search('升力公式和保持其他参数的适用条件',{limit:3});
 assert.ok(kb.stats().chunks>1);
 const formulaHits=results.filter(s=>s.text.includes(formula)),conditionHits=results.filter(s=>s.text.includes(condition));
 const evidence={case_id:'R018',corpus_sha256:createHash('sha256').update(text).digest('hex'),chunks:kb.stats().chunks,
  formula_hit:formulaHits.length>0,condition_hit:conditionHits.length>0,source_ids:results.map(s=>s.id),answer_semantics_verified:false};
 t.diagnostic(JSON.stringify(evidence));assert.ok(evidence.formula_hit);assert.ok(evidence.condition_hit);
 assert.ok(formulaHits.some(s=>!s.text.includes(condition)));assert.ok(conditionHits.some(s=>!s.text.includes(formula)));
});
