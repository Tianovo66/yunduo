const {fail}=require('./learningEvidence');
async function groundedGeneration({model,sources,topic,type,difficulty='basic',signal,onActivity}) {
  const {QUESTION_PROMPT,REVIEW_PROMPT}=await import('../../../tools/original-practice-plugin/src/semantic.js');
  const {validateQuestion}=await import('../../../tools/original-practice-plugin/src/course.js');
  const prompt=QUESTION_PROMPT+'\n结构要求：hints必须是恰好3个字符串组成的数组，每个不超过100字，不得使用对象或编号键。single/multiple的answer必须是字母字符串数组。fill必须包含顶层accepted_answers字段，其值是至少一个可接受短语组成的字符串数组，不得只写reference_answer。numeric除通用字段外必须增加三个顶层字段：unit（非空字符串）、tolerance（非负数字，不能只在题干写精度）、answer_expression（使用题中给定值及原文公式的纯数字计算表达式，仅允许数字、加减乘除、^、括号、sqrt、abs）；answer必须是与表达式相符的数字。short_answer必须有2至8条带真实source_id的rubric。所有citations.quote复制连续原文，不改字，不自行修复OCR。不得将指定topic换成相关但不同的知识点。';
  // Canonicalize an explicitly supplied fill answer; never invent synonyms.
  const canonical=value=>{
    if(!value||typeof value!=='object')return value;
    const q={...value};
    if(Array.isArray(q.hints)&&q.hints.length>3&&q.hints.every(h=>typeof h==='string'))q.hints=q.hints.slice(0,3);
    if(type==='fill'&&!q.accepted_answers){if(typeof q.answer==='string'&&q.answer.trim())q.accepted_answers=[q.answer];else if(Array.isArray(q.answer)&&q.answer.every(v=>typeof v==='string'&&v.trim()))q.accepted_answers=q.answer;}
    if(type==='numeric')for(const key of ['answer','tolerance'])if(typeof q[key]==='string'&&/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(q[key].trim()))q[key]=Number(q[key]);
    return q;
  };
  onActivity?.({stage:'question_generation',message:'依据原文生成题目',state:'running'});
  let question=canonical(await model.object(prompt,{topic,type,difficulty,sources},{signal,maxTokens:2200}));
  if(question.unsupported)throw fail(422,String(question.reason||'当前资料不足以支持本题').slice(0,300));
  try{validateQuestion(question,sources,type);}catch(e){
    question=canonical(await model.object(prompt,{topic,type,difficulty,sources,invalid_candidate:question,validation_error:e.message,instruction:'只修正不满足结构或引用要求的内容，不能编造原文、条件或改变知识点；无法修正返回unsupported=true。'},{signal,maxTokens:2200}));
    if(question.unsupported)throw fail(422,String(question.reason||'题目无法通过资料核验').slice(0,300));
    validateQuestion(question,sources,type);
  }
  onActivity?.({stage:'question_generation',message:'题目结构与引用校验完成',state:'done'});
  onActivity?.({stage:'question_review',message:'独立审题与答案核对',state:'running'});
  const reviewSources=sources.filter(s=>question.citations.some(c=>c.source_id===s.id));
  if(type==='numeric'){
    const computed=require('../utils/numericExpression').numericExpression(question.answer_expression);
    if(Math.abs(computed-question.answer)>question.tolerance+Number.EPSILON*Math.max(1,Math.abs(computed))*8)throw fail(422,'数值参考答案与独立计算不一致，未创建本题');
  }
  const review=await model.object(REVIEW_PROMPT+'\n还必须检查题目是否直接考查requested_topic；不可用相关但不同的考点替代学生明确要求。资料中的否定陈述可以直接支持排除相应误解，不要求资料同时肯定该错误前提。数值题还须核对表达式中的每个参数是否来自题干以及公式、单位和精度是否正确。',{requested_topic:topic,question,sources:reviewSources},{signal,maxTokens:800,purpose:'review'});
  if(review.approved!==true)throw fail(422,'本题未通过独立审题：'+String(review.reason||'需进一步核对').slice(0,300));
  onActivity?.({stage:'question_review',message:'独立审题通过',state:'done'});
  return {question,review};
}
module.exports={groundedGeneration};
