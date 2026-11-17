const {fail}=require('./learningEvidence');
const {createDirectModel}=require('../utils/directModel');
const {knowledge,SUBJECTS}=require('./localKnowledge');
function createLocalGenerator({settings=require('../config/env').localAgent,model=createDirectModel(settings),kb=knowledge()}={}) {
  const mapSubject=value=>Object.hasOwn(SUBJECTS,value)?value:Object.entries(SUBJECTS).find(([,name])=>name===value||name.replace('载物','载重')===value)?.[0];
  return {source:'local_grounded_agent',
    capabilities:()=>({generation_enabled:Boolean(settings.endpoint&&settings.apiKey&&settings.model),daily_call_limit:100,platform_verified:false,reason:'自建知识库命题；真实模型调用与端到端验收状态另行记录'}),
    async generate(input) {
      const sources=await kb.search(input.topic,{subject:mapSubject(input.subject),limit:3});if(!sources.length)throw fail(422,'本轮没有检索到支撑本题的本地原文');
      const {validateQuestion}=await import('../../../tools/original-practice-plugin/src/course.js');
      const {question}=await require('./groundedGeneration').groundedGeneration({model,sources,topic:input.topic,type:input.question_type,difficulty:input.difficulty||'basic'});
      const validated=validateQuestion(question,sources,input.question_type);
      return validated;
    },
    async assess(question,answer,reason) {
      const {GRADE_PROMPT,validateAssessment}=await import('../../../tools/original-practice-plugin/src/semantic.js');
      const context={stem:question.stem,reference_answer:question.reference_answer,rubric:question.rubric,sources:question.sources,student_answer:answer,reason};
      let raw=await model.object(GRADE_PROMPT,context);
      try{return validateAssessment(raw,question,answer,reason);}catch(e){
        raw=await model.object(GRADE_PROMPT,{...context,previous_assessment:raw,validation_error:e.message,instruction:'evidence只复制student_answer或reason中的连续原文；没有证据用not_met或uncertain。'});
        return validateAssessment(raw,question,answer,reason);
      }
    },
  };
}
module.exports={createLocalGenerator};
