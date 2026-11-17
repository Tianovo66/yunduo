const BASE = 'http://localhost:3456';
const u = 'forge_probe_' + Date.now().toString(36);
const pw = 'Test@1234';
async function j(r){const t=await r.text();try{return JSON.parse(t)}catch{return {_raw:t}}}
const reg = await j(await fetch(BASE+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:u,password:pw})}));
const login = await j(await fetch(BASE+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:u,password:pw})}));
const token = login.data?.token;
console.log('register:', reg.code, '| login:', login.code, '| token_len:', token?token.length:0);
if(!token){console.log('NO TOKEN, abort'); process.exit(1);}
const H = {Authorization:'Bearer '+token, 'Content-Type':'application/json'};
const ov = await j(await fetch(BASE+'/api/learning/overview',{headers:H}));
console.log('overview code:', ov.code,
  '| growth:', JSON.stringify(ov.data?.profile?.growth?.name)+' Lv'+ov.data?.profile?.growth?.level,
  '| points:', ov.data?.profile?.growth?.points,
  '| dailyCount:', ov.data?.profile?.daily_quiz_count,
  '| daily.total:', ov.data?.daily?.total);
const pf = await j(await fetch(BASE+'/api/learning/profile',{headers:H}));
console.log('profile code:', pf.code, '| options:', JSON.stringify(pf.data?.options?.daily_quiz_options), '| growthName:', pf.data?.growth?.name);
const ck = await j(await fetch(BASE+'/api/learning/checkin',{method:'POST',headers:H}));
console.log('checkin code:', ck.code, '| gained:', ck.data?.gained, '| streak:', ck.data?.streak, '| growthName:', ck.data?.growth?.name);
const dl = await j(await fetch(BASE+'/api/learning/daily',{headers:H}));
console.log('daily code:', dl.code, '| total:', dl.data?.total, '| questions_len:', dl.data?.questions?.length, '| first_q_has_options:', dl.data?.questions?.[0]?.options?.length);
const set = await j(await fetch(BASE+'/api/learning/settings',{method:'PATCH',headers:H,body:JSON.stringify({daily_quiz_count:15})}));
console.log('settings(15) code:', set.code, '| applied_today:', set.data?.applied_today, '| daily_quiz_count:', set.data?.daily_quiz_count);
const set2 = await j(await fetch(BASE+'/api/learning/settings',{method:'PATCH',headers:H,body:JSON.stringify({daily_quiz_count:999})}));
console.log('settings(999 out-of-range) code:', set2.code, '(expect 400)');
