const {createPublishedAgent,identifier}=require('../utils/nuwaPublishedAgent');
const {fail}=require('./learningEvidence');
function createPublishedChat({repository,clientFactory=createPublishedAgent,grantCall,settings}){
  return async function publishedChat({req,thread,mode,message,onChunk,onUsage,onActivity,onDone}){
    if(!Number.isSafeInteger(req.user?.id)||req.user.service||req.authMode==='service'||req.headers?.['x-skyask-service-token'])throw fail(403,'智能体对话需要当前学生登录');
    if(typeof thread!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(thread)||!['guide','speed'].includes(mode))throw fail(400,'本地会话或模式无效');
    let grant,binding;
    try{
      if(settings.nativeMaintenance)throw fail(503,'智能体服务正在维护，本次未发送至平台，请稍后重试。');
      const client=clientFactory({apiKey:mode==='speed'?(settings.nativeSpeedAgentApiKey||settings.nativeAgentApiKey):settings.nativeAgentApiKey});
      const agentId=identifier(mode==='guide'?settings.nativeGuideId:settings.nativeSpeedId);
      const timeout=AbortSignal.timeout(300000);
      const signal=req.aiAbortSignal?AbortSignal.any([req.aiAbortSignal,timeout]):timeout;
      binding=await repository.acquire(req.user.id,thread,mode,agentId,()=>client.create(agentId,signal));
      if(req.body.learning_consent===true)grant=await grantCall(req,'/authorize',{consent:true,scopes:['learning:read','learning:practice']});
      const text=await client.chat({conversationId:binding.conversationId,message,variables:{learning_code:grant?.learning_code||'',learning_enabled:grant?'true':'false',chat_mode:mode},signal,onChunk,onUsage,onActivity});
      await onDone?.(text);return text;
    }catch(error){
      if([400,401,403,409,410,422,429,502,503].includes(error.statusCode))error.publicMessage=error.message;
      throw error;
    }finally{
      if(grant?.learning_code)await grantCall(req,'/revoke',{learning_code:grant.learning_code}).catch(()=>{});
      if(binding)await repository.release(binding);
    }
  };
}
let cached;
async function publishedAgentChat(options){
  cached ||= createPublishedChat({repository:require('../db/platformConversations').createConversationRepository(),grantCall:require('../utils/nuwaLearning').bridgeCall,settings:require('../config/env').nuwa});
  return cached(options);
}
module.exports={createPublishedChat,publishedAgentChat};
