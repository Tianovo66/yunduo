import { api } from './api';
export type CoachType = 'single'|'multiple'|'judge'|'fill'|'numeric'|'short_answer';
export interface CoachTopic {
  topicId:number;topicName:string;subjectId:number;subjectName:string;availableQuestions:number;
  independentAttempts:number;independentCorrect:number;historicalAttempts:number;historicalCorrect:number;
  pendingReview:number;assistedAttempts:number;dueQuestions:number;status:string;recommendation:string;
}
export interface CoachEvidence {generatedAt:string;windowDays:number;topics:CoachTopic[];limitations:string[];countingBasis:string;truncated:boolean;unmappedSelfChecks:number}
export interface CoachTask {id:string;topicId:number;topicName:string;subjectName:string;kind:string;scheduledDate:string;estimatedMinutes:number;status:string;reason:string;exerciseId?:string}
export interface CoachPlan {id:string;status:string;version:number;config:{goal:string;days:number;minutesPerDay:number;source:string;questionTypes:CoachType[];examDate?:string;subjectId?:number};tasks:CoachTask[];evidence:CoachEvidence;explanation:string;events:{version:number;action:string;at:string;scheduledDate?:string}[]}
export interface CoachExercise {id:string;planId:string;taskId:string;topicId:number;source:string;type:CoachType;stem:string;options:{label:string;text:string}[];unit:string;
  expiresAt:string;hintLevel:number;hint:string;solutionSeen:boolean;answerRaw:string|null;reasonRaw:string|null;referenceAnswer:string;explanation:string;
  recordSaved:boolean;personalRecordSaved:boolean;sources:{file:string;locator:string;quote:string}[];
  result:null|{status:string;correct:boolean|null;score:number|null;maxScore:number;feedback:string;items?:{id:string;criterion:string;feedback:string}[]};}
export interface CoachOverview {evidence:CoachEvidence;plans:CoachPlan[];generation:{generationEnabled:boolean;reason:string};questionTypes:CoachType[]}
async function unwrap<T>(request:Promise<{data:{code:number;message:string;data?:T}}>):Promise<T>{
  const {data}=await request;if(data.code!==0 || data.data===undefined)throw new Error(data.message || '学习服务请求失败');return data.data;
}
export const coachService={
  overview:(subject?:number)=>unwrap<CoachOverview>(api.get('/learning/coach',{params:subject?{subject_id:subject}:{}})),
  preview:(input:{subject?:number;days:number;minutes:number;goal:string;exam?:string;base?:string;types:CoachType[];source:string;key:string})=>unwrap<CoachPlan>(api.post('/learning/plans/preview',{
    subject_id:input.subject ?? null,days:input.days,minutes_per_day:input.minutes,goal:input.goal,exam_date:input.exam || null,base_plan_id:input.base || null,question_types:input.types,source:input.source,request_key:input.key,
  })),
  plan:(id:string)=>unwrap<CoachPlan>(api.get(`/learning/plans/${id}`)),
  confirm:(id:string)=>unwrap<CoachPlan>(api.post(`/learning/plans/${id}/confirm`,{})),
  changeTask:(id:string,task:string,action:'postpone'|'skip')=>unwrap<CoachPlan>(api.post(`/learning/plans/${id}/tasks/${task}`,{action})),
  start:(id:string,task:string)=>unwrap<CoachExercise>(api.post(`/learning/plans/${id}/tasks/${task}/start`,{})),
  exercise:(id:string)=>unwrap<CoachExercise>(api.get(`/learning/exercises/${id}`)),
  respond:(id:string,input:{action:'answer'|'hint'|'explain';answer?:string;reason?:string;seconds?:number})=>unwrap<CoachExercise>(api.post(`/learning/exercises/${id}/respond`,{
    action:input.action,...(input.answer!==undefined?{answer_raw:input.answer,reason_raw:input.reason ?? '',used_time:input.seconds ?? 0}:{}),
  })),
};
