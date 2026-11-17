const {getQuestionContext,getAiConversations,saveAiMessage}=require('../db/queries');
const {fail}=require('../services/learningEvidence');
const {startChatEvents}=require('../utils/chatEvents');
const {resolveChatMode}=require('../utils/aiConnection');
const logger=require('../config/logger');
const publicErrors={
  400:'请求参数无效，请检查输入后重试。',401:'登录已失效，请重新登录。',
  403:'本次操作未获得授权，请确认本人登录及学习记录授权。',404:'请求的题目或资料不存在。',
  409:'当前练习状态冲突，请先恢复本题或结束后重试。',410:'当前练习已过期，请重新开始。',
  422:'当前输入或知识依据无法完成请求，请检查条件后重试。',429:'本次请求超过服务额度，请稍后重试。'
};
async function localChat(req,res,{thread,qid}) {
  if(!Number.isSafeInteger(req.user?.id)||req.user.service||req.authMode==='service')throw fail(403,'需要当前学生本人登录');
  const mode=resolveChatMode(req.body.mode,'guide'),user=req.user.id;
  const controller=new AbortController();req.aiAbortSignal=AbortSignal.any([controller.signal,AbortSignal.timeout(240000)]);
  const close=()=>controller.abort();res.once('close',close);
  const events=startChatEvents(res,thread);
  const labels={search_knowledge:'知识库检索',learning_review:'学习证据读取与诊断',start_practice:'出题流程',respond_practice:'练习判分与记录处理'};
  const progress=(value={})=>events.send({type:'status',state:'running',...value,message:value.message||labels[value.tool]||'计算工具执行',at:Date.now()});
  try {
    let context=req.body.message;
    if(req.body.self_check_id)context=(await require('../utils/selfCheckContext').selfCheckContext(req,require('../db/selfChecks').get))+'\n学生问题：'+context;
    if(qid>0){const q=await getQuestionContext(qid);if(!q)throw fail(404,'题目不存在');context=JSON.stringify({student_message:req.body.message,current_question:{subject:q.subject_name,stem:q.stem,options:q.options,...(mode==='speed'?{reference_answer:q.correct_answer}: {})}});}
    context+=require('../services/chatAttachments').attachmentContext(req.body.attachments);
    const history=await getAiConversations(user,qid>0?qid:null,8,mode,thread);
    const messages=[...history.map(h=>({role:h.role,content:h.content})),{role:'user',content:context}];
    let total=0;
    const result=await require('../services/localAgent').localAgentChat({req,thread,mode,message:req.body.message,messages,signal:req.aiAbortSignal,
      onActivity:progress,
      onTool:(name,detail)=>events.send({type:'tool_result',stage:name,tool:name,state:'done',message:(labels[name]||'计算工具')+'完成',...detail,at:Date.now(),data_source:'flyask_local_agent',is_demo:false}),
      onUsage:u=>{total+=require('../utils/tokenBudget').providerTokens(u)||0;}});
    if(req.aiAbortSignal.aborted)return;
    progress({stage:'output',message:'正在输出回答',detail:'内容已核验，正在逐段呈现。'});
    await require('../utils/streamVerifiedAnswer').streamVerifiedAnswer(result.text,events.send,{signal:req.aiAbortSignal,immediate:req.body.reduce_motion===true});
    progress({stage:'output',message:'回答输出完成',state:'done'});
    try {await saveAiMessage({userId:user,questionId:qid,sessionKey:thread,role:'user',content:context,flagged:0,mode});await saveAiMessage({userId:user,questionId:qid,sessionKey:thread,role:'assistant',content:result.text,flagged:0,mode});}
    catch {logger.error({userId:user},'自建智能体对话保存失败');events.send({type:'status',stage:'save_failed',message:'回答已生成，但对话历史未保存成功'});}
    events.send({type:'usage',tokens:total,source:'provider'});events.send({type:'done',full_content:result.text});
  } catch(e) {
    const code=Number(e?.statusCode||e?.status)||503;
    // Error messages may contain provider/database details; only fixed public text leaves SSE.
    if(!req.aiAbortSignal.aborted)events.send({type:'error',message:publicErrors[code]||'自建智能体暂时无法完成本次请求，请稍后重试。'});
    const reason=['citation_invalid','citation_missing','answer_structure_invalid','tool_round_limit'].includes(e?.agentFailureReason)?e.agentFailureReason:'unclassified';
    logger.error({code:Number.isFinite(code)?code:503,reason},'自建智能体未完成请求');
  } finally {events.close();res.removeListener('close',close);res.end();}
}
module.exports={localChat};
