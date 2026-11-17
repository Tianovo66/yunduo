const {test,before,after}=require('node:test');
const assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const {resolve}=require('node:path');
const {randomBytes}=require('node:crypto');
const req=createRequire(resolve(__dirname,'../../SkyAsk/server/package.json'));
const express=req('express'),jwt=req('jsonwebtoken');
const secret=randomBytes(32).toString('hex');
const calls=[];
const mock=(path,exports)=>{const id=req.resolve(path);require.cache[id]={id,filename:id,loaded:true,exports};};
const pass=(_req,_res,next)=>next();
mock('./config/env',{jwtSecret:secret,corsOrigin:[]});
mock('./db/queries',{isTokenRevoked:async()=>false});
mock('./controllers/aiController',{
 chat:(request,response)=>{calls.push(request.body);response.json({code:0});},
 getHistory:(_request,response)=>{calls.push('history');response.json({code:0,data:[]});}
});
mock('./controllers/learningRecordsController',{read:pass,grant:pass,revoke:pass});
mock('./controllers/nuwaLearningController',{grant:pass,revoke:pass});
mock('./routes/aiAttachments',express.Router());
mock('./middleware/rateLimit',{aiLimiter:pass});
mock('./middleware/aiBudget',{getUsage:pass});
const auth=req('./middleware/auth');
const routes=req('./routes/ai');
const {createBrowserSecurity}=req('./middleware/browserSecurity');
let server,base;
before(async()=>{
 const app=express();app.use(express.json());app.use(createBrowserSecurity({corsOrigin:[]}));app.use('/api/ai',auth,routes);
 server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 base=`http://127.0.0.1:${server.address().port}/api/ai`;
});
after(async()=>{if(server){server.closeAllConnections();await new Promise(r=>server.close(r));}});
function token(expired=false){return jwt.sign({id:1,username:'synthetic',jti:'synthetic',...(expired?{iat:Math.floor(Date.now()/1000)-120}:{})},secret,{expiresIn:expired?'1s':'10m'});}
async function post(body,credential=token()){
 return fetch(base+'/chat',{method:'POST',headers:{'Content-Type':'application/json',...(credential?{Authorization:'Bearer '+credential}:{})},body:JSON.stringify(body)});
}
async function invalid(body){const count=calls.length;const response=await post(body);assert.equal(response.status,400);assert.equal(calls.length,count);assert.equal((await response.json()).code,400);}
async function valid(body){const count=calls.length;const response=await post(body);assert.equal(response.status,200);await response.json();assert.equal(calls.length,count+1);}
test('[CZ005:B001] blank messages stop before the business handler',async()=>{
 for(const message of ['', '  \t\n '])await invalid({message});
 await valid({message:'  升力  '});assert.equal(calls.at(-1).message,'升力');
});
test('[CZ005:B002] message length accepts 2000 and rejects 2001',async()=>{
 await valid({message:'a'.repeat(2000)});await invalid({message:'a'.repeat(2001)});
});
test('[CZ005:B003] mode thread and attachment boundaries use the production router',async()=>{
 const message='隔离消息';
 for(const extra of [{mode:'admin'},{thread_id:'a'.repeat(81)},{thread_id:'bad!'},
  {attachments:Array.from({length:4},()=>({name:'a',text:'b'}))},
  {attachments:[{name:'',text:'b'}]},{attachments:[{name:'a'.repeat(181),text:'b'}]},
  {attachments:[{name:'a',text:'   '}]},{attachments:[{name:'a',text:'b'.repeat(6001)}]}])await invalid({message,...extra});
 for(const mode of ['guide','speed'])await valid({message,mode,thread_id:'A_0-'+ 'x'.repeat(76),learning_consent:false,
  attachments:Array.from({length:3},()=>({name:'n'.repeat(180),text:'  '+'t'.repeat(6000)+'  '}))});
 assert.equal(calls.at(-1).attachments[0].text.length,6000);
});
test('[CZ005:S001] missing authentication cannot reach chat or history',async()=>{
 const count=calls.length;assert.equal((await post({message:'升力'},null)).status,401);
 assert.equal((await fetch(base+'/history')).status,401);assert.equal(calls.length,count);
});
test('[CZ005:S005] expired student JWT is rejected before business execution',async()=>{
 const count=calls.length;const response=await post({message:'升力'},token(true));
 assert.equal(response.status,401);assert.equal((await response.json()).data.expired,true);assert.equal(calls.length,count);
 await valid({message:'有效令牌对照'});
});
