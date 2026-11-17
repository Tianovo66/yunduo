const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const {structuredModelObject}=require('../../../SkyAsk/server/utils/structuredModel');
const {createRequire}=require('node:module');
const serverRequire=createRequire(path.resolve(__dirname,'../../../SkyAsk/server/package.json'));
const {createDirectModel}=require('../../../SkyAsk/server/utils/directModel');
function createConfiguredModel(){
 const env=serverRequire('dotenv').parse(require('node:fs').readFileSync(path.resolve(__dirname,'../../../SkyAsk/server/.env')));
 if(env.FLYASK_AGENT_PROVIDER!=='local')throw Object.assign(Error('Configured local agent is not enabled'),{code:'MODEL_CONFIG_REQUIRED'});
 const options={endpoint:env.FLYASK_MODEL_ENDPOINT||env.NUWA_API_ENDPOINT,apiKey:env.FLYASK_MODEL_API_KEY||env.NUWA_API_KEY,
  model:env.FLYASK_MODEL_NAME||'qwen/qwen3.6-plus',answerModel:env.FLYASK_ANSWER_MODEL||'',reviewModel:env.FLYASK_REVIEW_MODEL||''};
 if(!options.endpoint||!options.apiKey)throw Object.assign(Error('Configured model credentials are missing'),{code:'MODEL_CONFIG_REQUIRED'});
 const audit=[];
 const directOptions={...options,fetchImpl:async(url,init)=>{
  if(audit.length>=40)throw Object.assign(Error('Per-case model request cap reached'),{code:'MODEL_CALL_CAP'});
  const started=Date.now(),body=JSON.parse(init.body),entry={request_id:randomUUID(),request_sha256:createHash('sha256').update(init.body).digest('hex'),
   model:body.model,started_at:new Date(started).toISOString(),status:'pending'};audit.push(entry);
  try{const response=await fetch(url,init);entry.http_status=response.status;
   const raw=await response.clone().text();entry.response_sha256=createHash('sha256').update(raw).digest('hex');
   try{const data=JSON.parse(raw);entry.usage=data.usage||null;entry.returned_model=data.model||null;}catch{}
   entry.status=response.ok?'completed':'provider_error';return response;
  }catch(error){entry.status=init.signal?.aborted?'cancelled':'connection_error';throw error;}
  finally{entry.elapsed_ms=Date.now()-started;}
 }};
 return {...createDirectModel(directOptions),audit,directOptions,metadata:{provider:'configured_cloud_agent_direct_model',model:options.model,
  answer_model:options.answerModel||options.model,review_model:options.reviewModel||options.model,
  endpoint_sha256:createHash('sha256').update(options.endpoint).digest('hex'),production_data_used:false}};
}
// The worker reads only this request, never the test definitions or their oracle.
function createLiveTestModel(){
 if(process.env.CZ005_MODEL_PROVIDER==='configured')return createConfiguredModel();
 const directory=process.env.CZ005_MODEL_BRIDGE;
 if(!directory)throw Object.assign(Error('A live test-model bridge is required'),{code:'MODEL_CONFIG_REQUIRED'});
 const audit=[];
 async function complete(options){
  if((await fs.readdir(path.join(directory,'requests'))).length>=600)throw Error('Test-model request budget exhausted');
  options.signal?.throwIfAborted();
  const id=randomUUID(),request={messages:options.messages,tools:options.tools||[],response_format:options.json?{type:'json_object'}:undefined,max_tokens:options.maxTokens||3500};
  const serialized=JSON.stringify(request),started=Date.now();
  const entry={request_id:id,request_sha256:createHash('sha256').update(serialized).digest('hex'),started_at:new Date(started).toISOString(),status:'pending'};audit.push(entry);
  await fs.writeFile(path.join(directory,'requests',id+'.json'),serialized,{flag:'wx'});
  try{
   while(Date.now()-started<600000){
    options.signal?.throwIfAborted();
    let text;try{text=await fs.readFile(path.join(directory,'responses',id+'.json'),'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
    if(text){const message=JSON.parse(text);if(message.role!=='assistant'||!(typeof message.content==='string'||message.content===null||message.tool_calls))throw Error('Invalid live test-model response');
     entry.status='completed';entry.response_sha256=createHash('sha256').update(text).digest('hex');entry.elapsed_ms=Date.now()-started;return message;}
    await sleep(100,undefined,{signal:options.signal});
   }
   throw Error('Live test-model request timed out');
  }catch(error){entry.status=options.signal?.aborted?'cancelled':'error';entry.elapsed_ms=Date.now()-started;if(options.signal?.aborted)await fs.writeFile(path.join(directory,'cancelled',id),'');throw error;}
 }
 return {complete,object:(system,input,options={})=>structuredModelObject(complete,system,input,options),audit,metadata:{provider:'Codex fresh-context test-model workers; not original deployed provider'}};
}
module.exports={createLiveTestModel};
