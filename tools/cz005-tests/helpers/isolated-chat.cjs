// Real routing/controller/graph with a scripted provider and isolated repositories.
const assert=require('node:assert/strict');
const {createRequire,Module}=require('node:module');
const path=require('node:path');
const {randomBytes}=require('node:crypto');
const req=createRequire(path.resolve(__dirname,'../../../SkyAsk/server/package.json'));
const express=req('express'),jwt=req('jsonwebtoken');
const {once}=require('node:events');
const quote='升力方向垂直于相对气流。';
const defaultSources=[{id:'isolated-source',file:'隔离知识.md',locator:'第1行起',locator_type:'markdown_lines',text:quote}];
const decodeEvents=text=>text.split('\n').filter(s=>s.startsWith('data: ')).map(s=>JSON.parse(s.slice(6)));
async function startIsolatedChat(t,options={}){
 const state={modelRequests:0,evidenceReads:0,historyReads:0,saveAttempts:0,saved:[],events:[],logs:[],prompts:[],acquisitions:[],releases:0,active:0,settlements:[],remaining:1000000,historyError:null,saveFail:false,providerStatus:200,graph:[],states:new Map()};
 const secret=randomBytes(32).toString('hex');
 const config={localAgent:{enabled:true,endpoint:'https://isolated.invalid/v1',apiKey:'isolated-only',model:'scripted-isolation'},nuwa:{},jwtSecret:secret,corsOrigin:[]};
 const mock=(name,exports)=>{const id=req.resolve(name);require.cache[id]={id,filename:id,loaded:true,exports};};
 const pass=(_req,_res,next)=>next();
 mock('./config/env',config);
 mock('./config/logger',{error:(value,message)=>state.logs.push({value,message}),warn(){},info(){},debug:value=>state.graph.push(value)});
 mock('./db/queries',{isTokenRevoked:async()=>false,getQuestionContext:async qid=>options.question?options.question(qid):null,
  getAiConversations:async(user,qid,limit,mode,thread)=>{state.historyReads++;if(state.historyError)throw state.historyError;return options.history?options.history({user,qid,limit,mode,thread,state}):[];},
  saveAiMessage:async value=>{state.saveAttempts++;if(state.saveFail)throw Error('synthetic history storage failure');state.saved.push(value);}
 });
 mock('./db/personalLearning',{evidence:async()=>{state.evidenceReads++;return {topics:[],sessions:[],legacy:[]};}});
 mock('./db/localAgentThreads',{
  acquire:async(user,thread,mode)=>{const key=[user,thread,mode].join(':');if(!state.states.has(key))state.states.set(key,structuredClone(options.initialState||{}));state.acquisitions.push({user,thread,mode});state.active++;return {key,state:state.states.get(key)};},
  release:async()=>{state.releases++;state.active--;},save:async()=>{}
 });
 mock('./db/securityBudgets',{budgets:()=>({usage:async()=>({remaining:state.remaining}),reserve:async()=>({settle:async(...values)=>state.settlements.push(values)})})});
 mock('./services/localKnowledge',{knowledge:()=>options.knowledge||({search:async()=>options.sources||defaultSources})});
 mock('./controllers/learningRecordsController',{read:pass,grant:pass,revoke:pass});
 mock('./controllers/nuwaLearningController',{grant:pass,revoke:pass});
 mock('./routes/aiAttachments',express.Router());
 mock('./middleware/rateLimit',{aiLimiter:pass});
 // Image decoding is outside these text-only tests; attachmentContext remains real.
 const attachmentId=req.resolve('./services/chatAttachments');delete require.cache[attachmentId];
 const load=Module._load;
 try{Module._load=function(name,parent,...rest){if(name==='sharp'&&parent?.filename===attachmentId)return ()=>{throw Error('image decoding not allowed in this fixture');};return load.call(this,name,parent,...rest);};req('./services/chatAttachments');}
 finally{Module._load=load;}
 for(const file of ['./controllers/aiController','./controllers/localAgentController','./services/localAgent','./services/localPractice','./utils/directModel','./middleware/auth','./middleware/aiBudget','./routes/ai'])delete require.cache[req.resolve(file)];
 const practice=req('./services/localPractice');state.practiceWrites=0;
 mock('./services/localPractice',{...practice,localEngine:async()=>options.engine||({}),...(options.directModel?{createLocalPractice:config=>{
  const service=practice.createLocalPractice(config);
  return {...service,start:async(...args)=>{state.practiceWrites++;return service.start(...args);},respond:async(...args)=>{state.practiceWrites++;return service.respond(...args);}};
 }}:{})});
 const direct=req('./utils/directModel');mock('./utils/directModel',{createDirectModel:cfg=>direct.createDirectModel(options.directModel||{...cfg,fetchImpl:async(_url,init)=>{
  assert.ok(new URL(_url).hostname==='isolated.invalid');state.modelRequests++;
  const body=JSON.parse(init.body);state.prompts.push(body);
  if(state.providerStatus!==200)return Response.json({error:{message:'synthetic provider failure'}},{status:state.providerStatus});
  const message=options.modelReply?await options.modelReply(body,{signal:init.signal,state}):{role:'assistant',content:JSON.stringify({answer:quote,citations:[{source_id:'isolated-source',quote}]})};
  init.signal?.throwIfAborted();
  return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',...message}}],usage:{total_tokens:20}});
 }})});
 const routes=req('./routes/ai'),auth=req('./middleware/auth'),{chat}=req('./controllers/aiController');
 state.agentResults=[];
 if(options.directModel){
  const agent=req('./services/localAgent');
  mock('./services/localAgent',{...agent,localAgentChat:async(...args)=>{const result=await agent.localAgentChat(...args);state.agentResults.push(result);return result;}});
 }
 const {asyncHandler}=req('./utils/asyncHandler');
 const app=express();app.use(express.json());
 app.use((request,response,next)=>{const write=response.write;response.write=function(chunk,...rest){const raw=Buffer.isBuffer(chunk)?chunk.toString():String(chunk);for(const event of decodeEvents(raw))state.events.push({thread:request.body?.thread_id||null,event});return write.call(this,chunk,...rest);};next();});
 app.use('/api/ai',auth,routes);
 app.post('/isolated-service-chat',(request,_response,next)=>{request.user={id:1,username:'synthetic-service',service:true};request.authMode='service';next();},asyncHandler(chat));
 app.use((error,_request,response,_next)=>response.status(error.statusCode||error.status||500).json({code:error.statusCode||error.status||500,message:'isolated request rejected'}));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const url=`http://127.0.0.1:${server.address().port}`;let closed=false;
 const close=async()=>{if(closed)return;closed=true;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));};
 if(t)t.after(close);
 const token=user=>jwt.sign({id:user,username:'synthetic-'+user,jti:randomBytes(8).toString('hex')},secret,{expiresIn:'10m'});
 const request=(body,{user=1,signal,service=false}={})=>fetch(url+(service?'/isolated-service-chat':'/api/ai/chat'),{method:'POST',signal,headers:{'Content-Type':'application/json',...(!service?{Authorization:'Bearer '+token(user)}:{})},body:JSON.stringify({mode:'guide',thread_id:'isolated',reduce_motion:true,...body})});
 const post=async(body,options)=>{const response=await request(body,options),text=await response.text();return {status:response.status,headers:response.headers,text,events:response.headers.get('content-type')?.includes('text/event-stream')?decodeEvents(text):[]};};
 return {app,server,url,state,request,post,token,close,quote,source:defaultSources[0]};
}
module.exports={startIsolatedChat,decodeEvents};
