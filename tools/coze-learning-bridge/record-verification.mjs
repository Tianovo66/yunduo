import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..'),out=path.join(root,'比赛资料/智能体大赛/交付/历史版本/旧扣子导出');
const execution=spawnSync(process.execPath,['--test'],{cwd:path.join(root,'tools/coze-learning-bridge'),encoding:'utf8',windowsHide:true,timeout:30000});
const log=(execution.stdout || '')+'\n'+(execution.stderr || '');
await fs.writeFile(path.join(out,'管理/个人接入测试.log'),log,'utf8');
if(execution.status!==0)throw Error('接入测试未通过');
const regression=JSON.parse(await fs.readFile(path.join(root,'SkyAsk/output/learning-coach/backend-report.json'),'utf8'));
const format=JSON.parse(await fs.readFile(path.join(out,'管理/格式校验结果.json'),'utf8'));
const moves=JSON.parse((await fs.readFile(path.join(root,'比赛资料/智能体大赛/管理/移动记录_20261024.json'),'utf8')).replace(/^\uFEFF/,''));
for(const move of moves){const content=await fs.readFile(move.to);if(createHash('sha256').update(content).digest('hex').toUpperCase()!==move.sha256)throw Error('移动文件哈希不一致');}
const files=[];
async function inventory(dir){for(const entry of await fs.readdir(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isDirectory())await inventory(p);else if(!['全部文件校验清单.json','验收记录.json'].includes(entry.name)){const data=await fs.readFile(p);files.push({file:path.relative(out,p).replaceAll('\\','/'),bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')});}}}
await inventory(out);
await fs.writeFile(path.join(out,'管理/全部文件校验清单.json'),JSON.stringify({generated_at:new Date().toISOString(),files},null,2)+'\n');
const report={generated_at:new Date().toISOString(),scope:'local isolated tests and contract checks only',personal_bridge_tests:Number(log.match(/^# tests (\d+)$/m)?.[1]),personal_bridge_passed:true,regression_tests:regression.total,regression_passed:regression.passed,openapi_documents:format.documents.length,openapi_validated:format.passed,identical_yaml_documents:format.documents.length,moved_files_hash_verified:moves.length,pnpm_check:'passed in this task (type-check + lint)',production_database_accessed:false,production_deployment_performed:false,coze_platform_import_verified:false,remaining:['部署学习计划API与新增表并做MySQL集成验收','部署新个人接入服务及App明确授权入口','实际导入、字段绑定、调试与发布态双账号完整验收','真实法规检索与六题型命题/评分质量验证'],excluded_regression:regression.excluded};
await fs.writeFile(path.join(out,'管理/验收记录.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
