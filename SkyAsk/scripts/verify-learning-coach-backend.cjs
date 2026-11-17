// Explicit isolated allowlist. Never start production, import .env or run DB integration suites.
const {spawnSync}=require('node:child_process');const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),output=path.join(root,'output/learning-coach');fs.mkdirSync(output,{recursive:true});
const suites=[
  {name:'backend',cwd:path.join(root,'server'),args:['--test',...['learning-coach','learning-coach-http','learning-coach-repository','coze-learning-workflow','legacy-mcp-identity','security-auth','security-budgets','security-http','self-checks','self-check-storage','learning-records','scoring-types','ai-client','ai-chat-session'].map(s=>`tests/${s}.test.js`)]},
  ...['original-practice-plugin','flight-principles-mcp','learning-records-plugin'].map(name=>({name,cwd:path.resolve(root,'../tools',name),args:['--test']})),
  {name:'chat stream',cwd:root,args:['--test','scripts/chat-stream.test.cjs']},
];
const report={generated_at:new Date().toISOString(),scope:'isolated/offline',production_database:false,paid_model_calls:false,suites:[],excluded:[{file:'server/tests/scoring-authority.test.js',reason:'requires running test backend and isolated MySQL; localhost:3456 refused connection in earlier attempted check'}]};
for(const s of suites){const r=spawnSync(process.execPath,s.args,{cwd:s.cwd,encoding:'utf8',timeout:120000,windowsHide:true});const log=(r.stdout || '')+'\n'+(r.stderr || '');fs.writeFileSync(path.join(output,s.name.replace(/[^a-z0-9-]/gi,'-')+'.log'),log);const item={name:s.name,passed:r.status===0,tests:Number(log.match(/^# tests (\d+)$/m)?.[1] || 0),error:r.error?.message};report.suites.push(item);process.stdout.write(JSON.stringify(item)+'\n');}
report.passed=report.suites.every(s=>s.passed);report.total=report.suites.reduce((n,s)=>n+s.tests,0);fs.writeFileSync(path.join(output,'backend-report.json'),JSON.stringify(report,null,2));if(!report.passed)process.exitCode=1;
