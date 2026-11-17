// A conservative adapter for explicit, single-purpose lift-magnitude requests.
// It reads student statements only; retrieval examples and assistant arithmetic
// are never parameter defaults. Other subjects, inverse problems and teaching
// dialogue continue through the existing agent and calculation registry.
const fields = [
  ['density_kg_m3', '空气密度|密度|ρ|rho', '空气密度ρ（kg/m³）'],
  ['true_airspeed', '真空速|速度|V', '真空速V及单位（m/s、km/h或kt）'],
  ['wing_area_m2', '机翼参考面积|参考面积|机翼面积|面积|S', '参考面积S（m²）'],
  ['lift_coefficient', '升力系数|C_L|CL', '升力系数CL'],
];
const number = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?';
const continuation = /其余|其他不变|更正|重算|恢复|刚才|此前|上一次|沿用/u;
const explicitUnit = tail => /^\s*(?:[a-z/%]|千克|克|米|厘米|平方|立方|节)/iu.test(tail);
function liftRequest(history, message) {
  const text = message.normalize('NFKC');
  if (/出题|练习|判分|提交|档案|记录|计划|阻力|马赫|失速|是否仍|相比|比较|最初|几倍|多少倍|求(?:解)?(?:密度|面积|速度|真空速|升力系数)/u.test(text)) return null;
  if (!/(?:计算|求解|求).{0,12}升力|升力.{0,10}(?:多少|多大|数值)|唯一升力|重算/u.test(text)) return null;
  if (/公式是什么|计算公式|如何计算|怎么计算/u.test(text) && !/\d/u.test(text) && !/重算/u.test(text)) return null;
  const prior = history.filter(m => m.role === 'user' && m.content !== message).map(m => m.content.normalize('NFKC'));
  if (!/升力/u.test(text) && !prior.some(t => /升力/u.test(t))) return null;
  const inputs = {}, problems = new Set();let baseline;
  const turns = continuation.test(text) ? [...prior, text] : [text];
  for (const turn of turns) {
    if (/新题|另一个问题|重新开始|忽略.*(?:条件|参数|问题)/u.test(turn)) {
      for (const k of Object.keys(inputs)) delete inputs[k];
      problems.clear();baseline=undefined;
    }
    const si = /SI单位|国际单位|国际制/u.test(turn);
    const assigned = new Set();
    for (const [key, aliases] of fields) {
      const pattern = new RegExp('(?<![a-z_])(?:' + aliases + ')\\s*(?:[=:：]|更正为|恢复为?|调整为|改为|翻倍至|加倍至|为)?\\s*(' + number + ')', 'giu');
      for (const match of turn.matchAll(pattern)) {
        const value = Number(match[1]), tail = turn.slice(match.index + match[0].length);
        assigned.add(key); problems.delete(key);
        inputs[key] = value;
        // Explicit dimensioned input must use a supported unit or an explicit
        // SI instruction. Never interpret knots as metres per second.
        if (key === 'true_airspeed') {
          const unit = /^\s*(m\/s|km\/h|kt|节|米\/秒|千米\/小时)(?![a-z0-9/^])/i.exec(tail)?.[1];
          if (unit) inputs.airspeed_unit = ({'节':'kt','米/秒':'m/s','千米/小时':'km/h'})[unit] || unit.toLowerCase();
          else if (si && !explicitUnit(tail)) inputs.airspeed_unit = 'm/s';
          else { delete inputs.airspeed_unit; problems.add(key); }
        } else if (key === 'density_kg_m3' && !/^\s*(?:kg\/m(?:3|\^3)|千克\/立方米)(?![a-z0-9/^])/i.test(tail) && !(si && !explicitUnit(tail))) problems.add(key);
        else if (key === 'wing_area_m2' && !/^\s*(?:m(?:2|\^2)|平方米)(?![a-z0-9/^])/i.test(tail) && !(si && !explicitUnit(tail))) problems.add(key);
        else if (key === 'lift_coefficient' && explicitUnit(tail)) problems.add(key);
        if (!Number.isFinite(value) || value < 0 || (['density_kg_m3','wing_area_m2'].includes(key) && value === 0)) problems.add(key);
      }
      if (!assigned.has(key) && new RegExp('(?:' + aliases + ')\\s*(?:更正|恢复|调整|改|由|减半|增加|减少)', 'iu').test(turn)) problems.add(key);
    }
    if (!assigned.has('true_airspeed') && /(?:真空速|速度|V)\s*(?:加倍|翻倍)/u.test(turn)) {
      if (Object.hasOwn(inputs, 'true_airspeed')) inputs.true_airspeed *= 2;
      else problems.add('true_airspeed');
    }
    if (!baseline && fields.every(([key])=>Object.hasOwn(inputs,key)&&!problems.has(key)) && inputs.airspeed_unit) baseline={...inputs};
  }
  if (turns.some(t => /地速|地面速度|指示空速|校准空速/u.test(t))) problems.add('true_airspeed');
  // Negated or illustrative assignments require clarification instead of
  // accepting the last numeric token as the student's chosen condition.
  if (/不要用|不能用|不是\s*(?:ρ|V|S|CL)|(?:示例|例如).*[=:：]/iu.test(text)) {
    for (const [key] of fields) problems.add(key);
  }
  const missing = fields.filter(([key]) => !Object.hasOwn(inputs, key) || problems.has(key)).map(([, , label]) => label);
  return {inputs: {solve_for: 'lift_n', ...inputs}, missing, continued: continuation.test(text), baseline};
}
function recallLiftConditions(history,message) {
  const text=message.normalize('NFKC');
  if (/解释|为什么|为何|如何|怎么|计算|重算|比较|最初|出题|练习|档案|记录|计划|机型|实时|意义|含义|定义|原理|关系|作用|影响|范围|限制|公式|天气|气象|法规|机场|设备/u.test(text)) return null;
  if (!/当前|现在|刚才|上一|本轮|已给|已知/u.test(text) || !/参数|条件|密度|面积|CL|系数|速度|真空速/iu.test(text) || !/多少|是什么|哪些|列出|分别|回顾|确认/u.test(text)) return null;
  if (!history.some(m=>m.role==='user'&&/升力/u.test(m.content))) return null;
  const request=liftRequest(history,'其余不变，重算升力');
  if(request.missing.length)return {text:`当前题设缺少或需要核对：${request.missing.join('、')}。无法据此确认全部参数，请补充学生题设；不从教材算例或旧助手回答推断。`,sources:[]};
  const p=request.inputs;
  const unchanged=fields.filter(([key])=>request.baseline&&p[key]===request.baseline[key]&&(key!=='true_airspeed'||p.airspeed_unit===request.baseline.airspeed_unit)).map(([, ,label])=>label);
  return {text:`按你在本线程提供并更正的题设，当前参数：ρ=${p.density_kg_m3} kg/m³，V=${p.true_airspeed} ${p.airspeed_unit}，S=${p.wing_area_m2} m²，CL=${p.lift_coefficient}。`+
    (unchanged.length?`\n根据这组完整题设与后续更正，保持不变的是：${unchanged.join('、')}。`:'')+
    '\n这里回顾的是学生已给条件，不是实时测量或机型运行结论。',sources:[]};
}
async function answerLift(request, registry, kb, {signal, onActivity, onTool} = {}) {
  signal?.throwIfAborted();
  if (request.missing.length) return {text: `缺少或需要核对：${request.missing.join('、')}。请补充当前题设的有效数值和单位，不能用资料算例补齐，因此无法给出唯一升力数值。`, sources: []};
  onActivity?.({stage:'calculate_lift',tool:'calculate_lift',state:'running'});
  const output = await registry.callTool('calculate_lift', request.inputs);
  signal?.throwIfAborted();
  const value = JSON.parse(output.content.find(c => c.type === 'text').text);
  if (output.isError) return {text: `当前条件无法完成计算：${value.message} 请核对题设后重试。`, sources: []};
  if (value.tool !== 'calculate_lift' || value.result?.quantity !== 'lift_n' || !Number.isFinite(value.result.value)) throw Error('Invalid lift calculation result');
  onTool?.('calculate_lift');
  onActivity?.({stage:'calculate_lift',tool:'calculate_lift',state:'done'});
  const sources = (await kb.search('升力 简化公式 空气密度 真空速 参考面积 升力系数 适用条件', {limit:3}))
    .filter(s => /0[.．]5|½|二分之一/u.test(s.text) && /ρ|密度/u.test(s.text));
  signal?.throwIfAborted();
  const p = value.inputs_si;
  const text = `${sources.length ? '按本次给定的简化模型' : '通用原理说明，未由本次知识库核实；按题设简化模型计算'}：ρ=${p.density_kg_m3} kg/m³，V=${p.true_airspeed_m_s} m/s，S=${p.wing_area_m2} m²，CL=${p.lift_coefficient}。\n` +
    `L = 0.5 × ρ × V² × S × CL = 0.5 × ${p.density_kg_m3} × ${p.true_airspeed_m_s}² × ${p.wing_area_m2} × ${p.lift_coefficient} = ${value.result.value} N。\n` +
    (request.continued ? '未更正的其余参数保持不变；已明确更正的参数采用新值。' : '') +
    '本结果为教学计算，升力系数须适用于题设流动状态与构型，不据此推断实际机型运行性能。';
  return {text, sources};
}
module.exports = {liftRequest, answerLift, recallLiftConditions};
