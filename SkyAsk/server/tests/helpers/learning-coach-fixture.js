// Synthetic isolated storage. Never import in product routes.
const {createLearningCoach}=require('../../services/learningCoach');
function fixture(generatorOverride, practiceVerifier){
  let clock=Date.parse('2026-10-23T03:00:00Z'),writes=0;
  const plans=new Map(),sessions=new Map();let queue=Promise.resolve();
  const clone=value=>value==null?value:structuredClone(value);
  const bank=[1,2,3].map(id=>({id,knowledge_point_id:10,question_type:'single',stem:`隔离测试第${id}题，哪个选项成立？`,correct_answer:'A',score:1,explanation:'隔离测试参考解释',options:[{label:'A',content:'甲'},{label:'B',content:'乙'}]}));
  const topic={id:10,name:'测试知识点',subject_id:1,subject_name:'飞行原理',chapter_name:'测试章',available_questions:3,available_types:'single',type_counts:{single:3}};
  const repo={
    async tx(fn){const task=queue.catch(()=>{}).then(async()=>{const p=clone([...plans]),s=clone([...sessions]),before=writes;try{return await fn();}catch(e){plans.clear();sessions.clear();for(const entry of p)plans.set(...entry);for(const entry of s)sessions.set(...entry);writes=before;throw e;}});queue=task;return task;},
    async evidence(user){return {topics:[topic],legacy:user===1?[{id:7,topic_id:10,question_type:'single',is_correct:0,created_at:'2026-10-22 03:00:00'}]:[],sessions:[...sessions.values()].filter(s=>s.user_id===user).map(s=>({...clone(s),state_json:clone(s.state)}))};},
    async getTopic(id){return Number(id)===topic.id?clone(topic):null;},
    async list(user){return clone([...plans.values()].filter(p=>p.user_id===user && p.status!=='draft'));},
    async getPlan(user,id){const p=plans.get(id);return p?.user_id===user?clone(p):null;},
    async byRequest(user,key){return clone([...plans.values()].find(p=>p.user_id===user && p.request_key===key));},
    async insertPlan(p){plans.set(p.id,clone(p));},async savePlan(p){plans.set(p.id,clone(p));},
    async getSession(user,id){const s=sessions.get(id);return s?.user_id===user?clone(s):null;},
    async sessions(user,id,task){return clone([...sessions.values()].filter(s=>s.user_id===user && s.plan_id===id && s.task_id===task));},
    async chooseQuestion(user,p,task){return clone(bank.find(q=>q.knowledge_point_id===task.topic_id && ![...sessions.values()].some(s=>s.user_id===user && s.plan_id===p.id && s.question_id===q.id)));},
    async hasPrevious(user,id,version){return [...sessions.values()].some(s=>s.user_id===user && s.question_version===version && s.state.result);},
    async insertSession(s){if(sessions.has(s.id))throw Object.assign(Error('duplicate'),{code:'ER_DUP_ENTRY'});sessions.set(s.id,clone(s));},async saveSession(s){sessions.set(s.id,clone(s));},async saveBankAnswer(){return ++writes;},
  };
  const generator=generatorOverride || {capabilities:()=>({generation_enabled:false,reason:'隔离检查未配置命题工作流'}),async generate(){throw Error('must not call');}};
  return {generator,service:createLearningCoach({repo,generator,practiceVerifier,now:()=>clock}),repo,bank,topic,plans,sessions,writes:()=>writes,advance:ms=>{clock+=ms;}};
}
module.exports={fixture};
