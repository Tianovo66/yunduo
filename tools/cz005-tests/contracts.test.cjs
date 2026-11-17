const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {createKnowledge}=require('../../SkyAsk/server/services/localKnowledge');
let objectiveGrade,validateAssessment,calculateLift;
before(async()=>{
 ({objectiveGrade}=await import(pathToFileURL(path.resolve(__dirname,'../original-practice-plugin/src/course.js'))));
 ({validateAssessment}=await import(pathToFileURL(path.resolve(__dirname,'../original-practice-plugin/src/semantic.js'))));
 ({calculateLift}=await import(pathToFileURL(path.resolve(__dirname,'../flight-principles-mcp/src/calculations.js'))));
});
const choice={type:'single',options:[{label:'A'},{label:'B'}],answer:['B']};
test('[CZ005:F001] fixed single-choice correct answer',()=>assert.equal(objectiveGrade(choice,'我选B'),true));
test('[CZ005:F002] fixed single-choice incorrect answer',()=>assert.equal(objectiveGrade(choice,'A'),false));
test('[CZ005:F003] false judgement accepts Chinese response',()=>assert.equal(objectiveGrade({type:'judge',answer:false},'错误'),true));
const q={rubric:[{id:'r1',criterion:'定义',points:2},{id:'r2',criterion:'单位',points:2}]};
const answer='用真空速除以当地声速。';
test('[CZ005:F005] uncertain semantic item prevents a definite grade',()=>{
 const r=validateAssessment({summary:'需复核',items:[{id:'r1',status:'met',evidence:answer,feedback:'符合'},
 {id:'r2',status:'uncertain',evidence:'',feedback:'需复核'}]},q,answer);
 assert.equal(r.status,'needs_review');assert.equal(r.score,null);assert.equal(r.correct,null);
});
test('[CZ005:F008] lift calculation explicitly converts km/h',()=>{
 const r=calculateLift({solve_for:'lift_n',density_kg_m3:1.2,true_airspeed:180,airspeed_unit:'km/h',wing_area_m2:20,lift_coefficient:0.8});
 assert.equal(r.result.unit,'N');assert.ok(Math.abs(r.result.value-24000)<=1e-10*24000);
});
test('[CZ005:F011] grading does not silently convert units',()=>assert.throws(()=>objectiveGrade({type:'numeric',answer:306,tolerance:0.05,unit:'m/s'},'1101.6 km/h')));
test('[CZ005:F012] numeric tolerance includes its boundary',()=>{
 const n={type:'numeric',answer:60,tolerance:0.05,unit:'N'};
 assert.equal(objectiveGrade(n,'60.05 N'),true);assert.equal(objectiveGrade(n,'60.0501 N'),false);
});
test('[CZ005:F016] multiple choices are order independent and reject duplicates',()=>{
 const n={type:'multiple',options:[{label:'A'},{label:'B'},{label:'C'}],answer:['A','C']};
 assert.equal(objectiveGrade(n,'C、A'),true);assert.throws(()=>objectiveGrade(n,'AA'));
});
test('[CZ005:F017] fill answer alias ignores case',()=>assert.equal(objectiveGrade({type:'fill',accepted_answers:['真空速','TAS']},'tas'),true));
test('[CZ005:F020] invented student evidence is rejected',()=>assert.throws(()=>validateAssessment({summary:'',items:[
 {id:'r1',status:'met',evidence:'学生未说过的内容',feedback:''},{id:'r2',status:'met',evidence:answer,feedback:''}]},q,answer),e=>e.status===502));
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cz005-'));
 t.after(async()=>{assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));assert.ok(path.basename(dir).startsWith('cz005-'));await fs.rm(dir,{recursive:true,force:true});});
 return dir;
}
test('[CZ005:R008] absent ASCII query returns no sources',async t=>{
 const root=await fixture(t);
 const suite=JSON.parse(await fs.readFile(path.resolve(__dirname,'../../比赛资料/传智杯/验收与证据/CZ005_七维测试用例_v1.json'),'utf8'));
 for(const doc of suite.evaluation_corpus.documents){const target=path.join(root,doc.path);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,doc.text);}
 assert.deepEqual(await createKnowledge({root}).search('QZXJ947NONMATCH'),[]);
});
test('[CZ005:R011] unchanged files reuse the cached read and source ID',async t=>{
 const root=await fixture(t);await fs.writeFile(path.join(root,'设备.md'),'MEL 隔离检索依据。');let reads=0;
 const kb=createKnowledge({root,fsImpl:{...fs,readFile:async(...args)=>{reads++;return fs.readFile(...args);}}});
 const first=await kb.search('MEL');assert.equal(reads,1);await kb.refresh(true);
 assert.equal(reads,1);assert.equal((await kb.search('MEL'))[0].id,first[0].id);
});
test('[CZ005:R012] rebuilding serves the previous complete index until atomic swap',async t=>{
 const root=await fixture(t);const file=path.join(root,'设备.md');await fs.writeFile(file,'MEL 原始设备清单依据。');await fs.writeFile(path.join(root,'另一份.md'),'升力隔离依据。');
 let time=1,gate,release;const kb=createKnowledge({root,now:()=>time,fsImpl:{...fs,readFile:async(...args)=>{if(gate)await gate;return fs.readFile(...args);}}});
 const first=await kb.search('MEL');await fs.writeFile(file,'MEL 更新后的隔离设备清单，长度改变。');time+=60001;
 gate=new Promise(r=>{release=r;});let completion;
 try{assert.equal((await kb.search('MEL'))[0].id,first[0].id);assert.equal(kb.stats().files,2);assert.equal((await kb.search('升力')).length,1);assert.equal(kb.stats().refreshing,true);completion=kb.refresh(true);}
 finally{release();if(completion)await completion;gate=null;}
 assert.notEqual((await kb.search('MEL'))[0].id,first[0].id);
});
test('[CZ005:R013] failed refresh preserves the index and recovery clears the error',async t=>{
 const root=await fixture(t);await fs.writeFile(path.join(root,'设备.md'),'MEL 隔离依据。');let broken=false,time=1,notified=false;
 const kb=createKnowledge({root,now:()=>time,onRefreshError:()=>{notified=true;},fsImpl:{...fs,realpath:async p=>{if(broken)throw Error('synthetic unavailable');return fs.realpath(p);}}});
 const first=await kb.search('MEL');broken=true;time+=60001;
 assert.equal((await kb.search('MEL'))[0].id,first[0].id);await new Promise(r=>setImmediate(r));
 assert.equal(notified,true);assert.ok(kb.stats().refresh_error);broken=false;await kb.refresh(true);
 assert.equal(kb.stats().refresh_error,null);assert.equal((await kb.search('MEL'))[0].id,first[0].id);
});
test('[CZ005:B010] missing corpus and query boundaries are explicit',async t=>{
 const root=await fixture(t);await fs.writeFile(path.join(root,'内容.md'),'升力方向垂直于相对气流。');
 await assert.rejects(createKnowledge({root:path.join(root,'missing')}).search('升力'),e=>e.status===503||e.statusCode===503);
 const kb=createKnowledge({root});for(const value of ['', '  ',123,'升力'.repeat(250)+'a'])await assert.rejects(kb.search(value),e=>e.status===400||e.statusCode===400);
 await kb.search('升力'.repeat(250));
});
