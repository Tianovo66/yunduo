import { calculateMach, calculateLift, calculateStallSpeed, InputError } from './calculations.js';
import { diagnoseLearning, diagnosisTool } from './diagnosis.js';

const positive = { type: 'number', exclusiveMinimum: 0 };
const nonnegative = { type: 'number', minimum: 0 };
const speedUnit = { type: 'string', enum: ['m/s', 'km/h', 'kt'] };
const liftQuantities = ['lift_n', 'density_kg_m3', 'true_airspeed', 'wing_area_m2', 'lift_coefficient'];
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
export const tools = [
  diagnosisTool,
  {
    name: 'calculate_mach',
    description: '马赫数教学计算。必须明确提供真空速和同一当地空气状态下的声速及各自单位；缺参先询问，不把地速/指示空速当真空速，不按高度猜声速。返回换算、公式、结果和适用条件。',
    inputSchema: { type: 'object', additionalProperties: false,
      properties: { true_airspeed: nonnegative, airspeed_unit: speedUnit, speed_of_sound: positive, sound_speed_unit: speedUnit },
      required: ['true_airspeed', 'airspeed_unit', 'speed_of_sound', 'sound_speed_unit'] },
    annotations,
  },
  {
    name: 'calculate_lift',
    description: '按 L=0.5ρV²SC_L 求一个未知量。solve_for 指定待求量，该量不要传值，其余四项必填；输入真空速时必须提供单位，求真空速时固定返回m/s。使用非负升力大小；不推断失速、迎角或机型性能。',
    inputSchema: { type: 'object', additionalProperties: false,
      properties: { solve_for: { type: 'string', enum: liftQuantities }, lift_n: nonnegative,
        density_kg_m3: positive, true_airspeed: nonnegative, airspeed_unit: speedUnit,
        wing_area_m2: positive, lift_coefficient: nonnegative },
      required: ['solve_for'],
      oneOf: liftQuantities.map(target => ({ properties: { solve_for: { const: target } },
        required: liftQuantities.filter(q => q !== target).concat(target === 'true_airspeed' ? [] : ['airspeed_unit']),
        not: { required: [target] } })) },
    annotations,
  },
  {
    name: 'calculate_stall_speed_ratio',
    description: '在同重量/构型/密度/C_Lmax条件下，由正载荷因数n计算失速速度相对1g的sqrt(n)倍数。可选给出1g基准失速速度及单位，返回对应速度。缺少机型运行资料时不提供实际安全操作速度。',
    inputSchema: { type: 'object', additionalProperties: false,
      properties: { load_factor: positive, baseline_stall_speed: positive, speed_unit: speedUnit },
      required: ['load_factor'],
      dependentRequired: { baseline_stall_speed: ['speed_unit'], speed_unit: ['baseline_stall_speed'] } },
    annotations,
  },
];
const handlers = { diagnose_learning: diagnoseLearning, calculate_mach: calculateMach, calculate_lift: calculateLift, calculate_stall_speed_ratio: calculateStallSpeed };

// Each service gets an explicit allowlist. Filtering discovery alone is insufficient:
// the dispatcher must also reject calls to tools belonging to the other service.
export function createRegistry(names, info) {
  const selected = tools.filter(tool => names.includes(tool.name));
  if (selected.length !== names.length) throw new Error('Unknown or duplicate registry tool');
  const allowed = new Set(names);
  return { ...info, tools: selected, callTool: (name, args) => allowed.has(name) ? callTool(name, args) : { unknownTool: true } };
}

export const calculationRegistry = createRegistry(['calculate_mach', 'calculate_lift', 'calculate_stall_speed_ratio'], {
  name: 'flyask-flight-calculation', title: '飞问飞行原理计算 MCP', version: '1.0.0',
  instructions: '飞问云朵教学计算。缺少条件先询问，保留单位与适用假设，不用于真实飞行操作决策。',
});
export const diagnosisRegistry = createRegistry(['diagnose_learning'], {
  name: 'flyask-learning-diagnosis', title: '飞问学习诊断 MCP', version: '1.0.0',
  instructions: '飞问云朵学习诊断。只接收不含身份信息的知识点汇总；不查询数据库或保存计划。无可信作答记录先补测。',
});

export const legacyRegistry = { tools, callTool, name: 'yun-duo-flight-principles',
  title: '云朵飞行原理教学计算', version: '1.1.0', instructions: '教学计算与学习诊断。缺少明确条件先询问。' };

export function callTool(name, args) {
  if (!Object.hasOwn(handlers, name)) return { unknownTool: true };
  try {
    const value = handlers[name](args);
    return { content: [{ type: 'text', text: JSON.stringify(value) }], isError: false };
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return { content: [{ type: 'text', text: JSON.stringify({ error: 'invalid_input', message: error.message,
      fields: error.fields, action: '请核对或询问缺少的条件，再调用工具；不要猜测参数。' }) }], isError: true };
  }
}
