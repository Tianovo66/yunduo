const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
function mock(name,exports){const id=require.resolve(name);require.cache[id]={id,filename:id,loaded:true,exports};}
const config={isProd:true,isDev:false,trustProxy:'loopback',corsOrigin:['https://flyaskagent.cn'],jwtSecret:'isolated-http-test-secret-only-1234567890',refreshCookieName:'sky_refresh',
  loginRateLimit:{windowMs:60000,max:30},aiRateLimit:{windowMs:60000,max:20},uploadRateLimit:{windowMs:60000,max:10}};
mock('../config/env',config);mock('../config/logger',{info(){},warn(){},error(){}});
mock('../db/init',{initDatabase:async()=>{throw Error('test must never initialize DB');}});
mock('../db/pool',{q:async()=>[],one:async()=>null,run:async()=>({}),tx:async fn=>fn(),close:async()=>{},toInt:(v,f)=>Number(v)||f});
mock('../db/queries',{isTokenRevoked:async()=>false,getSubjectTree:async()=>[]});
mock('../controllers/authController',{
  register:(_r,s)=>s.status(201).json({code:0}),login:(_r,s)=>s.json({code:0}),refresh:(_r,s)=>s.json({code:0}),logout:(_r,s)=>s.json({code:0}),changePassword:(_r,s)=>s.json({code:0}),deleteAccount:(_r,s)=>s.json({code:0}),
});
mock('../controllers/uploadController',{upload:(r,s)=>s.json({code:0,size:r.file.size})});
const app=require('../index');
let server,base;
const token=jwt.sign({id:7,username:'isolated-student',jti:'isolated-jti'},config.jwtSecret,{expiresIn:'1h'});
const headers={ 'Content-Type':'application/json',Origin:'https://flyaskagent.cn',Authorization:'Bearer '+token };
before(async()=>{server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));base=`http://127.0.0.1:${server.address().port}`;});
after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
const post=(url,body,extra={})=>fetch(base+url,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(body)});
test('registration validates types, username alphabet and strong new passwords',async()=>{
  for(const body of [{username:['a','b'],password:'a-very-long-password'}, {username:'student',password:'abc123'}, {username:'<script>',password:'a-very-long-password'}]) {
    assert.equal((await post('/api/auth/register',body)).status,400);
  }
  assert.equal((await post('/api/v1/auth/register',{username:'学生01',password:'a-very-long-password'})).status,201);
});
test('legacy passwords still pass login validation; strengthened new password required',async()=>{
  assert.equal((await post('/api/auth/login',{username:'student',password:'abc123'})).status,200);
  assert.equal((await fetch(base+'/api/auth/password',{method:'PUT',headers,body:JSON.stringify({old_password:'abc123',new_password:'123456'})})).status,400);
});
test('API aliases cannot escape origin checks, unsupported origin gets 403',async()=>{
  for(const path of ['/api/auth/login','/api/v1/auth/login']) assert.equal((await post(path,{username:'student',password:'abc123'},{Origin:'https://attacker.test'})).status,403);
});
test('shared service credential never grants user or admin API access',async()=>{
  const r=await fetch(base+'/api/stats/mine?userId=1',{headers:{'X-SkyAsk-Service-Token':'test'}});assert.equal(r.status,403);
  assert.equal((await fetch(base+'/api/stats/mine?userId=1')).status,401);
});
test('production security headers and API no-store are present',async()=>{
  const r=await fetch(base+'/api/health');
  assert.equal(r.headers.get('x-powered-by'),null);assert.equal(r.headers.get('cache-control'),'no-store');
  assert.match(r.headers.get('content-security-policy'),/object-src 'none'/);assert.equal(r.headers.get('x-content-type-options'),'nosniff');
  assert.match(r.headers.get('content-security-policy'), /frame-src 'self' https:\/\/agent\.nuwax\.com(?:;|$)/);
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});
test('oversized JSON and malformed JSON return client errors without a stack trace',async()=>{
  const r=await post('/api/auth/login',{username:'x'.repeat(1100000),password:'abc123'});assert.equal(r.status,413);
  const bad=await fetch(base+'/api/auth/login',{method:'POST',headers,body:'{broken'});assert.equal(bad.status,400);
  assert.equal((await bad.json()).stack,undefined);
});
test('uploads reject MIME mismatch, SVG and oversized dimensions; valid PNG reaches controller',async()=>{
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZV0AAAAASUVORK5CYII=','base64');
  async function upload(bytes,name,type){const form=new FormData();form.append('file',new Blob([bytes],{type}),name);return fetch(base+'/api/upload',{method:'POST',headers:{Authorization:'Bearer '+token},body:form});}
  assert.equal((await upload(png,'test.png','image/jpeg')).status,400);
  assert.equal((await upload(Buffer.from('<svg/>'),'test.svg','image/svg+xml')).status,400);
  const huge=Buffer.from(png);huge.writeUInt32BE(100000,16);
  assert.equal((await upload(huge,'test.png','image/png')).status,400);
  assert.equal((await upload(png,'test.png','image/png')).status,200);
});
