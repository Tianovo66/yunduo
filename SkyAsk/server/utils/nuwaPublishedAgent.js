// User-authorized published-Agent integration. API keys stay on the backend.
// Official contract: nuwax.com/conversation-create.html, conversation-chat.html.
const {fail}=require('../services/learningEvidence');
function identifier(value){
  if(typeof value==='number'&&!Number.isSafeInteger(value))throw fail(502,'女娲标识超过安全整数范围');
  const text=String(value);if(!/^[1-9]\d{0,14}$/.test(text))throw fail(502,'女娲标识无效');return text;
}
function createPublishedAgent({apiKey,fetchImpl=fetch}={}){
  if(typeof apiKey!=='string'||!apiKey.trim())throw fail(503,'女娲发布智能体API Key尚未配置');
  const post=(path,body,signal)=>fetchImpl('https://agent.nuwax.com'+path,{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify(body),redirect:'error',signal});
  async function stop(conversationId){
    const response=await post(`/api/v1/chat/${identifier(conversationId)}/stop`,{},AbortSignal.timeout(3000));
    await response.body?.cancel();
  }
  return {
    stop,
    async create(agentId,signal){
      const createSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(20000)]):AbortSignal.timeout(20000);
      const response=await post('/api/v1/chat/conversation/add',{agentId:Number(identifier(agentId)),devMode:false},createSignal);
      if(!response.ok){await response.body?.cancel();throw fail(502,`女娲创建会话失败（HTTP ${response.status}）`);}
      const text=await response.text();if(text.length>65536)throw fail(502,'女娲创建会话响应超限');
      let value;try{value=JSON.parse(text);}catch{throw fail(502,'女娲创建会话响应无效');}
      if(value.code!=='0000')throw fail(502,'女娲创建发布态会话失败，请核对API权限与智能体发布状态');
      return identifier(value.data);
    },
    async chat({conversationId,message,variables={},signal,onChunk,onUsage,onActivity}){
      const cid=identifier(conversationId);
      const response=await post(`/api/v1/chat/${cid}`,{conversationId:Number(cid),message,variableParams:variables,debug:false,selectedComponents:[]},signal||AbortSignal.timeout(300000));
      if(!response.ok){await response.body?.cancel();throw fail(502,`女娲智能体调用失败（HTTP ${response.status}）`);}
      const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='',result='',done=false,totalBytes=0;
      function consume(frame){
        const raw=frame.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(!raw)return;
        let e;try{e=JSON.parse(raw);}catch{throw fail(502,'女娲事件格式异常');}
        const errorText=String(e.data?.error||e.error||e.errorReason||'');
        if((e.eventType==='ERROR'||e.error||e.data?.success===false)&&/\b402\b/.test(errorText))throw fail(503,'女娲当前模型网关返回HTTP 402，请管理员检查模型配置及可用额度；本次没有成功生成回答。');
        if(e.eventType==='ERROR'||e.error)throw fail(502,'女娲智能体执行异常，请检查平台运行记录');
        if(['PROCESSING','PROCESSING_MESSAGE'].includes(e.eventType))onActivity?.();
        // Ignore THINK, PROCESS_OUTPUT, tool arguments and raw tool responses.
        // Render authoritative final text, preventing snapshot duplication/leaks.
        if(e.eventType==='FINAL_RESULT'){
          if(e.data?.success!==true||typeof e.data.outputText!=='string'||!e.data.outputText.trim()||e.data.outputText.length>32000)throw fail(502,'智能体未返回有效最终结果');
          result=e.data.outputText;
          if(typeof variables.learning_code==='string'&&variables.learning_code)result=result.split(variables.learning_code).join('[授权凭证已隐藏]');
          result=result.replace(/[a-f0-9]{48}\.[A-Za-z0-9_-]{43}/g,'[内部练习标识已隐藏]');
          done=true;onUsage?.({total_tokens:e.data.totalTokens,prompt_tokens:e.data.promptTokens,completion_tokens:e.data.completionTokens});onChunk?.(result);
        }
      }
      try{
        while(!done){const part=await reader.read();if(part.done)break;totalBytes+=part.value.byteLength;
          if(totalBytes>4*1024*1024)throw fail(502,'女娲事件响应超限');
          buffer+=decoder.decode(part.value,{stream:true});buffer=buffer.replace(/\r\n/g,'\n');
          if(buffer.length>1024*1024)throw fail(502,'女娲单个事件超限');let end;
          while((end=buffer.indexOf('\n\n'))>=0){const frame=buffer.slice(0,end);buffer=buffer.slice(end+2);consume(frame);if(done)break;}
        }
        if(!done&&buffer.trim())consume(buffer);
        if(!done)throw fail(502,'会话中断，未收到最终完成事件');return result;
      }finally{try{await reader.cancel();}catch{}reader.releaseLock();if(!done)await stop(cid).catch(()=>{});}
    },
  };
}
module.exports={createPublishedAgent,identifier};
