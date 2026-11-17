// MySQL temporary tables shadow only this transaction's two budget tables.
// No production counters, accounts or leases are changed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const db=require('../db/pool');
const {createSecurityBudgets}=require('../db/securityBudgets');
(async()=>{
 const report={started_at:new Date().toISOString(),data_statements:0,transactions:0};
 try{await db.tx(async()=>{
  await db.run('CREATE TEMPORARY TABLE security_daily_usage (bucket VARCHAR(100) COLLATE utf8mb4_bin NOT NULL,usage_day DATE NOT NULL,used INT UNSIGNED NOT NULL DEFAULT 0,PRIMARY KEY(bucket,usage_day))');
  await db.run('CREATE TEMPORARY TABLE security_ai_leases (user_id INT PRIMARY KEY,request_id CHAR(36) NOT NULL,expires_at DATETIME NOT NULL)');
  try{
   const measured={tx:async fn=>{report.transactions++;return db.tx(fn);},...Object.fromEntries(['one','q','run'].map(name=>[name,async(...args)=>{report.data_statements++;return db[name](...args);}]))};
   const config={aiDailyMax:2000,aiIpDailyMax:4000,aiGlobalDailyMax:8000,aiMaxConcurrent:2,jwtSecret:'isolated-temporary-budget-check'};
   const budgets=createSecurityBudgets(measured,config),at=performance.now();
   const lease=await budgets.reserve(987654,'127.0.0.1',1500);await lease.settle(true,500);const usage=await budgets.usage(987654);
   report.reserve_settle_and_usage_ms=Math.round(performance.now()-at);report.first_cycle_data_statements=report.data_statements;report.first_cycle_transaction_boundaries=4;report.usage=usage.used;assert.equal(usage.used,500);assert.equal(report.data_statements,10);
   await lease.settle(true,100);assert.equal((await budgets.usage(987654)).used,500);
   const failed=await budgets.reserve(987654,'127.0.0.1',1000);await failed.settle(false);assert.equal((await budgets.usage(987654)).used,500);
   const rows=await db.q('SELECT bucket,used FROM security_daily_usage ORDER BY bucket');report.checks={idempotent:true,failure_refund:true,scopes:rows.map(r=>({scope:r.bucket.startsWith('ai:user:')?'user':r.bucket.startsWith('ai:ip:')?'ip':'global',used:r.used}))};
   assert.equal(rows.filter(r=>r.bucket==='ai:global')[0].used,1500);report.ok=true;
  }finally{await db.run('DROP TEMPORARY TABLE IF EXISTS security_ai_leases');await db.run('DROP TEMPORARY TABLE IF EXISTS security_daily_usage');}
 });}catch(e){report.ok=false;report.error=e.message;process.exitCode=1;}
 finally{await db.close();fs.writeFileSync(path.resolve(__dirname,'../../output/live-native-audit/budget-sql-optimized.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));}
})();
