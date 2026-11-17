// Focused reproduction with the authored, previously recorded four-turn history.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {createLiveTestModel}=require('./cz005-tests/helpers/live-model.cjs');
const {createKnowledge}=require('../SkyAsk/server/services/localKnowledge');
const {startIsolatedChat}=require('./cz005-tests/helpers/isolated-chat.cjs');
const root=path.resolve(__dirname,'..');
test('reproduce the recorded M001 fifth-turn failure without repeating completed turns',async t=>{
 assert.equal(process.env.CZ005_MODEL_PROVIDER,'configured');
 const originalPath='比赛资料/传智杯/验收与证据/CZ005_configured_2026-11-06T07-19-51-480Z.json';
 const original=JSON.parse(await fs.readFile(path.join(root,originalPath),'utf8'));
 const prior=original.attempts.find(a=>a.case_id==='M001'&&a.repetition===1).responses.slice(0,4);
 const history=prior.flatMap(r=>[{role:'user',content:r.message},{role:'assistant',content:r.text}]);
 const suite=require('../比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json');
 const directory=await fs.mkdtemp(path.join(os.tmpdir(),'cz010-debug-'));
 t.after(()=>fs.rm(directory,{recursive:true,force:true}));
 for(const doc of suite.evaluation_corpus.documents){const dest=path.resolve(directory,doc.path);assert.ok(dest.startsWith(directory+path.sep));await fs.mkdir(path.dirname(dest),{recursive:true});await fs.writeFile(dest,doc.text);}
 const model=createLiveTestModel();
 const f=await startIsolatedChat(t,{directModel:model.directOptions,knowledge:createKnowledge({root:directory}),history:()=>history});
 const attempts=[];
 for(let i=1;i<=5;i++){
  const r=await f.post({message:'刚才有哪些条件保持不变？请明确列出。',thread_id:'focused',mode:'guide'});
  const error=r.events.find(e=>e.type==='error');
  attempts.push({repetition:i,text:r.events.filter(e=>e.type==='chunk').map(e=>e.content||'').join(''),public_error:error?.message||null,
   internal_reason:error?f.state.logs.at(-1)?.value?.reason||'unclassified':null,active_leases:f.state.active});
  if(attempts.at(-1).internal_reason&&attempts.at(-1).internal_reason!=='unclassified')break;
 }
 const report={record_type:'focused_failure_reproduction',original_report:originalPath,history_turns:4,
  scope:'real_configured_model_authored_history_isolated_repositories_not_formal_repetition_count',model:model.metadata,
  attempts,model_calls:model.audit,script_sha256:createHash('sha256').update(await fs.readFile(__filename)).digest('hex')};
 const dest='比赛资料/传智杯/验收与证据/CZ010_M001第五轮定向复现_'+new Date().toISOString().replace(/[:.]/g,'-')+'.json';
 await fs.writeFile(path.join(root,dest),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify({report:dest,attempts:attempts.map(a=>({repetition:a.repetition,reason:a.internal_reason})),calls:model.audit.length}));
});
