import { randomInt, randomUUID, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';

export class PracticeError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export const topics = [
  { id: 'mach', name: '马赫数与真空速', levels: ['basic', 'transfer'] },
  { id: 'lift', name: '升力关系与条件控制', levels: ['basic', 'transfer'] },
  { id: 'stall', name: '正载荷因数与失速速度', levels: ['basic', 'transfer'] },
];
const sources = {
  mach: 'https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/role-of-the-mach-number/',
  lift: 'https://www1.grc.nasa.gov/beginners-guide-to-aeronautics/lift-equation-2/',
  stall: 'https://www.faa.gov/sites/faa.gov/files/regulations_policies/handbooks_manuals/aviation/phak/07_phak_ch5.pdf',
};
export function exactObject(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !keys.includes(k))) {
    throw new PracticeError('只接受接口声明的参数，不能传userId、题目答案或任意题干。');
  }
}
// Independently authored templates and generated numbers. No textbook/question-bank input.
export function buildQuestion(topic, difficulty, seed) {
  const pick = (values, shift = 0) => values[Math.floor(seed / (10 ** shift)) % values.length];
  let stem, answer, unit, tolerance, steps, hypotheses, assumptions, hint;
  if (topic === 'mach') {
    const a = pick([280, 300, 320, 340]), m = pick([0.45, 0.6, 0.75, 0.9], 1);
    const v = a * m;
    unit = difficulty === 'basic' ? '1' : 'km/h';
    answer = difficulty === 'basic' ? m : v * 3.6;
    stem = difficulty === 'basic'
      ? `教学模型中，飞机真空速为${+(v * 3.6).toFixed(2)} km/h，当地声速为${a} m/s。求马赫数，保留两位小数。`
      : `教学模型中，当地声速为${a} m/s，目标马赫数为${m}。求对应真空速，单位km/h，保留一位小数。`;
    tolerance = difficulty === 'basic' ? 0.005 : 0.05;
    hint = '先确认真空速与当地声速，再统一速度单位；马赫数没有单位。';
    assumptions = ['使用相对空气的真空速；不把地速或指示空速代入。', '声速由题目给定，不按高度推测。'];
    steps = [`统一单位：V=${+v.toFixed(4)} m/s，a=${a} m/s。`, `M=V/a=${m}。`, `真空速换算：${+v.toFixed(4)}×3.6=${+(v * 3.6).toFixed(4)} km/h。`];
    hypotheses = difficulty === 'basic' ? [[m * 3.6, '可能遗漏了km/h到m/s的换算。'], [1 / m, '可能把真空速和声速的比值写反。']]
      : [[v, '可能给出了m/s数值，尚未换算成题目要求的km/h。'], [a / m * 3.6, '可能把M=V/a移项为V=a/M。']];
  } else if (topic === 'lift') {
    const rho = pick([1, 1.2]), velocity = pick([20, 30, 40, 50], 1), area = pick([10, 15, 20], 2), cl = pick([0.4, 0.6, 0.8], 3);
    const lift = 0.5 * rho * velocity ** 2 * area * cl;
    if (difficulty === 'basic') {
      stem = `教学模型给定空气密度${rho} kg/m³、真空速${velocity} m/s、参考机翼面积${area} m²、升力系数${cl}。求升力，单位N，保留一位小数。`;
      answer = lift; unit = 'N'; tolerance = 0.05;
      steps = ['L=0.5×ρ×V²×S×CL。', `代入：0.5×${rho}×${velocity}²×${area}×${cl}=${+lift.toFixed(4)} N。`];
      hypotheses = [[lift / velocity, '可能将速度的一次方代替了平方。'], [lift * 2, '可能遗漏了公式中的0.5。']];
    } else {
      const factor = pick([1.2, 1.5, 2], 4);
      stem = `教学模型中初始升力为${+lift.toFixed(2)} N，真空速由${velocity} m/s增至${+(velocity * factor).toFixed(2)} m/s。空气密度、参考面积与升力系数均保持不变。求新的升力，单位N，保留一位小数。`;
      answer = lift * factor ** 2; unit = 'N'; tolerance = 0.05;
      steps = ['其他条件不变时，L₂/L₁=(V₂/V₁)²。', `L₂=${lift}×${factor}²=${+answer.toFixed(4)} N。`];
      hypotheses = [[lift * factor, '可能按速度一次方缩放了升力。'], [lift, '可能没有应用速度变化。']];
    }
    hint = '先列出保持不变的条件，再检查速度在升力关系中的幂次。';
    assumptions = ['题目指定升力系数不变；不推导真实飞机随迎角和速度变化的升力系数。', '这是给定条件的教学模型，不是机型性能计算。'];
  } else if (topic === 'stall') {
    const baseline = pick([20, 25, 30, 35]), ratio = pick([1.2, 1.5, 2], 1), n = +(ratio ** 2).toFixed(4);
    if (difficulty === 'basic') {
      stem = `正载荷教学模型中，1g失速速度为${baseline} m/s，载荷因数为${n}。重量、构型、空气密度及最大升力系数均不变。求此时失速速度，单位m/s，保留一位小数。`;
      answer = baseline * ratio; unit = 'm/s'; tolerance = 0.05;
      steps = ['Vs(n)=Vs(1)×√n。', `${baseline}×√${n}=${+answer.toFixed(4)} m/s。`];
      hypotheses = [[baseline * n, '可能把√n写成了n。'], [baseline / ratio, '可能误把载荷增加理解为失速速度下降。']];
    } else {
      stem = `正载荷教学模型中，失速速度从${baseline} m/s变为${+(baseline * ratio).toFixed(2)} m/s。前者对应1g，重量、构型、空气密度及最大升力系数均不变。求后者对应的载荷因数，保留两位小数。`;
      answer = n; unit = '1'; tolerance = 0.005;
      steps = ['n=(Vs(n)/Vs(1))²。', `(${+(baseline * ratio).toFixed(4)}/${baseline})²=${n}。`];
      hypotheses = [[ratio, '可能只求了速度比，尚未平方。'], [1 / n, '可能把两种失速速度的比值写反。']];
    }
    hint = '使用正载荷模型；先区分求速度还是求载荷因数。';
    assumptions = ['仅适用于正载荷、相同重量、构型、空气密度和最大升力系数的比较。', '不提供转弯操纵建议或真实机型的安全速度。'];
  } else { throw new PracticeError('不支持的知识点。'); }
  return { stem, answer, unit, tolerance, steps, hypotheses, assumptions, hint };
}

export function createPractice({ key, now = Date.now } = {}) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('A private 32-byte practice key is required');
  const encode = payload => {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, iv);
    const content = Buffer.concat([cipher.update(JSON.stringify(payload), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), content]).toString('base64url');
  };
  const decode = token => {
    if (typeof token !== 'string' || token.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(token)) throw new PracticeError('无效的题目标识。');
    let payload;
    try {
      const raw = Buffer.from(token, 'base64url');
      if (raw.length < 29 || raw.toString('base64url') !== token) throw new Error();
      const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
      decipher.setAuthTag(raw.subarray(12, 28));
      payload = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
      if (payload.v !== 1 || !topics.some(t => t.id === payload.topic) || !['basic', 'transfer'].includes(payload.difficulty)
        || !Number.isInteger(payload.seed) || payload.seed < 0 || payload.seed >= 1000000 || typeof payload.id !== 'string'
        || !Number.isSafeInteger(payload.expires) || !Number.isSafeInteger(payload.issued) || payload.expires - payload.issued !== 1800000) throw new Error();
    } catch { throw new PracticeError('题目标识已损坏或不属于此服务。'); }
    if (now() >= payload.expires) throw new PracticeError('题目已过期，请重新获取一道练习。', 410);
    return payload;
  };
  return {
    question(input) {
      exactObject(input, ['topic', 'difficulty']);
      const { topic, difficulty = 'basic' } = input;
      if (!topics.some(t => t.id === topic) || !['basic', 'transfer'].includes(difficulty)) throw new PracticeError('topic需为mach/lift/stall；difficulty需为basic/transfer。');
      const issued = now(), payload = { v: 1, id: randomUUID(), topic, difficulty, seed: randomInt(1000000), issued, expires: issued + 1800000 };
      const q = buildQuestion(topic, difficulty, payload.seed);
      return { question_id: payload.id, question_token: encode(payload), topic, difficulty, stem: q.stem,
        answer_unit: q.unit, absolute_tolerance: q.tolerance, hint: q.hint, assumptions: q.assumptions,
        expires_at: new Date(payload.expires).toISOString(), content_origin: 'flyask_original_parameterized_v1',
        record_saved: false, instruction: '向学生展示题干，保留题目标识；只有收到学生答案后才提交判分。练习结果不写入个人档案。' };
    },
    grade(input) {
      exactObject(input, ['question_token', 'answer']);
      if (typeof input.answer !== 'number' || !Number.isFinite(input.answer) || input.answer < 0 || input.answer > 1e9) throw new PracticeError('answer必须是0至1e9的有限数字，单位按题目要求。');
      const p = decode(input.question_token), q = buildQuestion(p.topic, p.difficulty, p.seed);
      const correct = Math.abs(input.answer - q.answer) <= q.tolerance + Number.EPSILON * Math.max(1, q.answer) * 8;
      const hypothesis = correct ? null : q.hypotheses.find(([value]) => Math.abs(input.answer - value) <= q.tolerance)?.[1] || '本次数字与标准结果不一致；需要学生展示列式与单位换算，才能进一步判断原因。';
      return { question_id: p.id, topic: p.topic, difficulty: p.difficulty, submitted_answer: input.answer,
        correct, score: correct ? 1 : 0, max_score: 1, expected_answer: +q.answer.toFixed(6), answer_unit: q.unit,
        absolute_tolerance: q.tolerance, explanation_steps: q.steps, error_hypothesis: hypothesis,
        next_step: correct ? '可尝试同知识点迁移题；单题正确不能证明已经掌握。' : '先请学生检查列式及单位，再做同知识点的新题验证。',
        assumptions: q.assumptions, references: [{ title: '公式核对来源，题干与解析为独立编写', url: sources[p.topic] }],
        record_saved: false, counting_basis: 'stateless_self_practice',
        limitations: ['允许同题重复自测，不用于考试、积分或首次作答统计。', '错因只是待验证的假设；结果不写入飞问账号、错题本或复习状态。'] };
    },
  };
}
