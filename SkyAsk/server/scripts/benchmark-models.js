// Same-provider, bounded comparison. No student records or credentials in output.
const fs=require('node:fs'),path=require('node:path');
const cfg=require('../config/env').localAgent;
const {createDirectModel}=require('../utils/directModel');
const {knowledge}=require('../services/localKnowledge');
const {sourceDisplayName}=require('../utils/sourceDisplay');
const output=path.resolve(__dirname,'../../output/live-native-audit/'+(process.argv.includes('--mel-only')?'model-comparison-mel-diagnostic.json':'model-comparison-20261029.json'));
const models=[...new Set((process.env.FLYASK_MODEL_CANDIDATES||[cfg.model,'spark-x2.6-4b'].join(',')).split(',').map(s=>s.trim()).filter(Boolean))].slice(0,3);
if(models.some(m=>!/^[a-z0-9_.:/-]{1,100}$/i.test(m)))throw Error('Invalid model ID');
(async()=>{
 const report={started_at:new Date().toISOString(),provider_host:new URL(cfg.endpoint).hostname,models:[]};
 const cases=[{name:'MEL',query:'MEL 最低设备清单',question:'用两句话解释MEL与MMEL的关系。',expected:/更(?:为)?严格|不.*宽松|不.*放宽|不(?:得|能)?低于/},{name:'升力',query:'升力 相对气流',question:'升力方向与相对气流是什么关系？只回答一句。',expected:/垂直/}];
 for(const c of cases)c.sources=(await knowledge().search(c.query,{limit:3})).map(s=>({id:s.id,file:sourceDisplayName(s),text:s.text}));
 for(const modelName of models){
  const model=createDirectModel({...cfg,model:modelName,answerModel:'',reviewModel:''}),row={model:modelName,cases:[]};
  const run=async(name,fn)=>{const at=performance.now();let tokens=0;try{const result=await fn(u=>{tokens+=u.total_tokens||0;});row.cases.push({name,passed:typeof result==='object'?result.passed:!!result,...(typeof result==='object'?{detail:result.detail}:{}),ms:Math.round(performance.now()-at),tokens});}catch(e){row.cases.push({name,passed:false,error:e.message,ms:Math.round(performance.now()-at),tokens});}console.log(JSON.stringify({model:modelName,...row.cases.at(-1)}));};
  await run('JSON与算术',async usage=>(await model.object('只返回JSON对象，字段answer为数字。',{question:'按题设公式 V=100*sqrt(4) 计算V。'},{maxTokens:200,onUsage:usage})).answer===200);
  if(!row.cases[0].error){
   for(const c of cases.filter(c=>!process.argv.includes('--mel-only')||c.name==='MEL'))await run(c.name,async usage=>{const v=await model.object('只依据给定sources回答。输出JSON {answer:string,citations:[{source_id:string,quote:string}]}。引文必须是连续原文，不得编造或改写。',{question:c.question,sources:c.sources},{maxTokens:700,onUsage:usage});const valid=typeof v.answer==='string'&&c.expected.test(v.answer)&&Array.isArray(v.citations)&&v.citations.length>0&&v.citations.every(x=>{const s=c.sources.find(s=>s.id===x.source_id);return s&&typeof x.quote==='string'&&x.quote.length>=4&&s.text.replace(/\s+/g,'').includes(x.quote.replace(/\s+/g,''));});return {passed:valid,detail:{answer:v.answer,citations:v.citations,expected_term:c.expected.test(v.answer||''),sources:c.sources.map(s=>({id:s.id,file:s.file}))}};});
   if(!process.argv.includes('--mel-only'))await run('工具调用',async usage=>{const r=await model.complete({messages:[{role:'user',content:'请调用sum工具计算17加28，不要直接回答。'}],tools:[{type:'function',function:{name:'sum',description:'计算a+b',parameters:{type:'object',properties:{a:{type:'number'},b:{type:'number'}},required:['a','b']}}}],maxTokens:300,onUsage:usage});const c=r.tool_calls?.[0],a=JSON.parse(c?.function?.arguments||'{}');return c?.function?.name==='sum'&&a.a+a.b===45;});
  }
  row.passed=row.cases.length===4&&row.cases.every(c=>c.passed);row.total_ms=row.cases.reduce((n,c)=>n+c.ms,0);report.models.push(row);fs.writeFileSync(output,JSON.stringify(report,null,2));
 }
 const eligible=report.models.filter(r=>r.passed);report.fastest_passing=eligible.sort((a,b)=>a.total_ms-b.total_ms)[0]?.model||null;report.finished_at=new Date().toISOString();fs.writeFileSync(output,JSON.stringify(report,null,2));
 console.log(JSON.stringify({output,fastest_passing:report.fastest_passing}));
})();
