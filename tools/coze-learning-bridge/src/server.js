import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {operations,openApi} from './contract.js';
const fail=(status,message)=>Object.assign(new Error(message),{status});
const scopes=['learning:read','learning:plan','learning:practice'];
const httpVersions=['2025-03-26','2025-06-18','2025-11-25'];
const exact=(v,keys)=>{if(!v || typeof v!=='object' || Array.isArray(v) || Object.keys(v).some(k=>!keys.includes(k)))throw fail(400,'含未声明参数，不能指定其他学生身份');};
const uuid=v=>{if(typeof v!=='string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v))throw fail(400,'本人对象ID格式无效');return v;};
function validate(value,schema){
  if(value===undefined)return;
  if(schema.type==='string' && (typeof value!=='string' || (schema.maxLength && value.length>schema.maxLength) || (schema.minLength && value.length<schema.minLength) || (schema.pattern && !new RegExp(schema.pattern).test(value))))throw fail(400,'字符串参数格式无效');
  if(schema.type==='integer' && (!Number.isSafeInteger(value) || value<schema.minimum || value>schema.maximum))throw fail(400,'整数参数超出范围');
  if(schema.enum && !schema.enum.includes(value))throw fail(400,'不支持的参数值');
  if(schema.type==='array'){if(!Array.isArray(value) || value.length<schema.minItems || value.length>schema.maxItems || new Set(value).size!==value.length)throw fail(400,'数组参数无效');for(const item of value)validate(item,schema.items);}
}
async function body(req){if(req.headers['content-type']?.split(';')[0].trim().toLowerCase()!=='application/json')throw fail(415,'需要application/json');let size=0;const chunks=[];for await(const chunk of req){size+=chunk.length;if(size>65536)throw fail(413,'请求超过限制');chunks.push(chunk);}try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw fail(400,'JSON格式无效');}}
async function responseJson(response){let text='';const reader=response.body.getReader(),decoder=new TextDecoder();let bytes=0;try{while(true){const p=await reader.read();if(p.done)break;bytes+=p.value.length;if(bytes>2*1024*1024){await reader.cancel();throw fail(502,'后端返回超过限制');}text+=decoder.decode(p.value,{stream:true});}text+=decoder.decode();}finally{reader.releaseLock();}try{return JSON.parse(text);}catch{throw fail(502,'后端未返回JSON');}}
export function createServer({upstream='http://127.0.0.1:8080',fetchImpl=fetch,now=Date.now,allowedOrigins=['https://flyaskagent.cn'],publicBase='https://flyaskagent.cn'}={}){
  const origin=new URL(upstream);
  if(origin.protocol!=='http:' || origin.hostname!=='127.0.0.1' || origin.pathname!=='/' || origin.username || origin.password || origin.search || origin.hash)throw Error('只允许固定本机飞问后端，不向外部地址转发登录凭据');
  const grants=new Map(),limits=new Map();
  function prune(){for(const [k,v] of grants)if(v.expires<=now())grants.delete(k);for(const [k,v] of limits)if(v.reset<=now())limits.delete(k);}
  function rate(req){prune();const key=req.socket.remoteAddress;const limit=limits.get(key) || {count:0,reset:now()+60000};if(limits.size>=10000 && !limits.has(key))throw fail(503,'服务繁忙');limits.set(key,limit);if(++limit.count>120)throw fail(429,'请求过于频繁');}
  async function upstreamCall(authorization,path,method='GET',data){
    let response;try{response=await fetchImpl(origin.origin+path,{method,headers:{Authorization:authorization,Accept:'application/json',...(data===undefined?{}:{'Content-Type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)}),redirect:'error',signal:AbortSignal.timeout(30000)});}catch{throw fail(503,'飞问真实学习服务暂不可用');}
    const envelope=await responseJson(response);
    if(!response.ok || envelope.code!==0){const status=[400,401,403,404,409,410,422,429].includes(response.status)?response.status:503;throw fail(status,status===401?'本人登录已失效，请回到App重新授权':status===404?'未找到本人学习对象':status===409?'状态冲突，请读取本人任务或原作答后重试':status===422?'题库或知识资料不足，未生成成功结果':status===429?'请求或额度已达上限':'飞问接口未完成请求，请核对部署与参数');}
    if(envelope.data===undefined)throw fail(502,'后端结果缺失');return envelope.data;
  }
  async function call(key,input){
    const op=operations.find(o=>o.key===key);if(!op)throw fail(404,'工具不存在');exact(input,Object.keys(op.inputSchema.properties));
    for(const k of op.inputSchema.required)if(input[k]===undefined)throw fail(400,'缺少必填参数');for(const [k,v] of Object.entries(input))validate(v,op.inputSchema.properties[k]);
    const grant=grants.get(input.learning_code);if(!grant || grant.expires<=now() || grant.uses<=0){grants.delete(input.learning_code);throw fail(401,'学习授权已失效，请在飞问App重新授权');}
    if(!grant.scopes.includes(op.scope))throw fail(403,'本次授权不包含该学习操作');grant.uses--;
    const {learning_code:_code,plan_id,task_id,exercise_id,...args}=input;
    const filters=new URLSearchParams();for(const k of ['subject_id','window_days'])if(args[k]!==undefined)filters.set(k,String(args[k]));
    let path,method='GET',data;
    switch(key){
      case 'summary':path='/api/v1/learning/coach';break;
      case 'trend':path='/api/v1/stats/trend?days='+String(args.days ?? 7);break;
      case 'evidence':path='/api/v1/learning/evidence'+(filters.size?'?'+filters:'');break;
      case 'preview':path='/api/v1/learning/plans/preview';method='POST';data=args;break;
      case 'plan':path='/api/v1/learning/plans/'+uuid(plan_id);break;
      case 'confirm':path='/api/v1/learning/plans/'+uuid(plan_id)+'/confirm';method='POST';data={};break;
      case 'task':path=`/api/v1/learning/plans/${uuid(plan_id)}/tasks/${uuid(task_id)}`;method='POST';data=args;break;
      case 'start':path=`/api/v1/learning/plans/${uuid(plan_id)}/tasks/${uuid(task_id)}/start`;method='POST';data={};break;
      case 'exercise':path='/api/v1/learning/exercises/'+uuid(exercise_id);break;
      case 'bind':path='/api/v1/learning/external-practice/bind';method='POST';data=args;break;
      case 'sync':path='/api/v1/learning/external-practice/sync';method='POST';data=args;break;
      case 'respond':path='/api/v1/learning/exercises/'+uuid(exercise_id)+'/respond';method='POST';data=args;break;
    }
    try{const result=await upstreamCall(grant.authorization,path,method,data);
      if(key==='trend'){
        if(!Array.isArray(result) || result.length>30)throw fail(502,'趋势结果格式无效');
        const trend=result.map(row=>{if(typeof row.date!=='string' || !/^\d{4}-\d\d-\d\d$/.test(row.date) || !Number.isSafeInteger(row.total) || !Number.isSafeInteger(row.correct) || row.total<0 || row.correct<0 || row.correct>row.total)throw fail(502,'趋势统计无效');return {date:row.date,total:row.total,correct:row.correct,accuracy_percent:row.total?Math.round(row.correct/row.total*100):null};});
        return {data_source:'flyask_authenticated_api',is_demo:false,days:args.days ?? 7,counting_basis:'answer_attempts_including_retries',trend,limitations:['包含重做；空日期正确率为null，不能当成0分或首答知识点证据。']};
      }
      return result;
    }catch(e){if([401,403].includes(e.status))grants.delete(input.learning_code);throw e;}
  }
  const rpcError=(id,code,message)=>({jsonrpc:'2.0',id,error:{code,message}});
  async function rpc(message){
    if(!message || Array.isArray(message) || message.jsonrpc!=='2.0' || typeof message.method!=='string' || (Object.hasOwn(message,'id') && !(typeof message.id==='string' || Number.isFinite(message.id))))return rpcError(null,-32600,'Invalid Request');
    const id=message.id,params=message.params ?? {};
    if(!Object.hasOwn(message,'id'))return null;
    if(!params || typeof params!=='object' || Array.isArray(params))return rpcError(id,-32602,'Invalid params');
    let result;
    if(message.method==='initialize'){
      if(typeof params.protocolVersion!=='string' || !params.clientInfo || !params.capabilities)return rpcError(id,-32602,'initialize requires protocolVersion, clientInfo and capabilities');
      result={protocolVersion:httpVersions.includes(params.protocolVersion)?params.protocolVersion:httpVersions[0],capabilities:{tools:{listChanged:false}},serverInfo:{name:'flyask-nuwa-personal-learning',version:'1.1.0'},instructions:'只使用飞问App真实签发的短期女娲学习码；不接收userId，不伪造记录。写回仅核验女娲原创练习的签名令牌和飞问标准知识点ID。'};
    }else if(message.method==='ping')result={};
    else if(message.method==='tools/list'){if(params.cursor!==undefined)return rpcError(id,-32602,'No pagination cursor');result={tools:operations.map(op=>({name:op.name,description:op.description,inputSchema:op.inputSchema,annotations:{readOnlyHint:op.scope==='learning:read',destructiveHint:false,idempotentHint:['summary','trend','evidence','plan','exercise','preview','confirm','start'].includes(op.key),openWorldHint:false}}))};}
    else if(message.method==='tools/call'){
      const op=operations.find(o=>o.name===params.name);if(!op)return rpcError(id,-32602,'Unknown tool');
      try{const value=await call(op.key,params.arguments || {});result={content:[{type:'text',text:JSON.stringify({code:0,data:value})}],isError:false};}
      catch(e){result={content:[{type:'text',text:JSON.stringify({code:e.status || 503,message:e.message})}],isError:true};}
    }else return rpcError(id,-32601,'Method not found');
    return {jsonrpc:'2.0',id,result};
  }
  function send(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(data===undefined?undefined:JSON.stringify(data));}
  const server=http.createServer(async(req,res)=>{try{
    rate(req);if(req.headers.origin && !allowedOrigins.includes(req.headers.origin))throw fail(403,'来源不允许');
    const url=new URL(req.url,'http://localhost');if(url.search)throw fail(400,'不接受未声明查询参数');
    if(req.headers['x-skyask-service-token'])throw fail(403,'共享服务凭据不能替代学生授权');
    if(req.method==='GET' && url.pathname==='/health')return send(res,200,{status:'ok',name:'flyask-nuwa-learning-bridge',version:'1.1.0'});
    const roots=['/plugins/nuwa-learning','/plugins/coze-learning'];
    const root=roots.find(value=>url.pathname===value || url.pathname.startsWith(value+'/'));
    const mcpPath=['/nuwa-learning/mcp','/coze-learning/mcp'].includes(url.pathname);
    if(!root && !mcpPath)throw fail(404,'接口不存在');
    if(req.method==='GET' && url.pathname===root+'/openapi.json')return send(res,200,openApi(publicBase));
    if(req.method!=='POST')return send(res,405,{code:405,message:'仅支持POST'});
    const input=await body(req);
    if(url.pathname===root+'/authorize'){
      exact(input,['consent','scopes']);if(input.consent!==true || !Array.isArray(input.scopes) || !input.scopes.length || input.scopes.some(s=>!scopes.includes(s)) || new Set(input.scopes).size!==input.scopes.length)throw fail(400,'需要学生明确确认本次授权及范围');
      const auth=req.headers.authorization;if(typeof auth!=='string' || !/^Bearer [A-Za-z0-9_.-]{1,8192}$/.test(auth))throw fail(401,'需要飞问本人登录');
      await upstreamCall(auth,'/api/v1/stats/mine');prune();if(grants.size>=1000)throw fail(503,'授权容量已满');
      const learning_code=randomBytes(24).toString('base64url'),expires=now()+300000;grants.set(learning_code,{authorization:auth,expires,uses:40,scopes:input.scopes});
      return send(res,200,{code:0,data:{learning_code,expires_at:new Date(expires).toISOString(),usage_limit:40,scope:input.scopes}});
    }
    if(url.pathname===root+'/revoke'){exact(input,['learning_code']);validate(input.learning_code,operations[0].inputSchema.properties.learning_code);if(!input.learning_code)throw fail(400,'需要学习码');grants.delete(input.learning_code);return send(res,200,{code:0,data:{revoked:true}});}
    if(mcpPath){
      const accept=req.headers.accept || '';if(!accept.includes('application/json') || !accept.includes('text/event-stream'))throw fail(406,'Accept需要同时包含application/json和text/event-stream');
      if(input?.method!=='initialize' && req.headers['mcp-protocol-version'] && !httpVersions.includes(req.headers['mcp-protocol-version']))throw fail(400,'请通过initialize协商支持的HTTP协议版本');
      const value=await rpc(input);return send(res,value===null?202:200,value===null?undefined:value);
    }
    const data=await call(url.pathname.slice(root.length+1),input);return send(res,200,root==='/plugins/nuwa-learning'?data:{code:0,data});
  }catch(e){if(!res.headersSent)send(res,e.status || 503,{code:e.status || 503,message:e.status?e.message:'接入服务未完成请求'});else res.end();}});
  server.requestTimeout=35000;server.headersTimeout=10000;return server;
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const port=Number(process.env.FLYASK_LEARNING_BRIDGE_PORT || process.env.FLYASK_BRIDGE_PORT || 3473);if(!Number.isSafeInteger(port) || port<1 || port>65535)throw Error('端口无效');
  const server=createServer({upstream:process.env.FLYASK_LEARNING_BRIDGE_UPSTREAM || process.env.FLYASK_BRIDGE_UPSTREAM || 'http://127.0.0.1:8080',allowedOrigins:(process.env.FLYASK_LEARNING_BRIDGE_ORIGINS || process.env.FLYASK_BRIDGE_ORIGINS || 'https://flyaskagent.cn').split(',')});
  server.listen(port,'127.0.0.1',()=>process.stderr.write(`FlyAsk Nuwa learning bridge on loopback:${port}\n`));
  for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{server.close();server.closeIdleConnections();});
}
