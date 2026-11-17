const { test } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const config = { jwtSecret:'isolated-test-secret-not-production-1234567890', jwtExpiresIn:'15m',jwtRefreshExpiresIn:'7d',bcryptRounds:4,cookieSecure:true,refreshCookieName:'sky_refresh' };
function mock(name,exports) {const id=require.resolve(name); require.cache[id]={id,filename:id,loaded:true,exports};}
mock('../config/env',config); mock('../config/logger',{info(){},warn(){},error(){}});
const state={revoked:new Set(),cutoff:0,password:bcrypt.hashSync('initial-password-long',4),throwDb:false};
const user={id:7,username:'isolated-student',role:'user'};
const q={
  findUserByUsername:async name=> name===user.username ? {...user,password_hash:state.password}:null,
  findUserById:async()=>user,createUser:async()=>user,
  revokeToken:async jti=>{if(state.throwDb)throw new Error('db unavailable'); const fresh=!state.revoked.has(jti);state.revoked.add(jti);return fresh;},
  revokeAllUserTokens:async()=>{if(state.throwDb)throw new Error('db unavailable');state.cutoff=Math.max(state.cutoff+1,Math.floor(Date.now()/1000)+1);return state.cutoff;},
  isTokenRevoked:async(jti,id,iat)=>state.revoked.has(jti)||iat<state.cutoff,
  sessionIssuedAt:async()=>Math.max(Math.floor(Date.now()/1000),state.cutoff),
  updateUserPassword:async(id,hash)=>{state.password=hash;},deleteUser:async()=>{},
};
mock('../db/queries',q); mock('../db/adminQueries',{getUserRole:async()=> 'user'});
mock('../db/securityBudgets',{budgets:()=>({registerAttempt:async()=>{}})});
mock('../db/pool',{tx:async fn=>{const old={...state};try{return await fn();}catch(e){Object.assign(state,old);throw e;}}});
const auth=require('../controllers/authController');
const middleware=require('../middleware/auth');
function response(){return {statusCode:200,status(n){this.statusCode=n;return this;},json(v){this.body=v;return this;},cookie(){},clearCookie(){}};}
const req=(body={})=>({body,user,headers:{},cookies:{},ip:'127.0.0.1'});
const invoke=(fn,r,s)=>fn(r,s,e=>{throw e;});
test('forged logout tokens never insert arbitrary revocation records',async()=>{
  const size=state.revoked.size,res=response();
  const fake=jwt.sign({id:999,jti:'fake-victim-id'},'different-key');
  await invoke(auth.logout,{...req(),headers:{authorization:'Bearer '+fake}},res);
  assert.equal(state.revoked.size,size);assert.equal(res.statusCode,200);
});
test('logout DB failure is not reported as success',async()=>{
  state.throwDb=true;
  const signed=jwt.sign({id:7,jti:'signed-jti'},config.jwtSecret,{expiresIn:'1h'});
  await assert.rejects(invoke(auth.logout,{...req(),headers:{authorization:'Bearer '+signed}},response()),/db unavailable/);
  state.throwDb=false;
});
test('parallel refresh replay yields at most one successful rotation',async()=>{
  const refresh=jwt.sign({id:7,username:user.username,type:'refresh',jti:'once'},config.jwtSecret,{expiresIn:'1h'});
  const a=response(),b=response();
  await Promise.all([invoke(auth.refresh,req({refresh_token:refresh}),a),invoke(auth.refresh,req({refresh_token:refresh}),b)]);
  assert.deepEqual([a.statusCode,b.statusCode].sort(),[200,401]);
});
test('repeated password changes invalidate all previous tokens and retain iat on new ones',async()=>{
  const first=response();
  await invoke(auth.changePassword,req({old_password:'initial-password-long',new_password:'first-password-long'}),first);
  const one=jwt.verify(first.body.data.token,config.jwtSecret);
  assert.ok(Number.isFinite(one.iat));
  const second=response();
  await invoke(auth.changePassword,req({old_password:'first-password-long',new_password:'second-password-long'}),second);
  const two=jwt.verify(second.body.data.token,config.jwtSecret);
  assert.ok(two.iat>one.iat);
  assert.equal(await q.isTokenRevoked(one.jti,7,one.iat),true);
  assert.equal(await q.isTokenRevoked(two.jti,7,two.iat),false);
});
test('access validation rejects missing claims, refresh tokens and service bypass',async()=>{
  for(const token of [jwt.sign({id:7,username:user.username},config.jwtSecret),jwt.sign({id:7,username:user.username,jti:'r',type:'refresh'},config.jwtSecret)]) {
    const res=response(); await middleware({...req(),authMode:'service',headers:{authorization:'Bearer '+token}},res,e=>{if(e)throw e;});
    assert.equal(res.statusCode,401);
  }
});
test('shared service token cannot pick a student, JWT caller keeps authenticated identity',()=>{
  const service=require('../middleware/serviceAuth'); const res=response();
  service({headers:{'x-skyask-service-token':'anything'},query:{userId:'7'},body:{}},res,()=>{throw Error('bypass');});assert.equal(res.statusCode,403);
  let passed=false;const r={...req(),headers:{'x-skyask-service-token':'anything',authorization:'Bearer user-jwt'},query:{userId:'999'}};
  service(r,response(),()=>{passed=true;});assert.equal(passed,true);assert.equal(r.user.id,7);
});
test('browser CSRF gate rejects untrusted origins and allows authorized native transport',()=>{
  const gate=require('../middleware/browserSecurity').createBrowserSecurity({corsOrigin:['https://flyaskagent.cn']});
  for(const headers of [{origin:'https://attacker.test'},{origin:'null'},{'sec-fetch-site':'cross-site'}]) {
    const res={...response(),setHeader(){}};gate({method:'POST',headers},res,()=>{throw Error('bypass');}); assert.equal(res.statusCode,403);
  }
  let passed=false;gate({method:'POST',headers:{}},{setHeader(){}},()=>{passed=true;});assert.equal(passed,true);
});
test('password update rolls back when session revocation is unavailable',async()=>{
  state.throwDb=true;const old=state.password;
  await assert.rejects(invoke(auth.changePassword,req({old_password:'second-password-long',new_password:'third-password-long'}),response()),/db unavailable/);
  assert.equal(state.password,old);state.throwDb=false;
});
