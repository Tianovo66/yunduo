// Isolated UI/API exercise: synthetic users, memory repository, no DB or model calls.
const {chromium}=require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright');
const express=require('../server/node_modules/express');
const {fixture}=require('../server/tests/helpers/learning-coach-fixture');
// Cache invalidation is tested separately; never import runtime env/config here.
const cacheId=require.resolve('../server/config/cache');require.cache[cacheId]={id:cacheId,filename:cacheId,loaded:true,exports:{invalidate(){}}};
const {createRouter}=require('../server/routes/learningCoach');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const output=path.resolve(__dirname,'../output/learning-coach');fs.mkdirSync(output,{recursive:true});
const report={scope:'isolated synthetic UI and real application routes',database_used:false,model_calls:false,passed:false,checks:[]};
let preview,backend,browser,page;
(async()=>{
  const f=fixture(),app=express();app.use(express.json());app.use((req,_res,next)=>{req.user={id:1};next();});app.use('/api/v1/learning',createRouter(f.service));
  app.use((e,_req,res,_next)=>res.status(e.statusCode || e.status || 500).json({code:e.statusCode || 500,message:e.message}));
  backend=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});const base=`http://127.0.0.1:${backend.address().port}`;
  const net=require('node:net');await new Promise((resolve,reject)=>{const probe=net.createServer();probe.once('error',reject);probe.listen(5179,'127.0.0.1',()=>probe.close(resolve));});
  preview=spawn(process.execPath,[path.resolve(__dirname,'../node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5179','--strictPort'],{cwd:path.resolve(__dirname,'..'),stdio:'ignore',windowsHide:true});
  for(let i=0;i<60;i++){try{if((await fetch('http://127.0.0.1:5179')).ok)break;}catch{}if(i===59)throw Error('owned preview failed');await new Promise(r=>setTimeout(r,200));}
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  const context=await browser.newContext();await context.addInitScript(()=>localStorage.setItem('auth_user',JSON.stringify({id:1,username:'isolated-ui-test'})));
  let failPreview=true,failAnswer=true;const previewKeys=[];
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.hostname!=='127.0.0.1')return route.fulfill({status:204,body:''});
    if(!url.pathname.startsWith('/api/'))return route.continue();
    if(url.pathname.endsWith('/auth/refresh'))return route.fulfill({json:{code:0,data:{token:'isolated-token'}}});
    if(/\/learning\/(coach|evidence|plans|exercises)(\/|$)/.test(url.pathname)){
      if(url.pathname.endsWith('/preview')){previewKeys.push(req.postDataJSON().request_key);if(failPreview){failPreview=false;return route.fulfill({status:503,json:{code:503,message:'隔离测试：暂时无法预览，请重试'}});}}
      const response=await route.fetch({url:base+url.pathname+url.search});
      if(!response.ok())process.stdout.write(`isolated API error ${url.pathname}: ${await response.text()}\n`);
      if(url.pathname.endsWith('/respond') && req.postDataJSON().action==='answer' && failAnswer){failAnswer=false;return route.fulfill({status:503,json:{code:503,message:'隔离测试：结果响应丢失，请原文重试'}});}
      return route.fulfill({response});
    }
    if(url.pathname.endsWith('/learning/overview'))return route.fulfill({json:{code:0,data:{profile:{growth:{}},daily:{total:3,answered:0},progress:{overall:0}}}});
    return route.fulfill({json:{code:0,data:{list:[],total:0}}});
  });
  page=await context.newPage();page.setDefaultTimeout(12000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewportSize({width:344,height:740});
  await page.goto('http://127.0.0.1:5179/#/quiz');await page.getByRole('button',{name:/根据我的记录安排学习/}).click();
  await page.getByLabel('学习目标',{exact:true}).fill('隔离验证：按真实记录规划');
  await page.getByLabel('计划天数',{exact:true}).fill('2');await page.getByLabel('每天可用分钟',{exact:true}).fill('10');
  for(const name of ['多选','判断','填空','简答'])await page.getByLabel(name,{exact:true}).uncheck();
  await page.getByRole('button',{name:'预览我的学习计划',exact:true}).click();await page.getByRole('alert').filter({hasText:'暂时无法预览'}).waitFor();
  await page.getByRole('button',{name:'预览我的学习计划',exact:true}).click();await page.getByRole('heading',{name:'计划预览'}).waitFor();assert.equal(previewKeys[0],previewKeys[1]);
  const panel=page.getByRole('region',{name:'我的学习计划'});
  for(const [name,width,height] of [['phone',344,740],['desktop',1280,900]]){
    await page.setViewportSize({width,height});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await panel.screenshot({path:path.join(output,`plan-${name}.png`)});
  }
  await page.getByRole('button',{name:'采纳并保存计划'}).click();await page.getByRole('heading',{name:'我的学习任务'}).waitFor();
  await page.getByRole('button',{name:'开始一道练习'}).first().click();await page.getByRole('heading',{name:'单选练习'}).waitFor();
  assert.equal(await page.getByText('参考答案与说明',{exact:true}).count(),0);
  await page.getByRole('button',{name:'给我提示',exact:true}).click();await page.getByRole('status').filter({hasText:'提示：'}).waitFor();
  await page.getByLabel('你的作答',{exact:true}).fill(' A ');await page.getByLabel('判断依据（可选）',{exact:true}).fill('保留学生的原文依据');
  await page.getByRole('button',{name:'提交并保存作答',exact:true}).click();await page.getByRole('alert').filter({hasText:'原文重试'}).waitFor();
  assert.equal(await page.getByLabel('你的作答',{exact:true}).inputValue(),' A ');
  await page.getByRole('button',{name:'提交并保存作答',exact:true}).click();await page.getByRole('status').filter({hasText:'本次作答正确'}).waitFor();assert.equal(f.writes(),1);
  for(const [name,width,height] of [['phone',344,740],['desktop',1280,900]]){await page.setViewportSize({width,height});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await panel.screenshot({path:path.join(output,`feedback-${name}.png`)});}
  await page.reload();await page.getByRole('button',{name:/根据我的记录安排学习/}).click();await page.getByLabel('读取已有计划',{exact:true}).selectOption([...f.plans.keys()][0]);
  await page.getByRole('button',{name:'继续或查看作答'}).first().click();await page.getByRole('status').filter({hasText:'本次作答正确'}).waitFor();
  assert.deepEqual(errors,[]);report.checks=['mobile and desktop no horizontal overflow','preview retry reuses request key','no answer before submission','hint retained','lost response retry writes once','refresh restores owned plan and feedback','no browser runtime errors'];report.passed=true;
})().catch(async e=>{report.error=e.stack;if(page){report.visible_text=await page.locator('body').innerText();await page.screenshot({path:path.join(output,'failure.png'),fullPage:true});}process.exitCode=1;}).finally(async()=>{
  if(browser)await browser.close();if(preview && preview.exitCode===null)preview.kill('SIGTERM');
  if(backend){backend.closeAllConnections();await new Promise(r=>backend.close(r));}
  fs.writeFileSync(path.join(output,'ui-report.json'),JSON.stringify(report,null,2));process.stdout.write(JSON.stringify(report)+'\n');
});
