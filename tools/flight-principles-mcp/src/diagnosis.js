import { InputError } from './calculations.js';

const stringField = { type: 'string', minLength: 1, maxLength: 100 };
export const diagnosisTool = {
  name: 'diagnose_learning',
  description: '飞问学习诊断：根据同一学习者、同一统计窗口内按知识点汇总的独立题目首次作答记录，识别待补测和薄弱项，分配后续练习数量。不得虚构记录，不包含姓名、题干或教材原文。不查询数据库，不自动安排日程。',
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  inputSchema: { type: 'object', additionalProperties: false,
    properties: {
      practice_budget: { type: 'integer', minimum: 1, maximum: 50 },
      topics: { type: 'array', minItems: 1, maxItems: 100, items: {
        type: 'object', additionalProperties: false,
        properties: { topic_id: stringField, topic_name: stringField,
          attempted: { type: 'integer', minimum: 0, maximum: 100000 },
          correct: { type: 'integer', minimum: 0, maximum: 100000 } },
        required: ['topic_id', 'topic_name', 'attempted', 'correct'],
      } },
    }, required: ['topics', 'practice_budget'],
  },
};

function object(value, allowed, path) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InputError(`${path} 必须为对象。`, [path]);
  const extra = Object.keys(value).filter(key => !allowed.includes(key));
  if (extra.length) throw new InputError(`${path} 含不支持字段。`, extra.map(key => `${path}.${key}`));
}
function integer(value, min, max, path) {
  if (!Number.isInteger(value) || value < min || value > max) throw new InputError(`${path} 必须是 ${min}—${max} 的整数。`, [path]);
}

export function diagnoseLearning(input) {
  object(input, ['topics', 'practice_budget'], 'input');
  integer(input.practice_budget, 1, 50, 'practice_budget');
  if (!Array.isArray(input.topics) || input.topics.length < 1 || input.topics.length > 100) throw new InputError('topics 必须包含1—100个知识点。', ['topics']);
  const seen = new Set();
  const results = input.topics.map((topic, index) => {
    const path = `topics[${index}]`;
    object(topic, ['topic_id', 'topic_name', 'attempted', 'correct'], path);
    for (const key of ['topic_id', 'topic_name']) {
      if (typeof topic[key] !== 'string' || !topic[key].trim() || topic[key].length > 100) throw new InputError(`${path}.${key} 必须为1—100字的非空文本。`, [`${path}.${key}`]);
    }
    const id = topic.topic_id.trim();
    if (seen.has(id)) throw new InputError('知识点ID重复，请先合并同一窗口的记录。', [`${path}.topic_id`]);
    seen.add(id);
    integer(topic.attempted, 0, 100000, `${path}.attempted`);
    integer(topic.correct, 0, topic.attempted, `${path}.correct`);
    const rate = topic.attempted ? topic.correct / topic.attempted : null;
    const status = topic.attempted < 5 ? 'needs_evidence' : rate < 0.6 ? 'needs_support' : rate < 0.8 ? 'needs_consolidation' : 'review_candidate';
    const priority = { needs_evidence: 1, needs_support: 0, needs_consolidation: 2, review_candidate: 3 }[status];
    const recommendation = {
      needs_evidence: '先补充不同题目的首次作答，样本不足，暂不判断掌握程度。',
      needs_support: '先讲解概念和错因，再进行基础练习并重新检查。',
      needs_consolidation: '安排变式练习，核对易混概念。',
      review_candidate: '可安排迁移题或后续复查，不能仅凭正确率认定掌握。',
    }[status];
    return { topic_id: id, topic_name: topic.topic_name.trim(), attempted: topic.attempted,
      correct: topic.correct, accuracy: rate, status, recommendation, suggested_questions: 0, priority };
  });
  results.sort((a, b) => a.priority - b.priority || (a.accuracy ?? -1) - (b.accuracy ?? -1) || a.topic_id.localeCompare(b.topic_id, 'en'));
  // Round-robin avoids assigning the entire session to a single weak topic.
  for (let i = 0; i < input.practice_budget; i++) results[i % results.length].suggested_questions++;
  return { product: 'FlyAsk 飞问', assistant: '云朵', method_version: 'rule-based-v1',
    evidence_scope: '仅分析调用方提供的汇总记录，未查询或保存学生数据。',
    policy: { minimum_sample: 5, support_below: 0.6, consolidation_below: 0.8,
      note: '这些阈值为可解释的产品规则，未经教学效果验证；不是心理测评或掌握概率。' },
    practice_budget: input.practice_budget, topics: results.map(({ priority, ...topic }) => topic),
    limitations: ['调用方须保证同一学习者、同一统计窗口，按独立题目首次作答去重；重复刷题会夸大正确率。',
      '未检查题目难度、知识点标注质量或错因，不生成未经授权的题目。',
      '练习数量是建议；题库不足时应告知用户，不虚构已创建的练习或已保存的计划。'] };
}
