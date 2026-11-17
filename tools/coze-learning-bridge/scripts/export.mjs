import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openApi} from '../src/contract.js';
const here=dirname(fileURLToPath(import.meta.url));
const root=resolve(here,'../../..');
const document=JSON.stringify(openApi(),null,2)+'\n';
for(const target of [
  resolve(root,'tools/coze-learning-bridge/openapi-nuwa.json'),
  resolve(root,'比赛资料/智能体大赛/交付/通用/接口/学习闭环_OpenAPI.json'),
]){mkdirSync(dirname(target),{recursive:true});writeFileSync(target,document);}
