const { randomUUID, createHash } = require('node:crypto');
const { buildEvidence, scope, exact, integer, fail, stamp, DAY } = require('./learningEvidence');
const { gradeAnswer } = require('../utils/scoring');
const TYPES = ['single','multiple','judge','fill','numeric','short_answer'];
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const own = (user, row, message) => { if (!row || row.user_id !== user) throw fail(404, message); return row; };
function publicPlan(p) {
  return { id:p.id,status:p.status,version:p.version,config:p.config,evidence:p.evidence,tasks:p.tasks,events:p.events || [],
    created_at:p.created_at,updated_at:p.updated_at,rule_version:'learning-plan-v1',
    explanation:'任务按到期复习、有效作答困难与补测需要排序，并受时间和真实题量约束。预计时间包含作答与反馈，不是实际学习时长。' };
}
function publicSession(s) {
  const q=s.question, state=s.state, exposed=Boolean(state.result || state.solution_seen);
  return { id:s.id,plan_id:s.plan_id,task_id:s.task_id,topic_id:s.topic_id,source:q.source,type:q.type,stem:q.stem,
    options:q.options || [],unit:q.unit || '',expires_at:s.expires_at,hint_level:state.hint_level,hint:state.hint || '',
    solution_seen:state.solution_seen,answer_raw:state.answer_raw ?? null,reason_raw:state.reason_raw ?? null,
    result:state.result || null,record_saved:Boolean(state.result),personal_record_saved:Boolean(state.result),
    reference_answer:exposed ? q.reference_answer : '',explanation:exposed ? q.explanation : '',
    sources:exposed ? (q.sources || []).map(v=>({file:v.file,locator:v.locator,quote:v.quote})) : [],
  };
}
function createLearningCoach({ repo, generator, practiceVerifier, now=Date.now }) {
  const student = user => integer(user,1,2147483647,'登录身份');
  async function reserveCall(){const cap=generator.capabilities();if(!cap.generation_enabled)throw fail(503,'知识库命题尚未配置或资料范围未确认');await repo.reserveWorkflowCall(cap.daily_call_limit);}
  async function evidence(user, input={}) { student(user);const options=scope(input);return buildEvidence(await repo.evidence(user,options,now()),options,now()); }
  async function read(user,id) { student(user);return own(user,await repo.getPlan(user,id),'未找到本人计划'); }
  const event = (p, action, details={}) => { (p.events ||= []).push({version:p.version,action,at:new Date(now()).toISOString(),...details}); };
  const update = (p, action, details) => { p.version++;p.updated_at=new Date(now()).toISOString();event(p,action,details); };
  return {
    evidence,
    async overview(user, input={}) { const data=await evidence(user,input);return { evidence:data,plans:(await repo.list(user)).map(publicPlan),
      generation:generator.capabilities(),question_types:TYPES }; },
    async preview(user,input) {
      student(user);exact(input,['subject_id','window_days','days','minutes_per_day','goal','exam_date','base_plan_id','question_types','source','request_key']);
      const options=scope({subject_id:input.subject_id,window_days:input.window_days});
      const config={...options,days:integer(input.days ?? 7,1,14,'计划天数'),minutes_per_day:integer(input.minutes_per_day ?? 30,5,120,'每日分钟'),
        goal:input.goal ?? '日常课程学习',exam_date:input.exam_date || null,base_plan_id:input.base_plan_id || null,
        source:input.source ?? 'bank',question_types:input.question_types ?? ['single','multiple','judge','fill','short_answer']};
      const today=new Date(now()+8*3600000).toISOString().slice(0,10);
      if(config.exam_date && (typeof config.exam_date!=='string' || !/^\d{4}-\d\d-\d\d$/.test(config.exam_date)
        || !Number.isFinite(Date.parse(config.exam_date)) || new Date(config.exam_date).toISOString().slice(0,10)!==config.exam_date || config.exam_date<today))throw fail(400,'考试日期须为今天或之后的有效日期');
      if(config.base_plan_id){if(typeof config.base_plan_id!=='string' || !/^[a-f0-9-]{36}$/i.test(config.base_plan_id))throw fail(400,'原计划标识无效');await read(user,config.base_plan_id);}
      if (typeof config.goal!=='string' || !config.goal.trim() || config.goal.length>500 || !['bank','generated'].includes(config.source)
        || !Array.isArray(config.question_types) || !config.question_types.length || config.question_types.length>6
        || new Set(config.question_types).size!==config.question_types.length || config.question_types.some(t=>!TYPES.includes(t))) throw fail(400,'目标、来源或题型不合法');
      if (typeof input.request_key!=='string' || !/^[A-Za-z0-9_-]{8,64}$/.test(input.request_key)) throw fail(400,'需要有效的请求流水号');
      const requestHash=hash(config), existing=await repo.byRequest(user,input.request_key);
      if (existing) { if(existing.request_hash!==requestHash) throw fail(409,'相同流水号不能提交不同计划');return publicPlan(existing); }
      if(config.source==='generated' && !generator.capabilities().generation_enabled) throw fail(503,'知识库命题尚未配置或资料目的地范围尚未确认；可明确选择现有审核题');
      const ev=await evidence(user,options);
      if(ev.truncated) throw fail(422,'证据量超过单次读取范围，请缩小学科或统计窗口');
      const topics=ev.topics.filter(t=>config.source==='generated' || t.available_types.some(type=>config.question_types.includes(type==='essay'?'short_answer':type)));
      const priority=t=>t.due_questions ? -2 : t.status==='needs_support' ? -1 : t.status==='needs_evidence' ? 0 : t.status==='needs_consolidation' ? 1 : 2;
      topics.sort((a,b)=>priority(a)-priority(b) || (b.historical_attempts-b.historical_correct)-(a.historical_attempts-a.historical_correct) || a.topic_id-b.topic_id);
      if(!topics.length) throw fail(422,'所选范围和题型没有可用的已审核题或知识点，请调整范围或补齐内容');
      const remaining=new Map(topics.map(t=>[t.topic_id,config.source==='generated'?100:config.question_types.reduce((n,type)=>n+Number(t.type_counts?.[type==='short_answer'?'essay':type] || 0),0)]));
      const tasks=[];
      for(let d=0;d<config.days && tasks.length<100;d++) {
        let budget=config.minutes_per_day,progress=true;
        while(progress && tasks.length<100) {
          progress=false;
          for(const topic of topics) {
            const minutes=config.question_types.includes('short_answer')?8:config.question_types.includes('numeric')?6:5;
            if(budget<minutes || remaining.get(topic.topic_id)<=0 || tasks.length>=100) continue;
            const dueDate=new Date(Date.parse(today+'T00:00:00Z')+d*DAY).toISOString().slice(0,10);
            if(config.exam_date && dueDate>config.exam_date)continue;
            tasks.push({id:randomUUID(),topic_id:topic.topic_id,topic_name:topic.topic_name,subject_name:topic.subject_name,
              kind:topic.due_questions?'review':topic.status==='needs_evidence'?'diagnostic':'practice',
              scheduled_date:dueDate,estimated_minutes:minutes,status:'pending',reason:topic.due_questions?'有到期复习题，先核对当前表现。':topic.recommendation});
            remaining.set(topic.topic_id,remaining.get(topic.topic_id)-1);budget-=minutes;progress=true;
          }
        }
      }
      if(!tasks.length) throw fail(422,'当前题型或时间约束下没有可执行任务');
      const date=new Date(now()).toISOString();
      const p={id:randomUUID(),user_id:user,request_key:input.request_key,request_hash:requestHash,config,evidence:ev,tasks,events:[],status:'draft',version:1,created_at:date,updated_at:date};
      event(p,'preview',{base_plan_id:config.base_plan_id,evidence_at:ev.generated_at});
      try { await repo.insertPlan(p); }
      catch(error) { if(error.code!=='ER_DUP_ENTRY') throw error;const saved=await repo.byRequest(user,input.request_key);if(!saved || saved.request_hash!==requestHash)throw fail(409,'计划请求冲突');return publicPlan(saved); }
      return publicPlan(p);
    },
    async get(user,id) { return publicPlan(await read(user,id)); },
    async confirm(user,id) { student(user);return repo.tx(async()=>{ const p=own(user,await repo.getPlan(user,id,true),'未找到本人计划');
      if(p.status==='draft') { if(now()-stamp(p.created_at)>DAY) throw fail(409,'计划预览已超过一天，请根据最新记录重新生成');p.status='active';update(p,'confirm');await repo.savePlan(p); }return publicPlan(p); }); },
    async changeTask(user,id,taskId,input) {
      student(user);exact(input,['action']);if(!['postpone','skip'].includes(input.action))throw fail(400,'只支持延期或跳过');
      return repo.tx(async()=>{ const p=own(user,await repo.getPlan(user,id,true),'未找到本人计划'), task=p.tasks.find(t=>t.id===taskId);
        if(!task || p.status!=='active')throw fail(409,'任务不存在或计划尚未采纳');
        if(task.status==='completed' || task.status==='submitted_review')throw fail(409,'已提交任务不能改写为未完成');
        if(input.action==='skip')task.status='skipped';else{
          const next=new Date(Date.parse(task.scheduled_date+'T00:00:00Z')+DAY).toISOString().slice(0,10);
          if(p.config.exam_date && next>p.config.exam_date)throw fail(409,'延期会超过考试日期，请调整目标后重新规划');
          const minutes=p.tasks.filter(t=>t.id!==taskId && t.scheduled_date===next && t.status!=='skipped').reduce((n,t)=>n+t.estimated_minutes,0);
          if(minutes+task.estimated_minutes>p.config.minutes_per_day)throw fail(409,'次日任务已达到时间预算，请先调整或跳过其他任务');
          task.scheduled_date=next;task.status='pending';
        }
        if(p.tasks.every(t=>['completed','submitted_review','skipped'].includes(t.status)))p.status='completed';
        update(p,input.action,{task_id:taskId,scheduled_date:task.scheduled_date});await repo.savePlan(p);return publicPlan(p); });
    },
    async start(user,id,taskId) {
      student(user);
      const before=await read(user,id),beforeTask=before.tasks.find(t=>t.id===taskId);
      if(before.config.source==='generated' && before.status==='active' && beforeTask && ['pending','in_progress'].includes(beforeTask.status)){
        const prior=await repo.sessions(user,id,taskId);
        if(!prior.some(s=>!s.state.result && stamp(s.expires_at)>now()))await reserveCall();
      }
      return repo.tx(async()=>{
        const p=own(user,await repo.getPlan(user,id,true),'未找到本人计划'),task=p.tasks.find(t=>t.id===taskId);
        if(!task || p.status!=='active' || ['completed','submitted_review','skipped'].includes(task.status))throw fail(409,'任务不存在、已结束或计划尚未采纳');
        const prior=await repo.sessions(user,id,taskId),active=prior.find(s=>!s.state.result && stamp(s.expires_at)>now());
        if(active)return publicSession(active);
        let q,questionId=null;
        if(p.config.source==='bank') {
          const bank=await repo.chooseQuestion(user,p,task);
          if(!bank)throw fail(422,'当前范围没有新的可用审核题，不跨科补题；请调整计划');
          questionId=bank.id;q={source:'reviewed_bank',type:bank.question_type==='essay'?'short_answer':bank.question_type,stem:bank.stem,
            options:(bank.options || []).map(o=>({label:o.label,text:o.content})),reference_answer:bank.correct_answer,explanation:bank.explanation || '',bank};
        } else {
          const generated=await generator.generate({subject:task.subject_name,topic:task.topic_name,question_type:p.config.question_types[(prior.length+task.topic_id)%p.config.question_types.length]});
          q={...generated,source:generator.source||'coze_grounded_workflow'};
        }
        const date=new Date(now()).toISOString();
        const version=hash({id:questionId,stem:q.stem,type:q.type,answer:q.bank?.correct_answer ?? q.answer,options:q.options,reference:q.reference_answer});
        const s={id:randomUUID(),user_id:user,plan_id:id,task_id:taskId,sequence_no:prior.length+1,question_id:questionId,topic_id:task.topic_id,
          question_version:version,question:q,state:{hint_level:0,solution_seen:false},created_at:date,updated_at:date,expires_at:new Date(now()+7*DAY).toISOString()};
        await repo.insertSession(s);task.status='in_progress';task.exercise_id=s.id;update(p,'start',{task_id:taskId,exercise_id:s.id});await repo.savePlan(p);return publicSession(s);
      });
    },
    ...require('./nuwaExternalPractice').createExternalPractice({repo,practiceVerifier,now,publicSession}),
    async session(user,id) { student(user);return publicSession(own(user,await repo.getSession(user,id),'未找到本人练习')); },
    async respond(user,id,input) {
      student(user);exact(input,['action','answer_raw','reason_raw','used_time']);
      const action=input.action ?? 'answer';if(!['answer','hint','explain'].includes(action))throw fail(400,'学习动作不合法');
      if(action==='answer' && (typeof input.answer_raw!=='string' || !input.answer_raw.trim() || input.answer_raw.length>5000 || (input.reason_raw!=null && (typeof input.reason_raw!=='string' || input.reason_raw.length>2000))))throw fail(400,'请保留有效的作答原文，最多5000字');
      if(input.used_time!=null)integer(input.used_time,0,86400,'作答秒数');
      const owned=own(user,await repo.getSession(user,id),'未找到本人练习');
      // Admission commits before the business transaction. Upstream failures and
      // database rollbacks must not refund paid attempts and bypass the daily cap.
      if(!owned.state.result && owned.question.type==='short_answer' && ['coze_grounded_workflow','local_grounded_agent'].includes(owned.question.source) && action==='answer'
        && !/^(不会|我不会|不知道|给我提示|提示|为什么|解释一下|看解析|给我答案)[。！!？?]*$/.test(input.answer_raw.trim()))await reserveCall();
      return repo.tx(async()=>{
        const p=own(user,await repo.getPlan(user,owned.plan_id,true),'未找到本人计划'),s=own(user,await repo.getSession(user,id,true),'未找到本人练习');
        const state=s.state,q=s.question,task=p.tasks.find(t=>t.id===s.task_id);
        if(state.result){if(action==='answer' && (state.answer_raw!==input.answer_raw || state.reason_raw!==(input.reason_raw ?? '')))throw fail(409,'已保存首次答案，请开始新题继续练习');return publicSession(s);}
        if(p.status!=='active' || !task || task.status==='skipped')throw fail(409,'本任务已结束，不能继续修改');
        if(stamp(s.expires_at)<=now())throw fail(410,'练习已过期，原输入请保留并重新开始任务');
        const hintIntent=action==='answer' && /^(不会|我不会|不知道|给我提示|提示)[。！!？?]*$/.test(input.answer_raw.trim());
        const explainIntent=action==='answer' && /^(为什么|解释一下|看解析|给我答案)[。！!？?]*$/.test(input.answer_raw.trim());
        if(action==='hint' || hintIntent){state.hint_level=Math.min(3,state.hint_level+1);state.hint=q.hints?.[state.hint_level-1] || ['先找出题目要求判断的对象和已给条件。','把自己的判断依据写下来，核对条件是否都满足。','如果仍不确定，可以查看解析，再用另一道题检查理解。'][state.hint_level-1];}
        else if(action==='explain' || explainIntent)state.solution_seen=true;
        else {
          if(repo.lockLearner)await repo.lockLearner(user);
          const first=!await repo.hasPrevious(user,s.question_id,s.question_version);
          let result;
          if(q.type==='short_answer') {
            if(['coze_grounded_workflow','local_grounded_agent'].includes(q.source))result=await generator.assess(q,input.answer_raw,input.reason_raw ?? '');
            else result={status:'needs_review',correct:null,score:null,max_score:Number(q.bank.score || 1),feedback:'已保存简答原文。现有题库的关键词标准不能作为可靠语义评分，需要按参考答案进一步核对。'};
          } else if(q.source==='reviewed_bank') {
            const grade=gradeAnswer(q.bank,input.answer_raw);result={status:'graded',correct:grade.isCorrect,score:grade.score,max_score:grade.maxScore,feedback:'已按题库规则核对。文字依据保留，尚未据此认定掌握。'};
          } else {
            const {objectiveGrade}=await import('../../../tools/original-practice-plugin/src/course.js');
            const correct=objectiveGrade(q,input.answer_raw);result={status:'graded',correct,score:correct?1:0,max_score:1,feedback:'已按本题条件和规则核对，单次答对不代表掌握。'};
          }
          Object.assign(state,{answer_raw:input.answer_raw,reason_raw:input.reason_raw ?? '',answered_at:new Date(now()).toISOString(),
            first_hint_level:state.hint_level,first_solution_seen:state.solution_seen,first_for_question:first,result,
            review_due_at:new Date(now()+DAY).toISOString()});
          if(q.source==='reviewed_bank' && result.status==='graded')s.record_id=await repo.saveBankAnswer(s,input,result);
          task.status=result.status==='needs_review'?'submitted_review':'completed';task.review_due_at=state.review_due_at;
          update(p,'answer',{task_id:task.id,exercise_id:s.id,evaluation_status:result.status});if(p.tasks.every(t=>['completed','submitted_review','skipped'].includes(t.status)))p.status='completed';await repo.savePlan(p);
        }
        s.updated_at=new Date(now()).toISOString();await repo.saveSession(s);return publicSession(s);
      });
    },
  };
}
module.exports={createLearningCoach,publicPlan,publicSession,TYPES};
