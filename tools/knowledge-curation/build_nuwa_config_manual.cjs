// Generate field tables from the actual contract, not hand-maintained guesses.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const delivery = path.join(root, '比赛资料/智能体大赛/交付/女娲多题型插件');
const manual = path.join(root, '比赛资料/智能体大赛/女娲开发/女娲平台补齐配置手册.md');
const api = JSON.parse(fs.readFileSync(path.join(delivery, '多题型_OpenAPI.json'), 'utf8'));
const names = ['民航练习能力', '创建民航练习', '提交作答与学习请求', '提交简答评价', '读取本次练习'];
const lines = ['## 附录A：插件字段完整表', '', '所有字段均开启。POST入参方式选Body；GET无入参。JSON字符串字段类型仍为String。标为可null的结果不是零分或判错；界面不支持nullable时，保留完整Object，不能用0/false填空。', ''];
const escape = value => String(value ?? '').replace(/\|/g, '／').replace(/\n/g, ' ');
function type(s) {
  const basic = { string: 'String', number: 'Number', integer: 'Integer', boolean: 'Boolean', object: 'Object' };
  return (s.type === 'array' ? `Array<${type(s.items)}>` : basic[s.type] || s.type) + (s.nullable ? '（可null）' : '');
}
function rows(schema, prefix = '', input = false) {
  const result = [];
  for (const [key, value] of Object.entries(schema.properties || {})) {
    const field = prefix + key;
    const note = [value.description, value.enum ? '可选：' + value.enum.join('/') : '', value.maxLength ? '最长' + value.maxLength + '字符' : ''].filter(Boolean).join('；');
    result.push(`| ${field} | ${type(value)} | ${schema.required?.includes(key) ? '是' : '否'} | ${input && value.default !== undefined ? escape(JSON.stringify(value.default)) : '—'} | ${escape(note)} |`);
    if (value.type === 'object') result.push(...rows(value, field + '.', input));
    if (value.type === 'array' && value.items.type === 'object') result.push(...rows(value.items, field + '[].', input));
  }
  return result;
}
let index = 0, taskOutput;
for (const [url, operations] of Object.entries(api.paths)) {
  const [method, operation] = Object.entries(operations)[0];
  lines.push(`### A${index + 1}. ${names[index]}`, '', operation.summary, '', `请求：${method.toUpperCase()} https://flyaskagent.cn${url}；超时10秒。`, '');
  const input = operation.requestBody?.content['application/json'].schema;
  if (!input) lines.push('入参：无。', '');
  else lines.push('| 入参名称 | 类型 | 接口必填 | 默认值 | 描述 |', '| --- | --- | --- | --- | --- |', ...rows(input, '', true), '');
  if (index === 1) lines.push('注意：知识库命题流程中，subject/topic/question_type/difficulty/sources_json/question_json/review_json七项全部绑定；接口仅topic标为必填，不表示知识库流程可省略依据。', '');
  const output = operation.responses['200'].content['application/json'].schema;
  if (index === 0 || index === 1) {
    lines.push('| 出参名称（含嵌套） | 类型 | 契约要求存在 | 默认值 | 描述 |', '| --- | --- | --- | --- | --- |', ...rows(output), '');
    if (index === 1) taskOutput = output;
  } else {
    if (JSON.stringify(output) !== JSON.stringify(taskOutput)) throw new Error('Shared output schema changed: ' + url);
    lines.push('出参：与A2“创建民航练习”的完整出参结构相同，全部逐项声明，包含嵌套options、sources、rubric_feedback。不要漏掉assessment_context，它只供工作流内部的简答评价节点使用。', '');
  }
  index++;
}
lines.push('## 附录B：三个模型节点系统提示词', '');
for (const [label, file] of [['出题', '出题节点提示词.txt'], ['独立审题', '审题节点提示词.txt'], ['简答评价', '简答评价节点提示词.txt']]) {
  lines.push('### ' + label, '', '```text', fs.readFileSync(path.join(delivery, file), 'utf8').trim(), '```', '');
}
lines.push('## 附录C：出题JSON字段与类型核对', '',
  '| 字段 | 要求 |', '| --- | --- |',
  '| type | 与开始.question_type相同 |',
  '| stem | 8—1500字符，条件完整 |',
  '| options | 选择题2—8项，label按A/B/C顺序；非选择题为空数组 |',
  '| answer | 单选/多选为字母数组；判断为Boolean；数值为有限Number；简答为null |',
  '| reference_answer | 非空参考解释，最长3000字符，首次出题不展示 |',
  '| explanation | 解析字符串，最长3000字符，首次出题不展示 |',
  '| hints | 恰好3条字符串，每条不超过300字符，首次出题不展示 |',
  '| citations | 1—5项，含source_id与至少8字符的quote，必须来自本次真实命中原文 |',
  '| unit、tolerance | 数值题必需；unit非空，误差非负且符合接口校验，题干写清单位精度 |',
  '| accepted_answers | 短语单空题必需，非空字符串数组；不支持任意模糊语义填空 |',
  '| rubric | 简答2—8项，id依次r1/r2，含criterion、points（1—10整数）、source_id，来源需出现在citations中 |', '',
  '不要手填生产题目的sources/citations。样例与本地测试可以使用隔离测试数据，但不能把它们当教材原文、学生记录或平台验收结果。', '');
const current = fs.readFileSync(manual, 'utf8');
const marker = '<!-- GENERATED_APPENDICES -->';
const base = current.includes(marker) ? current.split(marker)[0] + marker + '\n\n' : current.split('## 附录A：')[0];
fs.writeFileSync(manual, base + lines.join('\n'), 'utf8');
console.log('Generated manual with ' + index + ' plugin schemas.');
