const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createKnowledge}=require('../../SkyAsk/server/services/localKnowledge');
const suite=require('../../比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json');

async function fixture(t){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'cz005-retrieval-'));
 t.after(async()=>{
  assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));
  assert.ok(path.basename(root).startsWith('cz005-retrieval-'));
  await fs.rm(root,{recursive:true,force:true});
 });
 return root;
}
async function authoredCorpus(t){
 const root=await fixture(t);
 for(const doc of suite.evaluation_corpus.documents){
  const target=path.join(root,doc.path);
  assert.ok(path.resolve(target).startsWith(root+path.sep));
  await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,doc.text);
 }
 return root;
}
test('[CZ005:R001] direction evidence has a resolvable source ID and line locator',async t=>{
 const root=await authoredCorpus(t),kb=createKnowledge({root});
 const results=await kb.search('升力与相对气流的方向',{limit:3});
 assert.ok(results.length>0&&results.length<=3);
 const direction=suite.evaluation_corpus.documents.find(d=>d.id==='lift-direction');
 const source=results.find(r=>r.file===direction.path);assert.ok(source);
 assert.match(source.id,/^[a-f0-9]{20}$/);assert.equal(path.isAbsolute(source.file),false);
 assert.equal(source.locator_type,'markdown_lines');
 const location=/^第(\d+)行起$/.exec(source.locator);assert.ok(location);
 const lines=direction.text.replace(/\r\n/g,'\n').split('\n'),start=Number(location[1]);
 assert.ok(start>=1&&start<=lines.length);
 assert.ok(lines.slice(start-1).join('\n').trimStart().startsWith(source.text));
 assert.ok(source.text.includes('升力方向垂直于相对气流'));
});
test('[CZ005:R006] subject filter excludes matching words in another subject',async t=>{
 const root=await authoredCorpus(t),kb=createKnowledge({root});
 const all=await kb.search('升力',{subject:'aviation_general',limit:10});
 assert.ok(all.some(r=>r.file.startsWith('航空气象/')));
 const filtered=await kb.search('升力',{subject:'flight_principles',limit:3});
 assert.ok(filtered.length>0&&filtered.length<=3);
 assert.ok(filtered.every(r=>r.file.startsWith('飞行原理/')));
 assert.ok(!filtered.some(r=>r.file.startsWith('航空气象/')));
});
test('[CZ005:R009] default limit and clamp operate on more than ten relevant chunks',async t=>{
 const root=await fixture(t);
 for(let i=0;i<12;i++)await fs.writeFile(path.join(root,`相关${i}.md`),`升力 隔离相关片段 ${i}。`);
 const kb=createKnowledge({root});
 for(const [options,count] of [[{},6],[{limit:1},1],[{limit:50},10]]){
  const results=await kb.search('升力',options);assert.equal(results.length,count);
  assert.equal(new Set(results.map(r=>r.id)).size,count);assert.ok(results.every(r=>r.score>0));
 }
 assert.equal(kb.stats().chunks,12);
});
test('[CZ005:R010] full-width abbreviation prefers body text over filename and generic terms',async t=>{
 const root=await fixture(t);
 await fs.writeFile(path.join(root,'正文依据.md'),'MEL 是本测试的检索代号；原则检查只核对字符串匹配。');
 await fs.writeFile(path.join(root,'MEL干扰.md'),'一般原则的无关段落，不提供任何代号依据。');
 const kb=createKnowledge({root});
 assert.equal((await kb.search('原则')).length,2);
 const results=await kb.search('ＭＥＬ 原则');
 assert.equal(results.length,1);assert.equal(results[0].file,'正文依据.md');
 assert.ok(results[0].text.includes('MEL'));assert.ok(results.every(r=>r.file!=='MEL干扰.md'));
});
test('[CZ005:R019] hidden items links and non-Markdown files are excluded',async t=>{
 const root=await fixture(t);
 await fs.writeFile(path.join(root,'普通.md'),'升力 隔离正常依据。');
 await fs.writeFile(path.join(root,'.隐藏.md'),'升力 隔离隐藏内容。');
 await fs.writeFile(path.join(root,'说明.txt'),'升力 隔离非Markdown内容。');
 await fs.mkdir(path.join(root,'.隐藏目录'));await fs.writeFile(path.join(root,'.隐藏目录','内部.md'),'升力 隔离隐藏目录内容。');
 const reads=[];
 const kb=createKnowledge({root,fsImpl:{...fs,
  readdir:async(dir,options)=>{
   const entries=await fs.readdir(dir,options);
   return path.resolve(dir)===root?[...entries,{name:'符号链接.md',isSymbolicLink:()=>true,isDirectory:()=>false,isFile:()=>true}]:entries;
  },
  readFile:async(file,...args)=>{reads.push(path.relative(root,file));return fs.readFile(file,...args);}
 }});
 const results=await kb.search('升力');
 assert.equal(kb.stats().files,1);assert.equal(results.length,1);assert.equal(results[0].file,'普通.md');
 assert.deepEqual(reads,['普通.md']);
});
test('[CZ005:R020] capacity failures preserve an existing complete index',async t=>{
 const root=await fixture(t),mib=1024*1024;
 const entry=name=>({name,isSymbolicLink:()=>false,isDirectory:()=>false,isFile:()=>true});
 for(const boundary of ['files','single_file_bytes','total_bytes']){
  let over=false,reads=0;
  const kb=createKnowledge({root,fsImpl:{...fs,
   readdir:async()=>Array.from({length:over?(boundary==='files'?3001:boundary==='total_bytes'?21:1):1},(_,i)=>entry(`依据${i}.md`)),
   stat:async()=>({size:over?(boundary==='single_file_bytes'?20*mib+1:boundary==='total_bytes'?20*mib:100):100,mtimeMs:over?2:1,ctimeMs:1}),
   readFile:async()=>{reads++;return 'MEL 隔离容量边界依据。';}
  }});
  over=true;await assert.rejects(kb.search('MEL'),e=>e.status===503||e.statusCode===503);
  over=false;await kb.refresh(true);const before=await kb.search('MEL');assert.equal(before.length,1);assert.equal(kb.stats().files,1);
  over=true;await assert.rejects(kb.refresh(true),e=>e.status===503||e.statusCode===503);
  const after=await kb.search('MEL');assert.equal(after.length,1);assert.equal(after[0].id,before[0].id);
  assert.equal(kb.stats().files,1);assert.ok(kb.stats().refresh_error);assert.ok(reads>0);
 }
});
