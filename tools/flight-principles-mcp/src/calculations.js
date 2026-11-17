export class InputError extends Error {
  constructor(message, fields = []) {
    super(message);
    this.fields = fields;
  }
}

const speedFactors = { 'm/s': 1, 'km/h': 1 / 3.6, kt: 1852 / 3600 };
const purpose = '教学计算，不提供机型运行性能或真实飞行操作决策。';
const references = {
  calculate_mach: [{ title: 'NASA Role of the Mach Number', url: 'https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/role-of-the-mach-number/' }],
  calculate_lift: [{ title: 'NASA Lift Equation', url: 'https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/lift-equation-2/' }],
  calculate_stall_speed_ratio: [{ title: 'FAA Pilot’s Handbook of Aeronautical Knowledge Chapter 5', url: 'https://www.faa.gov/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/phak/07_phak_ch5.pdf' }],
};

function number(input, key, { zero = false } = {}) {
  const value = input[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || (zero ? value < 0 : value <= 0)) {
    throw new InputError(`${key} 必须为${zero ? '非负' : '大于零的'}有限数字，不能使用字符串或缺省值。`, [key]);
  }
  return value;
}

function checkKeys(input, allowed) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new InputError('输入必须是参数对象。');
  }
  const unknown = Object.keys(input).filter(key => !allowed.includes(key));
  if (unknown.length) throw new InputError(`不支持参数：${unknown.join(', ')}。请补齐明确条件，不传入估算高度或其他速度类型。`, unknown);
}

function speed(input, valueKey, unitKey, options) {
  const value = number(input, valueKey, options);
  const unit = input[unitKey];
  if (!Object.hasOwn(speedFactors, unit)) {
    throw new InputError(`${unitKey} 必须明确选择 m/s、km/h 或 kt。`, [unitKey]);
  }
  const converted = value * speedFactors[unit];
  if (!Number.isFinite(converted) || (value > 0 && converted === 0)) throw new InputError('速度换算超出可靠的数值范围。', [valueKey]);
  return converted;
}

function result(tool, quantity, value, unit, formula, inputsSI, assumptions, explanation, extras = {}) {
  if (!Number.isFinite(value) || value < 0 || Object.values(inputsSI).some(v => typeof v === 'number' && !Number.isFinite(v))) {
    throw new InputError('参数超出可可靠计算的数值范围，请使用合理的教学参数。');
  }
  return { tool, result: { quantity, value, unit }, formula, inputs_si: inputsSI,
    assumptions, explanation, purpose, references: references[tool], ...extras };
}

export function calculateMach(input) {
  checkKeys(input, ['true_airspeed', 'airspeed_unit', 'speed_of_sound', 'sound_speed_unit']);
  const velocity = speed(input, 'true_airspeed', 'airspeed_unit', { zero: true });
  const sound = speed(input, 'speed_of_sound', 'sound_speed_unit');
  const mach = velocity / sound;
  if (velocity > 0 && mach === 0) throw new InputError('马赫数计算出现数值下溢，请使用合理的教学参数。');
  const relation = mach < 1 ? '低于当地声速' : mach === 1 ? '等于当地声速' : '高于当地声速';
  return result('calculate_mach', 'mach', mach, '1', 'M = V_TAS / a',
    { true_airspeed_m_s: velocity, speed_of_sound_m_s: sound },
    ['速度为相对空气的真空速，不是地速、指示空速或校准空速。',
      '声速由用户提供，已对应同一当地空气状态；本工具不根据高度猜测声速。'],
    `${velocity} m/s ÷ ${sound} m/s = ${mach}，${relation}。`,
    { sonic_relation: relation });
}

export function calculateLift(input) {
  const quantities = ['lift_n', 'density_kg_m3', 'true_airspeed', 'wing_area_m2', 'lift_coefficient'];
  checkKeys(input, ['solve_for', ...quantities, 'airspeed_unit']);
  const target = input.solve_for;
  if (!quantities.includes(target)) throw new InputError(`solve_for 必须为 ${quantities.join('、')} 之一。`, ['solve_for']);
  if (Object.hasOwn(input, target)) throw new InputError(`待求量 ${target} 不应同时传入，以免忽略互相矛盾的条件。`, [target]);
  if (target === 'true_airspeed' && Object.hasOwn(input, 'airspeed_unit')) {
    throw new InputError('求解真空速时结果固定以 m/s 返回，请不要传入 airspeed_unit。', ['airspeed_unit']);
  }
  const rho = target === 'density_kg_m3' ? undefined : number(input, 'density_kg_m3');
  const area = target === 'wing_area_m2' ? undefined : number(input, 'wing_area_m2');
  const velocity = target === 'true_airspeed' ? undefined : speed(input, 'true_airspeed', 'airspeed_unit', { zero: target === 'lift_n' });
  const cl = target === 'lift_coefficient' ? undefined : number(input, 'lift_coefficient', { zero: target === 'lift_n' });
  const lift = target === 'lift_n' ? undefined : number(input, 'lift_n', { zero: ['true_airspeed', 'lift_coefficient'].includes(target) });
  const values = {
    lift_n: () => 0.5 * rho * velocity ** 2 * area * cl,
    density_kg_m3: () => 2 * lift / (velocity ** 2 * area * cl),
    true_airspeed: () => Math.sqrt(2 * lift / (rho * area * cl)),
    wing_area_m2: () => 2 * lift / (rho * velocity ** 2 * cl),
    lift_coefficient: () => 2 * lift / (rho * velocity ** 2 * area),
  };
  const formulas = {
    lift_n: 'L = 0.5 × ρ × V_TAS² × S × C_L',
    density_kg_m3: 'ρ = 2L / (V_TAS² × S × C_L)',
    true_airspeed: 'V_TAS = sqrt(2L / (ρ × S × C_L))',
    wing_area_m2: 'S = 2L / (ρ × V_TAS² × C_L)',
    lift_coefficient: 'C_L = 2L / (ρ × V_TAS² × S)',
  };
  const units = { lift_n: 'N', density_kg_m3: 'kg/m³', true_airspeed: 'm/s', wing_area_m2: 'm²', lift_coefficient: '1' };
  const value = values[target]();
  // Prevent overflow/underflow from silently producing a plausible zero.
  const shouldBePositive = target === 'lift_n' ? velocity > 0 && cl > 0 : lift > 0;
  if (shouldBePositive && value === 0) throw new InputError('计算出现数值溢出或下溢，请使用合理的教学参数。');
  const inputsSI = Object.fromEntries(Object.entries({ lift_n: lift, density_kg_m3: rho,
    true_airspeed_m_s: velocity, wing_area_m2: area, lift_coefficient: cl }).filter(([, v]) => v !== undefined));
  return result('calculate_lift', target, value, units[target], formulas[target], inputsSI,
    ['采用准定常升力关系，输入升力系数应适用于当前流动状态和构型。',
      '本工具计算非负升力大小，面积为机翼参考面积，速度为真空速。',
      '不推断迎角与升力系数关系，不模拟失速后流动，也不默认升力等于重量。'],
    `按给定条件求得 ${target} = ${value} ${units[target]}。`);
}

export function calculateStallSpeed(input) {
  checkKeys(input, ['load_factor', 'baseline_stall_speed', 'speed_unit']);
  const n = number(input, 'load_factor');
  const ratio = Math.sqrt(n);
  const hasBaseline = Object.hasOwn(input, 'baseline_stall_speed');
  if (!hasBaseline && Object.hasOwn(input, 'speed_unit')) throw new InputError('提供 speed_unit 时还需提供 baseline_stall_speed。', ['baseline_stall_speed']);
  const baseline = hasBaseline ? speed(input, 'baseline_stall_speed', 'speed_unit') : undefined;
  const scaled = hasBaseline ? baseline * ratio : undefined;
  const originalUnitValue = hasBaseline ? input.baseline_stall_speed * ratio : undefined;
  if (hasBaseline && (!Number.isFinite(scaled) || scaled === 0 || !Number.isFinite(originalUnitValue) || originalUnitValue === 0)) throw new InputError('计算超出可靠的数值范围。');
  return result('calculate_stall_speed_ratio', 'stall_speed_ratio', ratio, '1', 'V_s,n / V_s,1 = sqrt(n)',
    { load_factor: n, ...(hasBaseline ? { baseline_stall_speed_m_s: baseline } : {}) },
    ['基准速度为1g失速速度；只比较正载荷因数。',
      '重量、构型、空气密度和最大升力系数保持不变，速度口径一致。',
      '这是教学关系，不适用于直接确定实际机型的安全速度或操纵限制。'],
    `在这些假设下，失速速度为1g基准的 ${ratio} 倍。`,
    hasBaseline ? { stall_speed: { value: scaled, unit: 'm/s' },
      stall_speed_in_input_unit: { value: originalUnitValue, unit: input.speed_unit } } : {});
}
