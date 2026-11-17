import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';
import { openApi } from '../src/schema.js';
import { aviationOpenApi } from '../src/aviation-schema.js';
import { QUESTION_PROMPT, REVIEW_PROMPT, GRADE_PROMPT } from '../src/semantic.js';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const save = (path, data) => { const target = resolve(root, path); mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, JSON.stringify(data, null, 2) + '\n'); };
save('tools/original-practice-plugin/openapi.json', openApi());
save('比赛资料/智能体大赛/交付/平台/女娲/插件配置/原创练习与判分_OpenAPI.json', openApi());
save('tools/original-practice-plugin/openapi-aviation.json', aviationOpenApi());
save('比赛资料/智能体大赛/交付/平台/女娲/多题型插件/多题型_OpenAPI.json', aviationOpenApi());
for (const [name, text] of [['出题节点提示词', QUESTION_PROMPT], ['审题节点提示词', REVIEW_PROMPT], ['简答评价节点提示词', GRADE_PROMPT]]) {
  const target = resolve(root, `比赛资料/智能体大赛/交付/平台/女娲/多题型插件/${name}.txt`);
  writeFileSync(target, text + '\n');
}
