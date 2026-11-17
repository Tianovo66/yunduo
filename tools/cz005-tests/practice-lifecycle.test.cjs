const {test,before}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {once}=require('node:events');
const {randomBytes}=require('node:crypto');
const {pathToFileURL}=require('node:url');
let createAviation,createServer;
before(async()=>{
 ({createAviation}=await import(pathToFileURL(path.resolve(__dirname,'../original-practice-plugin/src/aviation.js'))));
 ({createServer}=await import(pathToFileURL(path.resolve(__dirname,'../original-practice-plugin/src/server.js'))));
});
const source={id:'synthetic-mach',file:'isolated-test.md',locator:'1',locator_type:'paragraph',
 text:'马赫数是真空速与当地声速的比值，计算前必须统一速度单位。'};
const answer='用真空速除以当地声速。';
function startInput(){return {topic:'马赫数',question_type:'short_answer',sources_json:JSON.stringify([source]),
 question_json:JSON.stringify({type:'short_answer',stem:'说明马赫数定义与计算时的单位要求。',options:[],answer:null,
  reference_answer:source.text,explanation:source.text,hints:['先比较两个量。','考虑相对空气的速度。','检查两项速度的单位。'],
  citations:[{source_id:source.id,quote:source.text}],
  rubric:[{id:'r1',criterion:'真空速与当地声速之比',points:2,source_id:source.id},{id:'r2',criterion:'统一速度单位',points:2,source_id:source.id}]}),
 review_json:JSON.stringify({approved:true,reason:'自编隔离夹具，引用与评分要点已固定。'})};}
const assessment={summary:'定义正确，未说明统一单位。',items:[
 {id:'r1',status:'met',evidence:answer,feedback:'表达速度比值。'},
 {id:'r2',status:'not_met',evidence:'',feedback:'未表达单位处理。'}]};
async function fixture(t){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cz005-practice-'));
 const options={key:randomBytes(32),stateDirectory:dir};
 const f={dir,options,service:createAviation(options)};
 t.after(async()=>{
  if(f.server){f.server.closeAllConnections();await new Promise(resolve=>f.server.close(resolve));}
  assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()));
  assert.ok(path.basename(dir).startsWith('cz005-practice-'));
  await fs.rm(dir,{recursive:true,force:true});
 });
 return f;
}
function grade(service){
 const ready=service.start(startInput());
 service.respond({exercise_token:ready.exercise_token,answer});
 const graded=service.assess({exercise_token:ready.exercise_token,assessment_json:JSON.stringify(assessment)});
 assert.equal(graded.score,2);assert.equal(graded.max_score,4);
 return graded;
}
async function stateBytes(f,token){
 const id=token.split('.')[0];assert.match(id,/^[a-f0-9]{48}$/);
 return fs.readFile(path.join(f.dir,id+'.json'));
}
async function httpPlugin(f){
 f.server=createServer({key:f.options.key,aviation:f.service});f.server.listen(0,'127.0.0.1');await once(f.server,'listening');
 const base=`http://127.0.0.1:${f.server.address().port}/plugins/original-practice/aviation`;
 return async(route,body)=>{
  const response=await fetch(base+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  return {status:response.status,value:await response.json()};
 };
}
test('[CZ005:M008] changing an answer cannot overwrite the durable first submission',async t=>{
 const f=await fixture(t),graded=grade(f.service),token=graded.exercise_token;
 const before=await stateBytes(f,token);
 assert.throws(()=>f.service.respond({exercise_token:token,answer:'另一份答案'}),e=>e.status===409);
 const saved=f.service.status({exercise_token:token});
 assert.equal(saved.first_answer,answer);assert.equal(saved.score,2);assert.equal(saved.max_score,4);
 assert.deepEqual(saved.rubric_feedback,graded.rubric_feedback);assert.equal(saved.first_submitted_at,graded.first_submitted_at);
 assert.equal(Buffer.compare(await stateBytes(f,token),before),0);
});
test('[CZ005:M012] a new practice instance restores the same answer and assessment',async t=>{
 const f=await fixture(t),graded=grade(f.service),token=graded.exercise_token;
 const before=await stateBytes(f,token);f.service=null;
 const restarted=createAviation(f.options),saved=restarted.status({exercise_token:token});
 assert.equal(saved.status,'graded');assert.equal(saved.first_answer,answer);
 assert.equal(saved.first_submitted_at,graded.first_submitted_at);assert.equal(saved.score,2);assert.equal(saved.max_score,4);
 assert.equal(saved.correct,graded.correct);assert.deepEqual(saved.rubric_feedback,graded.rubric_feedback);
 assert.equal(Buffer.compare(await stateBytes(f,token),before),0);
});
test('[CZ005:S003] plugin HTTP rejects userId without creating an exercise',async t=>{
 const f=await fixture(t),post=await httpPlugin(f);
 assert.deepEqual(await fs.readdir(f.dir),[]);
 const rejected=await post('/start',{...startInput(),userId:1});
 assert.equal(rejected.status,400);assert.equal(rejected.value.error,'invalid_practice_request');
 assert.equal('exercise_token' in rejected.value,false);assert.equal('reference_answer' in rejected.value,false);
 assert.deepEqual(await fs.readdir(f.dir),[]);
 const control=await post('/start',startInput());assert.equal(control.status,200);assert.equal(control.value.status,'awaiting_answer');
 assert.equal((await fs.readdir(f.dir)).length,1);
});
test('[CZ005:S006] a modified practice signature cannot read answers or change state',async t=>{
 const f=await fixture(t),ready=f.service.start(startInput()),token=ready.exercise_token,post=await httpPlugin(f);
 const before=await stateBytes(f,token),[id,signature]=token.split('.');
 const tampered=id+'.'+(signature[0]==='A'?'B':'A')+signature.slice(1);
 for(const [route,body] of [['/status',{exercise_token:tampered}],['/respond',{exercise_token:tampered,answer}]]){
  const response=await post(route,body);assert.equal(response.status,400);assert.equal(response.value.error,'invalid_practice_request');
  for(const key of ['reference_answer','explanation','assessment_context','exercise_token'])assert.equal(key in response.value,false);
 }
 assert.equal(Buffer.compare(await stateBytes(f,token),before),0);
 const saved=await post('/status',{exercise_token:token});assert.equal(saved.status,200);
 assert.equal(saved.value.status,'awaiting_answer');assert.equal(saved.value.first_answer,'');assert.equal(saved.value.score,null);
});
