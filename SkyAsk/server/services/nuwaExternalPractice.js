const {createHash,randomUUID}=require('node:crypto');
const {exact,integer,fail,stamp,DAY}=require('./learningEvidence');
const digest=value=>createHash('sha256').update(value).digest('hex');
function externalId(token){
  if(typeof token!=='string'||!/^[a-f0-9]{48}\.[A-Za-z0-9_-]{43}$/.test(token))throw fail(400,'练习标识无效');
  const h=digest(token);return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20,32)}`;
}
function createExternalPractice({repo,practiceVerifier,now,publicSession,source='nuwa_external',goal='女娲知识库练习'}){
  const validate=(user,input)=>{integer(user,1,2147483647,'登录身份');exact(input,['topic_id','exercise_token']);integer(input.topic_id,1,2147483647,'知识点');return externalId(input.exercise_token);};
  const verify=async token=>{if(!practiceVerifier)throw fail(503,'女娲练习核验服务尚未配置');return practiceVerifier.status(token);};
  function matches(s,topic){if(s.topic_id!==topic)throw fail(409,'练习已经绑定其他知识点，不能改写');}
  return {
    async bindExternal(user,input){
      const id=validate(user,input),saved=await repo.getSession(user,id);
      if(saved){matches(saved,input.topic_id);return publicSession(saved);}
      const topic=await repo.getTopic(input.topic_id);if(!topic)throw fail(404,'飞问标准知识点不存在');
      const v=await verify(input.exercise_token);
      if(v.status!=='awaiting_answer'||v.first_answer||v.hint_level!==0||v.solution_seen!==false)throw fail(409,'只能在首次作答、提示和解析之前绑定本人练习');
      if(v.topic!==topic.name)throw fail(422,'练习知识点与飞问标准知识点名称不一致，请以标准名称生成后绑定');
      if(typeof v.stem!=='string'||v.stem.length<8||!['single','multiple','judge','fill','numeric','short_answer'].includes(v.question_type))throw fail(502,'核验题目无效');
      const date=new Date(now()).toISOString(),expires=stamp(v.expires_at);
      if(!Number.isFinite(expires)||expires<=now())throw fail(410,'练习已经过期');
      try{return await repo.tx(async()=>{
        if(repo.lockLearner)await repo.lockLearner(user);
        const existing=await repo.getSession(user,id,true);if(existing){matches(existing,input.topic_id);return publicSession(existing);}
        const taskId=randomUUID(),planId=randomUUID();
        const question={source,type:v.question_type,stem:v.stem,options:v.options||[],unit:v.answer_unit||'',reference_answer:'',explanation:'',sources:[]};
        const s={id,user_id:user,plan_id:planId,task_id:taskId,sequence_no:1,question_id:null,topic_id:input.topic_id,
          question_version:digest(JSON.stringify({type:question.type,stem:question.stem,options:question.options,unit:question.unit})),question,
          state:{hint_level:0,solution_seen:false,bound_at:date},created_at:date,updated_at:date,expires_at:new Date(expires).toISOString()};
        const p={id:planId,user_id:user,request_key:`nuwa_${digest(input.exercise_token).slice(0,58)}`,request_hash:digest(String(input.topic_id)),
          config:{source,goal,days:1,minutes_per_day:5,question_types:[v.question_type]},evidence:{},
          tasks:[{id:taskId,topic_id:input.topic_id,topic_name:topic.name,subject_name:topic.subject_name,status:'in_progress',exercise_id:id,scheduled_date:date.slice(0,10),estimated_minutes:5}],
          events:[{version:1,action:'nuwa_bind',at:date}],status:'active',version:1,created_at:date,updated_at:date};
        await repo.insertPlan(p);await repo.insertSession(s);return publicSession(s);
      });}catch(error){if(error.code==='ER_DUP_ENTRY')throw fail(409,'本题已绑定，请使用原账号恢复本题');throw error;}
    },
    async syncExternal(user,input){
      const id=validate(user,input),saved=await repo.getSession(user,id);
      if(!saved)throw fail(404,'本题没有在作答前绑定到当前学生，不能写回');matches(saved,input.topic_id);
      if(saved.state.result)return publicSession(saved);
      const v=await verify(input.exercise_token),answered=stamp(v.first_submitted_at);
      if(!['graded','needs_review'].includes(v.status)||v.record_saved!==true||typeof v.first_answer!=='string'||!v.first_answer.trim())throw fail(409,'本题尚未完成判分或评价');
      if(!Number.isFinite(answered)||answered<stamp(saved.state.bound_at)||answered>now())throw fail(422,'首次作答时间不在绑定后的有效范围');
      if(v.stem!==saved.question.stem||v.question_type!==saved.question.type)throw fail(422,'题目快照与绑定时不一致');
      if(!Number.isInteger(v.first_hint_level)||v.first_hint_level<0||v.first_hint_level>3||typeof v.first_solution_seen!=='boolean')throw fail(502,'首次辅助状态缺失，不能默认为独立作答');
      if(v.status==='graded'&&(typeof v.correct!=='boolean'||!Number.isFinite(v.score)||!Number.isFinite(v.max_score)||v.max_score<=0||v.score<0||v.score>v.max_score))throw fail(502,'判分结果无效');
      return repo.tx(async()=>{
        if(repo.lockLearner)await repo.lockLearner(user);
        const s=await repo.getSession(user,id,true);if(!s)throw fail(404,'本人练习不存在');matches(s,input.topic_id);if(s.state.result)return publicSession(s);
        const p=await repo.getPlan(user,s.plan_id,true);if(!p)throw fail(404,'本人练习计划不存在');
        const first=!await repo.hasPrevious(user,null,s.question_version);
        const result={status:v.status,correct:v.status==='needs_review'?null:v.correct,score:v.status==='needs_review'?null:v.score,max_score:v.max_score,feedback:String(v.feedback||'已核验本次作答。')};
        Object.assign(s.state,{answer_raw:v.first_answer,reason_raw:String(v.submitted_reason||''),answered_at:v.first_submitted_at,
          first_hint_level:v.first_hint_level,first_solution_seen:v.first_solution_seen,hint_level:v.hint_level,solution_seen:v.solution_seen,
          first_for_question:first,result,review_due_at:new Date(now()+DAY).toISOString()});
        Object.assign(s.question,{reference_answer:String(v.reference_answer||''),explanation:String(v.explanation||''),sources:Array.isArray(v.sources)?v.sources:[]});
        s.updated_at=new Date(now()).toISOString();p.tasks[0].status=v.status==='needs_review'?'submitted_review':'completed';p.status='completed';p.version++;p.updated_at=s.updated_at;
        p.events.push({version:p.version,action:'nuwa_sync',at:s.updated_at});await repo.saveSession(s);await repo.savePlan(p);return publicSession(s);
      });
    },
  };
}
module.exports={createExternalPractice};
