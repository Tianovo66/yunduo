const {chatCompletionsUrl}=require('./aiConnection');
const {fail}=require('../services/learningEvidence');
const {structuredModelObject}=require('./structuredModel');
function createDirectModel({endpoint,apiKey,model,answerModel,reviewModel,fetchImpl=fetch}={}) {
  async function complete({messages,tools,json=false,signal,maxTokens=3500,onUsage,purpose}={}) {
    if(!endpoint||!apiKey||!model)throw fail(503,'自建智能体的模型地址、模型名或密钥未配置');
    const timeout=AbortSignal.timeout(90000);
    let response;
    const url=chatCompletionsUrl(endpoint);
    const providerOptions=new URL(url).hostname.endsWith('.xf-yun.com')?{enable_thinking:false,thinking:{type:'disabled'}}:{};
    const selectedModel=purpose==='answer'?(answerModel||model):['review','assessment'].includes(purpose)?(reviewModel||model):model;
    try {response=await fetchImpl(url,{method:'POST',headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},body:JSON.stringify({model:selectedModel,messages,stream:false,temperature:.2,max_tokens:maxTokens,...providerOptions,...(json?{response_format:{type:'json_object'}}:{}),...(tools?.length?{tools,tool_choice:'auto'}:{})}),signal:signal?AbortSignal.any([signal,timeout]):timeout,redirect:'error'});}
    catch(e){if(signal?.aborted)throw fail(499,'本次请求已停止');throw fail(503,'直连模型暂时无法连接，本次没有生成回答');}
    if(!response.ok){await response.body?.cancel();throw fail(response.status===429?429:503,response.status===402?'直连模型接口返回HTTP 402，请核对该模型服务的额度和调用权限。':`直连模型接口返回HTTP ${response.status}，本次没有生成回答。`);}
    const reader=response.body.getReader();let bytes=0,text='';const decoder=new TextDecoder();
    try{while(true){const p=await reader.read();if(p.done)break;bytes+=p.value.byteLength;if(bytes>1024*1024)throw fail(502,'模型响应超过限制');text+=decoder.decode(p.value,{stream:true});}text+=decoder.decode();}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
    let data;try{data=JSON.parse(text);}catch{throw fail(502,'模型未返回有效JSON响应');}
    onUsage?.(data.usage||{});
    const choice=data.choices?.[0];if(!choice?.message||choice.finish_reason==='length')throw fail(502,'模型输出缺失或被截断，请缩小本次任务');
    return {role:choice.message.role,content:choice.message.content,...(choice.message.tool_calls?{tool_calls:choice.message.tool_calls}:{})};
  }
  async function object(system,input,options={}) {
    return structuredModelObject(complete,system,input,options);
  }
  return {complete,object};
}
module.exports={createDirectModel};
