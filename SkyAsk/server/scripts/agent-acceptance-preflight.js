// Read-only environment/database preflight. Never print credentials or rows.
const fs=require('node:fs');
const path=require('node:path');
const mysql=require('mysql2/promise');
const env=require('dotenv').parse(fs.readFileSync(path.join(__dirname,'../.env')));
async function main() {
  const testDatabase=env.TEST_DB_NAME||'flyask_test';
  const safeTestName=/^[a-z0-9_]*test[a-z0-9_]*$/i.test(testDatabase)&&testDatabase!==env.DB_NAME;
  const result={checked_at:new Date().toISOString(),mode:'read_only_preflight',
    model:{provider:env.FLYASK_AGENT_PROVIDER||'unset',name:env.FLYASK_MODEL_NAME||'qwen/qwen3.6-plus',
      endpoint_present:!!(env.FLYASK_MODEL_ENDPOINT||env.NUWA_API_ENDPOINT),key_present:!!(env.FLYASK_MODEL_API_KEY||env.NUWA_API_KEY)},
    database:{credentials_present:!!(env.DB_USER&&env.DB_PASSWORD),test_database:testDatabase,safe_distinct_test_name:safeTestName},
    tracing_enabled:['LANGSMITH_TRACING','LANGCHAIN_TRACING_V2','LANGCHAIN_TRACING','LANGCHAIN_VERBOSE'].some(k=>!['','false','0'].includes((env[k]||process.env[k]||'').trim().toLowerCase()))};
  let connection;
  try {
    connection=await mysql.createConnection({host:env.DB_HOST||'127.0.0.1',port:Number(env.DB_PORT||3306),user:env.DB_USER,password:env.DB_PASSWORD,connectTimeout:5000});
    const [rows]=await connection.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?',[testDatabase]);
    result.database.reachable=true;result.database.test_database_exists=rows.length===1;
    if(rows.length&&safeTestName){const [tables]=await connection.query('SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA=?',[testDatabase]);result.database.tables=tables.map(r=>r.TABLE_NAME).sort();}
  } catch(error){result.database.reachable=false;result.database.error_code=error.code||'CONNECTION_FAILED';}
  finally {await connection?.end();}
  console.log(JSON.stringify(result,null,2));
}
main().catch(()=>{console.error('preflight could not complete');process.exitCode=1;});
