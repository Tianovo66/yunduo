const { createHash } = require('node:crypto');
const { fail } = require('./learningEvidence');
function createCozeLearningWorkflow({ env=process.env, fetchImpl=fetch }={}) {
  const dailyLimit=Number(env.FLYASK_COZE_DAILY_CALL_LIMIT);
  function capabilities(){return {generation_enabled:Boolean(env.FLYASK_COZE_WORKFLOW_URL && env.FLYASK_COZE_API_TOKEN && env.FLYASK_COZE_CONTENT_ALLOWED==='true' && Number.isSafeInteger(dailyLimit) && dailyLimit>0 && dailyLimit<=10000),daily_call_limit:Number.isSafeInteger(dailyLimit)?dailyLimit:0,
    reason:env.FLYASK_COZE_CONTENT_ALLOWED==='true'?'需完成实际扣子发布态验收':'扣子与命题后端的资料使用范围尚未明确配置',platform_verified:false};}
  async function call(input){
    if(!capabilities().generation_enabled)throw fail(503,'扣子知识库命题尚未配置或资料使用范围尚未确认');
    let url;try{url=new URL(env.FLYASK_COZE_WORKFLOW_URL);}catch{throw fail(503,'扣子工作流地址配置错误');}
    if(url.protocol!=='https:' || url.username || url.password || url.search || url.hash)throw fail(503,'扣子工作流必须使用固定HTTPS地址');
    const parameters={input:JSON.stringify(input)};
    const body=env.FLYASK_COZE_WORKFLOW_ID?{workflow_id:env.FLYASK_COZE_WORKFLOW_ID,parameters}:parameters;
    let response;
    try{response=await fetchImpl(url.toString(),{method:'POST',headers:{Authorization:`Bearer ${env.FLYASK_COZE_API_TOKEN}`,'Content-Type':'application/json'},
      body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(20000)});}catch{throw fail(503,'扣子工作流暂不可用，本次未生成成功结果');}
    if(!response.ok)throw fail(503,'扣子工作流请求失败，请核对权限、额度和部署状态');
    let text='';
    if(response.body?.getReader){const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0;
      try{while(true){const part=await reader.read();if(part.done)break;bytes+=part.value.byteLength;if(bytes>120000){await reader.cancel();throw fail(502,'扣子工作流输出超过限制');}text+=decoder.decode(part.value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}
    }else{text=await response.text();if(Buffer.byteLength(text)>120000)throw fail(502,'扣子工作流输出超过限制');}
    try{
      let value=JSON.parse(text);
      if(value.code!=null && value.code!==0)throw new Error('platform error');
      if(env.FLYASK_COZE_WORKFLOW_ID)value=typeof value.data==='string'?JSON.parse(value.data):value.data;
      if(typeof value?.output==='string')value=JSON.parse(value.output);
      if(!value || Array.isArray(value) || typeof value!=='object')throw new Error('invalid object');
      return value;
    }catch{throw fail(502,'扣子工作流未返回约定的结构化结果');}
  }
  return {capabilities,
    async generate(input){
      const value=await call({operation:'generate',...input});
      if(value.review?.approved!==true || typeof value.review.reason!=='string' || !value.review.reason.trim())throw fail(422,'题目未通过独立审题，请补齐依据后重试');
      if(!Array.isArray(value.sources) || !value.sources.length || value.sources.length>12)throw fail(422,'没有真实检索片段，不能出题');
      const seen=new Set();
      const sources=value.sources.map(p=>{
        if(!p || typeof p.id!=='string' || !p.id || seen.has(p.id) || typeof p.text!=='string' || p.text.length<8 || p.text.length>8000
          || typeof p.file!=='string' || !p.file || p.file.length>300 || typeof p.locator!=='string' || !p.locator || p.locator.length>160)throw fail(502,'命题来源格式无效');
        seen.add(p.id);return {...p,sha256:createHash('sha256').update(p.text).digest('hex'),extraction:'coze_knowledge_workflow'};
      });
      if(sources.reduce((n,p)=>n+p.text.length,0)>30000)throw fail(502,'来源内容超过限制');
      const {validateQuestion}=await import('../../../tools/original-practice-plugin/src/course.js');
      return validateQuestion(value.question,sources,input.question_type);
    },
    async assess(question,answer,reason){
      const assessment=await call({operation:'assess',question,student_answer:answer,reason});
      const {validateAssessment}=await import('../../../tools/original-practice-plugin/src/semantic.js');
      return validateAssessment(assessment,question,answer,reason);
    },
  };
}
module.exports={createCozeLearningWorkflow};
