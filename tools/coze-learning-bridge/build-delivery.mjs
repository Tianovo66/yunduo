import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {openApi as personalOpenApi} from './src/contract.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),out=path.join(root,'比赛资料/智能体大赛/交付/历史版本/旧扣子导出');
const json=(p,v)=>write(p,JSON.stringify(v,null,2)+'\n');
async function write(relative,text){const target=path.join(out,relative);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,text,'utf8');}
const read=async relative=>JSON.parse(await fs.readFile(path.join(root,relative),'utf8'));
// Translate JSON Schema 2020 keywords into OpenAPI 3.0 equivalents, retaining constraints.
export function to30(value){
  if(Array.isArray(value))return value.map(to30);if(value===null || typeof value!=='object')return value;
  const result={};for(const [key,v] of Object.entries(value)){
    if(['$schema','$id'].includes(key))continue;
    if(key==='const'){result.enum=[v];continue;}
    if(['exclusiveMinimum','exclusiveMaximum'].includes(key) && typeof v==='number'){result[key==='exclusiveMinimum'?'minimum':'maximum']=v;result[key]=true;continue;}
    if(key==='dependentRequired'){result.allOf=[...(result.allOf || []),...Object.entries(v).map(([field,dependencies])=>({anyOf:[{not:{required:[field]}},{required:[field,...dependencies]}]}))];continue;}
    if(key==='allOf'){result.allOf=[...(result.allOf || []),...to30(v)];continue;}
    result[key]=to30(v);
  }return result;
}
function prefixDocument(doc){
  const parts=Object.keys(doc.paths).map(p=>p.split('/').slice(1));let length=0;
  while(parts.length && parts.every(p=>p[length]!==undefined && p[length]===parts[0][length]) && parts.every(p=>length<p.length-1))length++;
  const prefix=length?'/'+parts[0].slice(0,length).join('/'):'';
  if(prefix){doc.servers=doc.servers.map(s=>({...s,url:s.url.replace(/\/$/,'')+prefix}));doc.paths=Object.fromEntries(Object.entries(doc.paths).map(([p,v])=>[p.slice(prefix.length),v]));}
  doc.openapi='3.0.3';return to30(doc);
}
const artifacts=[];
async function deliver(file,doc,source,status){doc=prefixDocument(doc);await json(file,doc);artifacts.push({file,source,status,operations:Object.values(doc.paths).flatMap(item=>Object.values(item).filter(v=>v?.operationId).map(v=>v.operationId)),servers:doc.servers});}
await deliver('插件/01_本人学习档案_OpenAPI.json',await read('tools/learning-records-plugin/openapi-nuwa.json'),'tools/learning-records-plugin/openapi-nuwa.json','已有真实档案服务；本轮未检查生产发布态；只读短期码，不含演示接口');
const practice=await read('tools/original-practice-plugin/openapi-aviation.json');practice.info.title='云朵法规与课程多题型练习';practice.info.description='工作流从民航法规知识库检索，独立出题与审题，简答逐点评价；插件校验引用、规则判分和保存本次练习。教材只辅助解释。本接口尚不把本次练习写入个人App账号。';
const lawStart=practice.paths['/plugins/original-practice/aviation/start'].post.requestBody.content['application/json'].schema;
lawStart.properties.subject.default='civil_aviation_regulations';
lawStart.properties.subject.description='学科标识：民航法规使用civil_aviation_regulations；由工作流明确传入，不根据标题猜测App学科ID';
lawStart.required=['subject','topic','question_type','sources_json','question_json','review_json'];
await deliver('插件/02_法规与课程多题型_OpenAPI.json',practice,'tools/original-practice-plugin/openapi-aviation.json','既有多题型接口；personal_record_saved仍为false；个人回写使用04接入层，不冒充已同步');
await deliver('插件/03_保留的数值练习_OpenAPI.json',await read('tools/original-practice-plugin/openapi.json'),'tools/original-practice-plugin/openapi.json','保留旧数值练习兼容，非民航全科题库');
await deliver('插件/需部署新服务后启用/04_本人证据计划与练习_OpenAPI.json',personalOpenApi(),'tools/coze-learning-bridge/src/contract.js','本地新接入层；须部署后端学习计划表/API、接入服务并在App加入本次授权；未宣称生产可调用');
for(const [folder,label,apiPrefix] of [['flight-principles-mcp','飞行原理计算','flight-principles'],['learning-diagnosis-mcp','学习诊断','learning-diagnosis']]){
  const old=await read(`tools/${folder}/女娲配置.json`);const simple={mcpServers:Object.fromEntries(Object.entries(old.mcpServers).map(([key,value])=>[key,{url:value.url}]))};
  await json(`MCP/${label}.json`,simple);artifacts.push({file:`MCP/${label}.json`,source:`tools/${folder}/女娲配置.json`,status:'保留既有远程MCP地址；协议和工具不变；本轮未实测生产连接'});
  const doc=await read(`tools/${folder}/openapi.json`);doc.servers=[{url:`https://flyaskagent.cn/${apiPrefix}`}];doc.info.description='同一计算核心的HTTP接口，须先按服务端配置开放对应精确路由；现有MCP入口不等于HTTP工具路由已公开。';
  await deliver(`插件/需部署新服务后启用/${label}_HTTP替代_OpenAPI.json`,doc,`tools/${folder}/openapi.json`,'仅作MCP的HTTP替代；现有公网仅开放MCP，部署精确HTTP路由前不要启用；不必与MCP重复挂载');
}
await json('MCP/两个已有MCP合并配置.json',{mcpServers:Object.assign({},...(await Promise.all(['飞行原理计算','学习诊断'].map(async n=>(await readOutput(`MCP/${n}.json`)).mcpServers))))});
async function readOutput(p){return JSON.parse(await fs.readFile(path.join(out,p),'utf8'));}
await json('MCP/需部署新服务后启用/本人学习MCP.json',{mcpServers:{'flyask-personal-learning':{url:'https://flyaskagent.cn/coze-learning/mcp'}}});
artifacts.push({file:'MCP/需部署新服务后启用/本人学习MCP.json',source:'tools/coze-learning-bridge/src/server.js',status:'与04插件为同一真实数据能力，选一种接入，不重复挂载；待部署'});
await fs.cp(path.join(root,'tools/coze-learning-bridge/src'),path.join(out,'服务端源码/coze-learning-bridge/src'),{recursive:true});
await fs.mkdir(path.join(out,'服务端源码/coze-learning-bridge/test'),{recursive:true});
await fs.copyFile(path.join(root,'tools/coze-learning-bridge/test/bridge.test.js'),path.join(out,'服务端源码/coze-learning-bridge/test/bridge.test.js'));
for(const name of ['package.json','README.md']){try{await fs.copyFile(path.join(root,'tools/coze-learning-bridge',name),path.join(out,'服务端源码/coze-learning-bridge',name));}catch(e){if(e.code!=='ENOENT')throw e;}}
const lawRoot=path.join(root,'知识库/知识库法律/民航法规文本版');const documents=[];
async function scan(dir){for(const item of await fs.readdir(dir,{withFileTypes:true})){const p=path.join(dir,item.name);if(item.isDirectory())await scan(p);else if(item.name.endsWith('.md') && item.name!=='README.md'){
  const text=await fs.readFile(p,'utf8'),lines=text.split(/\r?\n/),relative=path.relative(lawRoot,p).replaceAll('\\','/');
  documents.push({id:item.name.replace(/\.md$/,''),file:relative,title:lines.find(v=>v.startsWith('# '))?.slice(2) || item.name,
    document_number:lines.find(v=>/^>.*文号/.test(v))?.replace(/^>\s*/,'' ) || null,source_urls:[...new Set((lines.filter(v=>v.startsWith('>')).join('\n').match(/https?:\/\/[^\s<>）)]+/g) || []))],
    directory:relative.split('/')[0],sha256:createHash('sha256').update(text).digest('hex'),articles:(text.match(/^(?:第[零〇一二三四五六七八九十百千万\d.]+条)/gm)||[]).length,
    authority_status:'来自用户提供的法规文本集合；不能仅凭目录名自动认定效力层级、现行有效性或原文完整性'});
}}}
await scan(lawRoot);documents.sort((a,b)=>a.file.localeCompare(b.file,'zh-CN'));
await json('管理/法规目录索引.json',{source_root:'知识库/知识库法律/民航法规文本版',purpose:'配置与追溯底稿，不混入知识正文，不作为法条或有效性结论',count:documents.length,documents});
await json('管理/交付清单.json',{generated_at:new Date().toISOString(),format:'OpenAPI 3.0.3 JSON；MCP mcpServers JSON',no_credentials_embedded:true,production_deployment_performed:false,platform_import_verified:false,artifacts});
const prompts=await import('../original-practice-plugin/src/semantic.js');
await write('工作流/可信证据转诊断输入.mjs',await fs.readFile(path.join(root,'tools/coze-learning-bridge/src/diagnosis-input.js'),'utf8'));
const lawRules='本项目主要知识库为民航法规。法规规定的运行要求以适用的官方条款为依据，教材只辅助解释。核对文件名称、文号、条款编号、适用对象与条件，以及提供的版本/施行日期。未提供现行性依据时，不宣称已核验现行有效；不得虚构URL、页码或法条。集合中的培训教材、事件样例、技术标准和指导文件须按实际文件性质使用，不一概称为法律。资料冲突、OCR内容不清或条文不完整时说明具体缺口，不强行命题或确定评分。\n\n';
await write('工作流/提示词/出题节点.txt',lawRules+prompts.QUESTION_PROMPT+'\n');
await write('工作流/提示词/独立审题节点.txt',lawRules+prompts.REVIEW_PROMPT+'\n');
await write('工作流/提示词/简答评价节点.txt',lawRules+prompts.GRADE_PROMPT+'\n');
await write('工作流/提示词/总入口.txt',`你是内嵌飞问刷题App的云朵民航学习助手。主要依据民航法规知识库，课程教材辅助解释。专业答疑核对适用条款与真实出处；基础物理概念可用教材补充。不凭聊天user_id读取App记录。需要本人记录、计划或作答时，调用真实个人学习工作流；学习码由App受控授权注入，不向学生索取JWT，不把JWT写进共享插件。不生成或改写真实学习档案，不把无记录记成0分。\n将学生意图分为法规答疑、学习规划、开始练习、提交作答或教学请求，调用对应已发布工作流。没有完整工具结果就不报告已保存、已判分或已掌握。新计划先展示推荐依据与预算，学生明确采纳后保存。不会、给提示、为什么按教学请求处理，保留答案与理由原文。旧多题型插件personal_record_saved=false时如实说明尚未写入个人账号。不要在同一轮先输出标准答案再把学生跟答当成独立掌握。\n`);
console.log(JSON.stringify({output:out,api_documents:artifacts.filter(v=>v.operations).length,mcp_documents:4,law_documents:documents.length}));
