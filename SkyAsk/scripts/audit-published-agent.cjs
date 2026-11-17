const fs = require('node:fs');
const path = require('node:path');
require('../server/node_modules/dotenv').config({path:path.resolve(__dirname,'../server/.env')});
const key = process.env.NUWA_AGENT_API_KEY;
const base = 'https://agent.nuwax.com';
const selected = new Set(['33295753','33301418']);
function summarize(value, prefix='', rows=[]) {
  if (!value || typeof value !== 'object' || rows.length > 100) return rows;
  if (!Array.isArray(value)) {
    const keys=['id','agentId','name','agentName','type','modelId','modelName','status','publishStatus','allowOtherModel','overCallLimit','paymentRequired'];
    const row=Object.fromEntries(keys.filter(k=>Object.hasOwn(value,k)&&['string','number','boolean'].includes(typeof value[k])).map(k=>[k,value[k]]));
    if (Object.keys(row).length) rows.push({path:prefix,...row});
  }
  for (const [k,v] of Object.entries(value)) {
    if (v && typeof v === 'object' && !/header|secret|key|credential|prompt|message|history|variable|knowledge/i.test(k)) summarize(v,prefix?`${prefix}.${k}`:k,rows);
  }
  return rows;
}
async function get(p) {
  const res=await fetch(base+p,{headers:{Authorization:`Bearer ${key}`},redirect:'error',signal:AbortSignal.timeout(20000)});
  let value;try{value=await res.json();}catch{value=null;}
  return {status:res.status,value};
}
(async()=>{
  const result=await get('/api/v1/agent');
  console.log(JSON.stringify({http:result.status,code:result.value?.code,dataKeys:result.value?.data&&Object.keys(result.value.data).slice(0,15)}));
  let data=result.value?.data;
  const records=Array.isArray(data)?data:(data?.agentId||data?.id)?[data]:Object.values(data||{}).find(Array.isArray)||[data];
  for (const record of records) {
    if (!record || (!selected.has(String(record.id))&&!selected.has(String(record.agentId)))) continue;
    console.log(JSON.stringify({agent:record.id??record.agentId,fields:Object.keys(record),metadata:summarize(record)},null,2));
  }
})().catch(e=>{console.error(JSON.stringify({error:e.message}));process.exitCode=1;});
