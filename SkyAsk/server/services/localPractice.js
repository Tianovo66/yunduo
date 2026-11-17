const {sourceDisplayNames}=require('../utils/sourceDisplay');
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const {fail,scope,buildEvidence}=require('./learningEvidence');
const {publicSession}=require('./learningCoach');
function createLocalPractice({engine,repo,model,knowledge,now=Date.now}={}) {
  const external=require('./nuwaExternalPractice').createExternalPractice({repo,now,practiceVerifier:{status:token=>engine.status({exercise_token:token})},publicSession,source:'local_agent',goal:'云朵知识库练习'});
  async function evidence(user,options={}) {const opts=scope(options);return buildEvidence(await repo.evidence(user,opts,now()),opts,now());}
  async function assess(value,options) {
    options={...options,purpose:'assessment'};
    if(value.status!=='awaiting_assessment')return value;
    const {GRADE_PROMPT}=await import('../../../tools/original-practice-plugin/src/semantic.js');
    const context=JSON.parse(value.assessment_context);
    let assessment=await model.object(GRADE_PROMPT,context,options);
    try{return engine.assess({exercise_token:value.exercise_token,assessment_json:JSON.stringify(assessment)});}catch(e){
      if(e.status!==502)throw e;
      assessment=await model.object(GRADE_PROMPT,{...context,previous_assessment:assessment,validation_error:e.message,instruction:'evidence只能复制student_answer或reason中的连续原文，不改字，不补句；没有证据用not_met或uncertain，不强行判met。'},options);
      return engine.assess({exercise_token:value.exercise_token,assessment_json:JSON.stringify(assessment)});
    }
  }
  async function sync(user,state,value,consent) {
    if(!state.exercise?.topic_id||!state.exercise.bound)return {...value,personal_record_saved:false};
    if(!consent)return {...value,personal_record_saved:false,sync_feedback:'本次未授权写回；首次作答已保留，重新授权后可恢复同题。'};
    if(!['graded','needs_review'].includes(value.status))return {...value,personal_record_saved:false};
    try {await external.syncExternal(user,{exercise_token:state.exercise.token,topic_id:state.exercise.topic_id});return {...value,personal_record_saved:true};}
    catch(e){return {...value,personal_record_saved:false,sync_feedback:e.statusCode?e.message:'个人学习记录暂未写回，首次答案已保留。'};}
  }
  return {
    evidence,
    current(state){if(!state.exercise)return null;try{const v=engine.status({exercise_token:state.exercise.token});return {status:v.status,topic:v.topic,question_type:v.question_type,awaiting_answer:v.status==='awaiting_answer'};}catch(e){if(e.status===410){delete state.exercise;return null;}throw e;}},
    async start({user,state,input,consent,signal,onActivity}) {
      if(state.exercise){try{const v=engine.status({exercise_token:state.exercise.token});if(['awaiting_answer','awaiting_assessment'].includes(v.status))throw fail(409,'当前还有一道未结束的题，请先作答、查看解析或放弃，再开始新题。');}catch(e){if(e.status===410)delete state.exercise;else throw e;}}
      let topic=input.topic,topicId=null;
      if(consent) {
        const ev=await evidence(user);const match=ev.topics.find(t=>t.topic_id===input.topic_id);
        if(!match)throw fail(422,'请先读取学习回顾，从真实知识点目录选择对应topic_id；未创建或绑定题目。');
        topic=match.topic_name;topicId=match.topic_id;
      }
      if(typeof topic!=='string'||!topic.trim()||topic.length>200)throw fail(400,'请给出具体练习知识点');
      const type=input.question_type||'single',difficulty=input.difficulty||'basic';
      if(!['single','multiple','judge','fill','numeric','short_answer'].includes(type)||!['basic','transfer'].includes(difficulty))throw fail(400,'题型或难度不支持');
      onActivity?.({stage:'practice_evidence',message:'检索本题知识依据',state:'running'});
      const sources=await knowledge.search(topic,{subject:input.subject,limit:3});
      if(!sources.length)throw fail(422,'本轮未检索到可核实原文，未创建题目。');
      onActivity?.({stage:'practice_evidence',message:'本题知识依据检索完成',state:'done',sources:sourceDisplayNames(sources)});
      const {question,review}=await require('./groundedGeneration').groundedGeneration({model,sources,topic,type,difficulty,signal,onActivity});
      const value=engine.start({subject:input.subject||'aviation_general',topic,question_type:type,difficulty,sources_json:JSON.stringify(sources),question_json:JSON.stringify(question),review_json:JSON.stringify(review)});
      state.exercise={token:value.exercise_token,topic_id:topicId,bound:false};
      if(consent) {await external.bindExternal(user,{topic_id:topicId,exercise_token:value.exercise_token});state.exercise.bound=true;}
      return value;
    },
    async respond({user,state,input,consent,signal}) {
      if(!state.exercise)throw fail(409,'当前会话没有活动练习');
      if(consent&&state.exercise.topic_id&&!state.exercise.bound){await external.bindExternal(user,{topic_id:state.exercise.topic_id,exercise_token:state.exercise.token});state.exercise.bound=true;}
      let value=engine.respond({exercise_token:state.exercise.token,action:input.action||'answer',...(input.answer!==undefined?{answer:input.answer}:{})});
      value=await assess(value,{signal});return sync(user,state,value,consent);
    },
  };
}
let enginePromise;
async function localEngine() {
  enginePromise ||= (async()=>{
    const dir=path.resolve(process.env.FLYASK_AGENT_STATE_ROOT||path.join(__dirname,'../.private-agent'));
    fs.mkdirSync(dir,{recursive:true,mode:0o700});const keyFile=path.join(dir,'practice.key');
    try{fs.writeFileSync(keyFile,randomBytes(32).toString('hex'),{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}
    const {createAviation}=await import('../../../tools/original-practice-plugin/src/aviation.js');
    return createAviation({key:Buffer.from(fs.readFileSync(keyFile,'utf8').trim(),'hex'),stateDirectory:path.join(dir,'practice'),contentOrigin:'flyask_local_knowledge_agent',sourceExtraction:'flyask_markdown_index'});
  })();return enginePromise;
}
function formatPractice(v) {
  const source=sourceDisplayNames(v.sources).slice(0,2).join('、');
  if(v.status==='awaiting_answer'&&!v.hint&&!v.solution_seen)return `${v.stem}\n\n${v.options?.map(o=>`${o.label}. ${o.text}`).join('\n')||''}\n\n知识点：${v.topic}；难度：${v.difficulty==='basic'?'基础':'迁移'}。${['single','multiple'].includes(v.question_type)?'请提交选项字母。':v.question_type==='numeric'?'请提交数值，可附题目单位。':'请按题目要求作答。'}${source?'\n资料：'+source:''}`;
  if(v.hint&&!v.solution_seen&&!['graded','needs_review'].includes(v.status))return v.hint;
  if(v.status==='awaiting_assessment')return '作答原文已保留，语义评价尚未完成；请稍后恢复本题，不能据此报告分数。';
  if(v.solution_seen&&!['graded','needs_review'].includes(v.status))return `参考答案：${v.reference_answer}\n${v.explanation}\n查看解析不作为独立掌握的证据。`;
  return `${v.status==='needs_review'?'本题需要复核，暂不计确定对错。':v.correct?'本题回答正确。':'本题回答有误。'}\n${v.feedback||''}\n参考答案：${v.reference_answer}\n${v.explanation}\n${v.personal_record_saved?'本次作答已写入飞问个人学习证据。':v.sync_feedback||'本次作答保存在练习服务，未写入个人学习证据。'}`;
}
module.exports={createLocalPractice,localEngine,formatPractice};
