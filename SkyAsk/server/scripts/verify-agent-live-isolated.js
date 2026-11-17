// Real configured model + actual LangGraph/practice/retrieval code.
// Explicitly NOT a MySQL/HTTP/production-learning validation.
const fs=require('node:fs');
const fsp=require('node:fs/promises');
const path=require('node:path');
const os=require('node:os');
const crypto=require('node:crypto');
const assert=require('node:assert/strict');
const {createDirectModel}=require('../utils/directModel');
const {structuredModelObject}=require('../utils/structuredModel');
const {createLocalAgent}=require('../services/localAgent');
const {createLocalPractice}=require('../services/localPractice');
const {createKnowledge}=require('../services/localKnowledge');
const {estimateMessagesTokens}=require('../utils/tokenBudget');
const env=require('dotenv').parse(fs.readFileSync(path.join(__dirname,'../.env')));
const root=path.resolve(__dirname,'../tests/fixtures/agent-acceptance');
const outputRoot=path.resolve(__dirname,'../../../比赛资料/传智杯/验收与证据');
const report={run_id:crypto.randomUUID(),started_at:new Date().toISOString(),scope:'real_model_isolated_authored_corpus_no_database',
  model:env.FLYASK_MODEL_NAME||'qwen/qwen3.6-plus',framework:'langgraph',production_data_used:false,mysql_verified:false,http_verified:false,
  personal_record_write_verified:false,corpus:'server/tests/fixtures/agent-acceptance',cases:[],calls:[],limits:{max_calls:32,max_reserved_tokens:100000}};
const output=path.join(outputRoot,`CZ007_live_${report.started_at.replace(/[:.]/g,'-')}.json`);
const save=()=>fs.writeFileSync(output,JSON.stringify(report,null,2));
function publicError(e){return {code:e.statusCode||e.status||null,message:String(e.message||'failed').replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,500)};}
async function main(){
  if(!process.argv.includes('--run')){console.log('Add --run to call the configured model using the authored isolated corpus. No production DB or corpus is used.');return;}
  const cfg={endpoint:env.FLYASK_MODEL_ENDPOINT||env.NUWA_API_ENDPOINT,apiKey:env.FLYASK_MODEL_API_KEY||env.NUWA_API_KEY,model:report.model,
    answerModel:env.FLYASK_ANSWER_MODEL||'',reviewModel:env.FLYASK_REVIEW_MODEL||''};
  report.answer_model=cfg.answerModel||cfg.model;report.review_model=cfg.reviewModel||cfg.model;
  if(!cfg.endpoint||!cfg.apiKey)throw Error('Configured model endpoint or key is missing');
  const kb=createKnowledge({root});await kb.refresh();report.knowledge=kb.stats();
  report.corpus_sha256=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'飞行原理/隔离验收知识.md'))).digest('hex');
  const directory=await fsp.mkdtemp(path.join(os.tmpdir(),'flyask-live-acceptance-'));
  const key=crypto.randomBytes(32),states=new Map(),histories=new Map();let reserved=0,currentCase;
  const base=createDirectModel(cfg);
  const model={async complete(options){
    const bound=Math.ceil(JSON.stringify(options.messages).length*1.2)+(options.maxTokens||3500);
    if(report.calls.length>=report.limits.max_calls||reserved+bound>report.limits.max_reserved_tokens)throw Error('Isolated model verification budget exhausted');
    reserved+=bound;const entry={number:report.calls.length+1,case_id:currentCase?.id,purpose:options.purpose||'planning_or_generation',reserved_tokens:bound,started_at:new Date().toISOString()};report.calls.push(entry);save();
    const started=Date.now();
    try{return await base.complete({...options,onUsage:usage=>{entry.usage=usage;}});}catch(e){entry.error=publicError(e);throw e;}
    finally{entry.elapsed_ms=Date.now()-started;save();}
  },object(system,input,options={}){return structuredModelObject(opts=>this.complete(opts),system,input,options);}};
  const repo={}; // No personal-record method: consent stays false for this suite.
  const {createAviation}=await import('../../../tools/original-practice-plugin/src/aviation.js');
  const makeEngine=()=>createAviation({key,stateDirectory:directory,contentOrigin:'flyask_local_knowledge_agent'});
  let engine=makeEngine();
  const repository={async acquire(user,thread,mode){const key=[user,thread,mode].join(':');if(!states.has(key))states.set(key,{});return {state:states.get(key)};},async save(){},async release(){}};
  const build=()=>createLocalAgent({model,knowledge:kb,repository,practice:createLocalPractice({engine,repo,model,knowledge:kb})});
  let execute=build();
  async function step(id,message,thread,validate){
    const entry={id,thread,input:message,started_at:new Date().toISOString(),graph:[],tools:[]};report.cases.push(entry);currentCase=entry;save();
    const started=Date.now();
    try {
      const history=histories.get(thread)||[];
      const result=await execute({user:1,thread,mode:'guide',message,messages:[...history,{role:'user',content:message}],consent:false,signal:AbortSignal.timeout(180000),
        onGraphEvent:e=>entry.graph.push(e),onTool:name=>entry.tools.push(name)});
      entry.output=result;
      assert.equal(result.practice?.personal_record_saved===true,false,'no test result may claim a personal record write');
      await validate?.(result);entry.passed=true;
      histories.set(thread,[...history,{role:'user',content:message},{role:'assistant',content:result.text}]);
      return result;
    } catch(error){entry.passed=false;entry.error=publicError(error);return null;}
    finally{entry.elapsed_ms=Date.now()-started;save();console.log(JSON.stringify({id,passed:entry.passed,elapsed_ms:entry.elapsed_ms,error:entry.error}));}
  }
  try {
    const concept=await step('concept','升力方向与相对气流是什么关系？','concept',r=>{assert.match(r.text,/垂直/);assert.ok(r.sources.length>0);});
    if(!concept)throw Error('Initial real-model answer failed; stopping before additional paid calls');
    await step('follow_up','那么阻力方向呢？','concept',r=>assert.match(r.text,/平行/));
    for(const type of ['single','multiple','judge','fill','numeric','short_answer']) {
      const thread='type_'+type;
      const topic=type==='numeric'?'简化升力公式计算':'升力和阻力的方向';
      const q=await step(type+'_start',`请依据测试知识库，针对“${topic}”出一道基础${{single:'单选',multiple:'多选',judge:'判断',fill:'填空',numeric:'数值计算',short_answer:'简答'}[type]}题。题型为${type}，学科flight_principles。`,thread,r=>{assert.equal(r.practice?.status,'awaiting_answer');assert.equal(r.practice.question_type,type);assert.ok(!r.text.includes('参考答案'));});
      if(!q)continue;
      const state=states.get('1:'+thread+':guide');
      if(type==='single')await step('hint_is_not_answer','不会',thread,()=>{const v=engine.status({exercise_token:state.exercise.token});assert.equal(v.status,'awaiting_answer');assert.equal(v.first_answer,'');assert.equal(v.hint_level,1);});
      // Reference replay checks execution/state only, NOT independent answer quality.
      const fileId=state.exercise.token.split('.')[0];assert.match(fileId,/^[a-f0-9]{48}$/);
      const record=JSON.parse(fs.readFileSync(path.join(directory,fileId+'.json'),'utf8'));
      const question=record.question;let answer;
      if(['single','multiple'].includes(type))answer=question.answer.join('');
      else if(type==='judge')answer=question.answer?'正确':'错误';
      else if(type==='numeric')answer=String(question.answer)+(question.unit==='1'?'':question.unit);
      else if(type==='fill')answer=question.accepted_answers[0];
      else answer='升力方向垂直于相对气流，阻力方向平行于相对气流；不能把升力定义为始终竖直向上。';
      const result=await step(type+'_answer',answer,thread,r=>{assert.ok(['graded','needs_review'].includes(r.practice?.status));if(type!=='short_answer')assert.equal(r.practice.correct,true);});
      if(result){currentCase.answer_strategy=type==='short_answer'?'authored_reference_statement':'generated_reference_replay_not_accuracy_measure';save();}
      if(type==='single'&&result){engine=makeEngine();execute=build();await step('restart_recovery','恢复本题',thread,r=>{assert.equal(r.practice.status,'graded');assert.equal(r.practice.first_answer,answer);});}
    }
  } finally {
    const resolved=path.resolve(directory);if(!resolved.startsWith(path.resolve(os.tmpdir())+path.sep)||!path.basename(resolved).startsWith('flyask-live-acceptance-'))throw Error('Temporary cleanup target invalid');
    await fsp.rm(resolved,{recursive:true,force:true});report.cleanup='owned_temporary_practice_directory_removed';report.finished_at=new Date().toISOString();report.reserved_tokens=reserved;
    report.passed=report.cases.length>=16&&report.cases.every(c=>c.passed);save();
    console.log(JSON.stringify({report:path.relative(path.resolve(__dirname,'../../..'),output),cases:report.cases.length,passed:report.cases.filter(c=>c.passed).length,calls:report.calls.length,scope:report.scope}));
    if(!report.passed)process.exitCode=1;
  }
}
main().catch(error=>{report.failure=publicError(error);report.finished_at=new Date().toISOString();save();console.error(JSON.stringify(report.failure));process.exitCode=1;});
