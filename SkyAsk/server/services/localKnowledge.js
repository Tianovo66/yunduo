const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { fail } = require('./learningEvidence');
const SUBJECTS = {flight_principles:'飞行原理',flight_performance:'飞行性能',aviation_meteorology:'航空气象',aircraft_systems:'飞行系统',civil_aviation_regulations:'民航法规',weight_balance_flight_planning:'载物平衡与飞行计划'};
function terms(text) {
  const s=String(text).normalize('NFKC').toLowerCase();
  const words=s.match(/[a-z0-9_]+|[\p{Script=Han}]+/gu)||[];
  return words.flatMap(w=>/[\p{Script=Han}]/u.test(w)?w.length===1?[w]:Array.from({length:w.length-1},(_,i)=>w.slice(i,i+2)):[w]);
}
function split(text,max=600) {
  const lines=text.replace(/\r\n/g,'\n').split('\n');let start=1,buf='',chunks=[];
  for(let i=0;i<lines.length;i++) {
    if(buf.length+lines[i].length>max&&buf.trim()) {chunks.push({text:buf.trim(),line:start});buf=Array.from(buf).slice(-180).join('')+'\n';start=Math.max(start,i-3);}
    if(lines[i].length>max) {
      if(buf.trim())chunks.push({text:buf.trim(),line:start});buf='';
      const chars=Array.from(lines[i]);for(let n=0;n<chars.length;n+=max-180)chunks.push({text:chars.slice(n,n+max).join(''),line:i+1});start=i+2;
    } else buf+=lines[i]+'\n';
  }
  if(buf.trim())chunks.push({text:buf.trim(),line:start});return chunks;
}
function createKnowledge({root,now=Date.now,fsImpl=fs,onRefreshError=()=>console.warn('本地知识库刷新失败，继续使用上次完整索引；请检查知识库状态。')}={}) {
  root=path.resolve(root||process.env.FLYASK_KNOWLEDGE_ROOT||path.join(__dirname,'../../../知识库/上传女娲'));
  let index=[],stamp=null,lastAttempt=null,pending,files=0,cache=new Map(),refreshError=null;
  async function refresh(force=false) {
    if(!force&&lastAttempt!==null&&now()-lastAttempt<60000)return;
    if(pending)return pending;
    lastAttempt=now();
    pending=(async()=>{
      const canonical=await fsImpl.realpath(root).catch(()=>{throw fail(503,'本地知识库目录不存在，请配置FLYASK_KNOWLEDGE_ROOT');});
      const next=[],nextCache=new Map();let count=0,bytes=0;
      async function walk(dir) {
        for(const e of await fsImpl.readdir(dir,{withFileTypes:true})) {
          if(e.isSymbolicLink()||e.name.startsWith('.'))continue;
          const file=path.join(dir,e.name);
          if(e.isDirectory())await walk(file);
          else if(e.isFile()&&e.name.endsWith('.md')) {
            if(++count>3000)throw fail(503,'知识库文件量超过单机索引配置上限');
            const stat=await fsImpl.stat(file);bytes+=stat.size;
            if(stat.size>20*1024*1024||bytes>400*1024*1024)throw fail(503,'知识库体积超过单机索引配置上限');
            const rel=path.relative(canonical,file).split(path.sep).join('/');
            const signature=[stat.mtimeMs,stat.ctimeMs,stat.size].join(':');
            let entry=cache.get(rel);
            if(!entry||entry.signature!==signature) {
              const text=await fsImpl.readFile(file,'utf8');
              const pathTerms=terms(rel);
              const chunks=split(text).map(c=>{
                const textTerms=terms(c.text),freq=new Map();
                for(const t of [...pathTerms,...textTerms])freq.set(t,(freq.get(t)||0)+1);
                return {id:crypto.createHash('sha256').update(rel+'\n'+c.line+'\n'+c.text).digest('hex').slice(0,20),file:rel,locator:`第${c.line}行起`,locator_type:'markdown_lines',text:c.text,freq,latin:new Set(textTerms.filter(t=>/^[a-z][a-z0-9_]+$/.test(t))),length:[...freq.values()].reduce((a,b)=>a+b,0)};
              });
              entry={signature,chunks};
            }
            nextCache.set(rel,entry);next.push(...entry.chunks);
            // Yield during rebuilds so the previous index can still serve requests.
            await new Promise(resolve=>setImmediate(resolve));
          }
        }
      }
      await walk(canonical);index=next;cache=nextCache;files=count;stamp=now();refreshError=null;
    })().catch(e=>{refreshError='知识库刷新失败，继续使用上次完整索引';throw e;}).finally(()=>{pending=null;});return pending;
  }
  async function search(query,{subject,limit=6}={}) {
    if(typeof query!=='string'||!query.trim()||query.length>500)throw fail(400,'检索问题须为1至500字符');
    if(subject!==undefined&&(typeof subject!=='string'||(!Object.hasOwn(SUBJECTS,subject)&&subject!=='aviation_general')))throw fail(400,'学科标识无效');
    if(stamp===null)await (pending||refresh(true));
    else if(!pending&&(lastAttempt===null||now()-lastAttempt>=60000))void refresh().catch(onRefreshError);
    // Speed-change explanations need both the relation and its formula/conditions.
    const expanded=/(?:速度|空速)/u.test(query)&&/(?:变化|加倍|翻倍|倍数|几倍|四倍|平方|为什么)/u.test(query)?query+' 空速 真空速 公式 参数 条件':query;
    const ts=[...new Set(terms(expanded))];if(!ts.length)return [];
    const anchor=[...new Intl.Segmenter('zh',{granularity:'word'}).segment(query)].map(s=>s.segment).find(s=>/[\p{Script=Han}]/u.test(s)&&s.length>=2);
    const folder=SUBJECTS[subject];let docs=folder?index.filter(d=>d.file.startsWith(folder+'/')):index;
    // An explicit abbreviation is more specific than generic words such as
    // “原则”. Prefer actual text containing it, rather than unrelated chapters.
    const latin=ts.filter(t=>/^[a-z][a-z0-9_]+$/.test(t));
    if(latin.length){const matched=docs.filter(d=>latin.some(t=>d.latin.has(t)));if(matched.length)docs=matched;}
    const avg=docs.reduce((s,d)=>s+d.length,0)/Math.max(1,docs.length);
    const df=new Map(ts.map(t=>[t,docs.reduce((n,d)=>n+(d.freq.has(t)?1:0),0)]));
    return docs.map(d=>({d,score:ts.reduce((s,t)=>{const f=d.freq.get(t)||0;if(!f)return s;return s+Math.log(1+(docs.length-(df.get(t)||0)+.5)/((df.get(t)||0)+.5))*f*2.2/(f+1.2*(.25+.75*d.length/(avg||1)));},0)*(anchor&&!d.text.includes(anchor)?0.3:1)}))
      .filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,Math.max(1,Math.min(10,limit))).map(({d,score})=>({id:d.id,file:d.file,locator:d.locator,locator_type:d.locator_type,text:d.text,score:+score.toFixed(4)}));
  }
  return {search,refresh,stats:()=>({files,chunks:index.length,indexed_at:stamp!==null?new Date(stamp).toISOString():null,refreshing:!!pending,refresh_error:refreshError,method:'bm25_cjk_bigrams',subjects:SUBJECTS})};
}
let singleton;
module.exports={createKnowledge,terms,split,SUBJECTS,knowledge:()=>singleton||=(createKnowledge())};
