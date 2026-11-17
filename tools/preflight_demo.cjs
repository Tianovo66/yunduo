// Read-only local configuration and dependency inventory. Never imports app/DB bootstrap.
const fs=require('node:fs');
const path=require('node:path');
const net=require('node:net');
const crypto=require('node:crypto');
const {createRequire}=require('node:module');
const root=path.resolve(__dirname,'..');
const sr=createRequire(path.join(root,'SkyAsk/server/package.json'));
const envFile=path.join(root,'SkyAsk/server/.env');
const env=fs.existsSync(envFile)?sr('dotenv').parse(fs.readFileSync(envFile)):{};
const present=k=>!!env[k];
const host=env.DB_HOST||'127.0.0.1';
const local=['localhost','127.0.0.1','::1'].includes(host);
const probe=port=>new Promise(resolve=>{const s=net.connect({host:'127.0.0.1',port});let ended=false;function done(open){if(ended)return;ended=true;s.destroy();resolve({port,open});}s.setTimeout(1200,()=>done(false));s.once('connect',()=>done(true));s.once('error',()=>done(false));});
function resolveModule(req,name){try{return {available:true,path:req.resolve(name)};}catch{return {available:false};}}
function countMd(dir){if(!fs.existsSync(dir))return 0;let count=0;for(const e of fs.readdirSync(dir,{withFileTypes:true})){if(e.isSymbolicLink()||e.name.startsWith('.'))continue;const p=path.join(dir,e.name);if(e.isDirectory())count+=countMd(p);else if(e.name.endsWith('.md'))count++;}return count;}
(async()=>{
 const uiRequire=createRequire(path.join(root,'SkyAsk/package.json'));
 const configuredKb=env.FLYASK_KNOWLEDGE_ROOT;
 const defaultKb=path.resolve(root,'SkyAsk/server/services','../../../知识库/上传女娲');
 const kb=configuredKb?path.resolve(root,'SkyAsk/server',configuredKb):defaultKb;
 const report={record_type:'demo_environment_preflight',checked_at:new Date().toISOString(),node:process.version,
  scope:'local_read_only_config_presence_and_loopback_tcp_no_credentials_sent_no_application_bootstrap',
  env_file_present:fs.existsSync(envFile),config:{required_fields_present:Object.fromEntries(['JWT_SECRET','DB_USER','DB_PASSWORD','DB_NAME'].map(k=>[k,present(k)])),
   provider:env.FLYASK_AGENT_PROVIDER==='local'?'local':env.FLYASK_AGENT_PROVIDER?'other':'unset',
   model_name:env.FLYASK_MODEL_NAME||null,model_endpoint_present:present('FLYASK_MODEL_ENDPOINT')||present('NUWA_API_ENDPOINT'),model_key_present:present('FLYASK_MODEL_API_KEY')||present('NUWA_API_KEY'),
   db_host_class:local?'loopback':'remote_not_contacted',db_name_is_test:/test|demo/i.test(env.DB_NAME||''),configured_port:Number(env.PORT||3456),
   knowledge_root_explicit:!!configuredKb,knowledge_root_exists:fs.existsSync(kb),markdown_files_at_resolved_root:countMd(kb),
   workspace_knowledge_markdown_files:countMd(path.join(root,'知识库/上传女娲'))},
  dependencies:{express:resolveModule(sr,'express').available,mysql2:resolveModule(sr,'mysql2/promise').available,langgraph:resolveModule(sr,'@langchain/langgraph').available,vite:resolveModule(uiRequire,'vite').available,playwright_local:resolveModule(uiRequire,'playwright').available,
   playwright_bundled:fs.existsSync(path.join(process.env.USERPROFILE||'','.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright'))},
  frontend_build_present:fs.existsSync(path.join(root,'SkyAsk/dist/index.html')),
  listeners:await Promise.all([...new Set([5173,5178,8080,Number(env.PORT||3456),...(local?[Number(env.DB_PORT||3306)]:[])])].map(probe)),
  bootstrap_calls_database_initialization:true,credentials_or_personal_data_recorded:false,
  production_connections_made:0,model_calls:0,limitations:['File/config presence and TCP are not application, authorization, model or database verification.','Production entry is not started because its bootstrap performs database initialization.','Knowledge content and permission to use it were not inspected or changed.']};
 const target=path.join(root,'比赛资料/传智杯/验收与证据/演示环境预检_20261117.json');
 fs.writeFileSync(target,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));
})().catch(e=>{console.error(JSON.stringify({error_type:e.code||e.name}));process.exitCode=1;});
