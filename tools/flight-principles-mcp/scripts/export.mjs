import { writeFile } from 'node:fs/promises';
import { openApi } from '../src/http.js';
import { callTool } from '../src/tools.js';
import { readFile } from 'node:fs/promises';
import { calculationRegistry, diagnosisRegistry } from '../src/tools.js';

const root = new URL('../', import.meta.url);
const examples = JSON.parse(await readFile(new URL('examples/calls.json', root), 'utf8'));
const outputs = examples.map(example => ({ name: example.name, input: example.arguments,
  output: JSON.parse(callTool(example.name, example.arguments).content[0].text) }));
await writeFile(new URL('openapi.json', root), JSON.stringify(openApi(calculationRegistry), null, 2) + '\n');
await writeFile(new URL('../../learning-diagnosis-mcp/openapi.json', import.meta.url), JSON.stringify(openApi(diagnosisRegistry), null, 2) + '\n');
await writeFile(new URL('examples/demo-results.json', root), JSON.stringify(outputs, null, 2) + '\n');
console.log('已导出 openapi.json 与 examples/demo-results.json（确定性本地计算结果）。');
