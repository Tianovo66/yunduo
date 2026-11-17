const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSecurityBudgets } = require('../db/securityBudgets');
const { ipKey, beijingDay, nextReset } = require('../utils/securityPolicy');
const { prepareRequest, providerTokens } = require('../utils/tokenBudget');

// Isolated storage model: transactions serialize, roll back, and share state
// across service instances. Production MySQL execution is a separate gate.
function storage() {
  let counters = new Map(), leases = new Map(), queue = Promise.resolve();
  return {
    async tx(fn) {
      const previous = queue; let release; queue = new Promise(r=>{release=r;}); await previous;
      const old = [new Map(counters), new Map(leases)];
      try { return await fn(); } catch(e) { [counters,leases] = old; throw e; } finally { release(); }
    },
    async one(sql,p=[]) {
      if (sql.includes('SELECT used')) return { used:counters.get(`${p[0]}|${p[1]}`) || 0 };
      if (sql.includes('COUNT(*)')) return {n:leases.size,request_id:leases.get(p[0])?.request_id||null};
      if (sql.includes('SELECT request_id')) return leases.get(p[0]) || null;
      throw new Error('unexpected read: '+sql);
    },
    async q(sql,p=[]) {
      if(sql.includes('SELECT bucket,used'))return p.slice(1).map(bucket=>({bucket,used:counters.get(`${bucket}|${p[0]}`)||0}));
      throw new Error('unexpected query: '+sql);
    },
    async run(sql,p=[]) {
      if (sql.startsWith('INSERT INTO security_daily_usage')) {for(let i=0;i<p.length;i+=2){const key=`${p[i]}|${p[i+1]}`;if(!counters.has(key))counters.set(key,0);}}
      else if (sql.includes('used=used+?')) {for(const bucket of p.slice(2)){const key=`${bucket}|${p[1]}`;counters.set(key,counters.get(key)+p[0]);}}
      else if(sql.includes('used=GREATEST')) {const count=(sql.match(/WHEN \?/g)||[]).length,day=p[count*2];for(let i=0;i<count;i++){const key=`${p[i*2]}|${day}`;counters.set(key,Math.max(0,counters.get(key)+p[i*2+1]));}}
      else if(sql.startsWith('DELETE FROM security_ai_leases WHERE expires')) { /* deterministic clock has no expired leases */ }
      else if(sql.startsWith('INSERT INTO security_ai_leases')) leases.set(p[0],{request_id:p[1]});
      else if(sql.startsWith('DELETE FROM security_ai_leases')) {const found=leases.get(p[0])?.request_id===p[1]; if(found)leases.delete(p[0]); return {affectedRows:found?1:0};}
      else throw new Error('unexpected write: '+sql);
      return {affectedRows:1};
    },
  };
}
const config = { aiDailyMax:2000, aiIpDailyMax:10000, aiGlobalDailyMax:20000, aiMaxConcurrent:8, jwtSecret:'isolated-test-pepper', registerIpDailyMax:2,registerGlobalDailyMax:3 };
test('token pre-reservation cannot be raced across instances; failure rolls back admission', async()=>{
  const db=storage(), a=createSecurityBudgets(db,config), b=createSecurityBudgets(db,config);
  const results=await Promise.allSettled([a.reserve(1,'127.0.0.1',1500),b.reserve(1,'127.0.0.1',1500)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await b.usage(1)).used,1500);
  await results.find(r=>r.status==='fulfilled').value.settle(true,1000);
  assert.equal((await b.usage(1)).remaining,1000);
});
test('success charges provider total, settles once, persists across instance restart',async()=>{
  const db=storage(), a=createSecurityBudgets(db,config), r=await a.reserve(7,'127.0.0.1',1800);
  await Promise.all([r.settle(true,1000),r.settle(false)]);
  const b=createSecurityBudgets(db,config);
  assert.equal((await b.usage(7)).used,1000);
});
test('failure refunds personal budget; network attempts remain bounded',async()=>{
  const db=storage(), a=createSecurityBudgets(db,{...config,aiIpDailyMax:2000});
  await (await a.reserve(1,'127.0.0.1',1500)).settle(false);
  assert.equal((await a.usage(1)).used,0);
  await assert.rejects(a.reserve(2,'127.0.0.1',1500),e=>e.statusCode===429);
});
test('missing usage conservatively charges reservation, never pretends actual',async()=>{
  const a=createSecurityBudgets(storage(),config), r=await a.reserve(1,'127.0.0.1',1200);
  await r.settle(true); assert.equal((await a.usage(1)).used,1200);
});
test('one active request per user and a global concurrency ceiling',async()=>{
  const a=createSecurityBudgets(storage(),{...config,aiMaxConcurrent:1});
  const r=await a.reserve(1,'127.0.0.1',200);
  await assert.rejects(a.reserve(2,'127.0.0.2',200),e=>e.statusCode===429);
  assert.equal((await a.usage(2)).used,0);
  await r.settle(false); await (await a.reserve(2,'127.0.0.2',200)).settle(true,100);
});
test('Beijing midnight resets new admissions and refunds original day only',async()=>{
  let now=Date.parse('2026-10-15T15:59:59Z');
  const a=createSecurityBudgets(storage(),config,()=>now), r=await a.reserve(1,'127.0.0.1',1200);
  assert.equal((await a.usage(1)).reset_at,'2026-10-15T16:00:00.000Z');
  now+=2000; assert.equal((await a.usage(1)).used,0); await r.settle(false);
  assert.equal((await a.usage(1)).used,0);
  assert.equal(beijingDay(now),'2026-10-16'); assert.equal(nextReset(now),'2026-10-16T16:00:00.000Z');
});
test('registration cap survives new instances and IP rotation hits global cap',async()=>{
  const db=storage(),a=createSecurityBudgets(db,config);
  await a.registerAttempt('127.0.0.1'); await a.registerAttempt('127.0.0.1');
  await assert.rejects(createSecurityBudgets(db,config).registerAttempt('127.0.0.1'),e=>e.statusCode===429);
  await a.registerAttempt('127.0.0.2'); await assert.rejects(a.registerAttempt('127.0.0.3'),e=>e.statusCode===429);
});
test('IPv6 privacy rotation and mapped IPv4 do not create new budget identities',()=>{
  assert.equal(ipKey('2001:db8:1234:1::abcd','s'),ipKey('2001:0db8:1234:0001:9876::1','s'));
  assert.equal(ipKey('::ffff:1.2.3.4','s'),ipKey('1.2.3.4','s'));
  assert.notEqual(ipKey('1.2.3.4','s'),ipKey('1.2.3.4','t'));
});
test('request preparation bounds context and cannot authorize negative or fake provider usage',()=>{
  const messages=[{role:'system',content:'教学'},{role:'assistant',content:'a'.repeat(20000)},{role:'user',content:'问题'}];
  const p=prepareRequest(messages,3000); assert.equal(p.contextTrimmed,true); assert.ok(p.reserved<=3000);
  assert.throws(()=>prepareRequest(messages,100),e=>e.statusCode===429);
  assert.equal(providerTokens({total_tokens:1000}),1000); assert.equal(providerTokens({total_tokens:-1}),null);
  assert.equal(providerTokens({prompt_tokens:23,completion_tokens:977}),1000);
});
