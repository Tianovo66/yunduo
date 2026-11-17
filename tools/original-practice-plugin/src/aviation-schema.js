const s = description => ({ type: 'string', description });
const b = description => ({ type: 'boolean', description });
const n = description => ({ type: 'number', nullable: true, description });
const o = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const a = items => ({ type: 'array', items });
const source = o({ source_id: s('出处标识'), file: s('资料名称'), locator: s('平台真实位置；无页码时为检索命中编号'), locator_type: s('位置类型'), sha256: s('片段文字指纹，不是原文件指纹'), quote: s('支持评价的原文'), extraction: s('nuwa_knowledge_node；来自女娲知识库节点') });
const token = { type: 'string', maxLength: 100, description: '本次工具返回的exercise_token原文，不得自造或向学生展示' };
export const exerciseSchema = o({
  exercise_token: token, status: s('awaiting_answer待作答；awaiting_assessment待工作流语义评价；graded已评价；needs_review待教员复核；solution_shown已看解析'),
  subject: s('学科'), topic: s('知识点'), question_type: s('题型'), difficulty: s('难度'), stem: s('题干'),
  options: a(o({ label: s('选项字母'), text: s('选项内容') })), answer_unit: s('数值题单位；1表示无量纲'), expires_at: s('题目有效期'),
  hint_level: { type: 'integer' }, hint: s('当前提示'), submitted_answer: s('学生答案原文'), submitted_reason: s('学生理由原文'), first_answer: s('首次有效作答原文'), first_submitted_at: s('首次有效作答时间'),
  first_hint_level: { type: 'integer', nullable: true, description: '首次提交时已用提示级别；后续提示不改写' }, first_solution_seen: { type: 'boolean', nullable: true, description: '首次提交前是否已经看解析；不由后续操作改写' },
  solution_seen: b('是否主动看过解析'), assisted: b('是否使用提示或主动看过解析'), correct: { type: 'boolean', nullable: true, description: '未评价或无法判别为null' },
  score: n('得分；待评价或需复核为null'), max_score: n('满分'), reference_answer: s('评价后或主动看解析才返回'), explanation: s('有依据的解析'),
  rubric_feedback: a(o({ id: s('评分点标识'), status: s('met/partial/not_met/uncertain'), evidence: s('逐字摘录学生原文'), feedback: s('评价原因'), criterion: s('评分要点'), max_points: { type: 'number' }, points: { type: 'number' } })),
  feedback: s('评价原因'), assessment_context: s('仅供简答评价大模型节点的内部JSON，禁止直接输出给学生；仅提交简答后返回'), sources: a(source), content_origin: s('资料命题或参数化命题来源'), record_saved: b('本次练习服务已保存'), personal_record_saved: b('目前false，不等于写入飞问账号'), instruction: s('处理要求'),
});
const post = (id, summary, input, output, required) => ({ post: { operationId: id, summary, security: [],
  requestBody: { required: true, content: { 'application/json': { schema: o(input, required || Object.keys(input)) } } },
  responses: { 200: { description: '成功；awaiting_assessment仍须完成简答评价节点', content: { 'application/json': { schema: output } } },
    400: { description: '参数错误，不能传userId或越权身份参数' }, 409: { description: '不能覆盖已提交的答案或评价' },
    410: { description: '任务不存在或已过期' }, 422: { description: '资料或题型依据不足' }, 429: { description: '请求过于频繁' }, 502: { description: '命题或评价格式/证据校验未通过' }, 503: { description: '多题型服务未启用或存储不可用' } } } });
export function aviationOpenApi(base = 'https://flyaskagent.cn') {
  const root = '/plugins/original-practice/aviation';
  return { openapi: '3.0.3', info: { title: '云朵民航多题型学习工具', version: '2.0.0', description: '女娲知识库节点检索人工整理的资料，平台大模型完成出题、审题与简答评价，插件校验依据、规则判分并保存本次练习。不额外读取本地原始资料或调用外部模型。' },
    servers: [{ url: base }], security: [], paths: {
      [`${root}/catalog`]: { get: { operationId: 'getAviationPracticeCatalog', summary: '查看支持题型、女娲知识库接入方式和能力边界', responses: { 200: { description: '能力目录', content: { 'application/json': { schema: o({
        question_types: a(s('single/multiple/judge/fill/numeric/short_answer')), knowledge_source: s('知识来源'), knowledge_base_status: s('知识库就绪状态由平台确认'), capabilities: a(s('能力')), limits: a(s('限制')) }) } } } } } },
      [`${root}/start`]: post('startAviationPractice', '校验并保存工作流基于知识库生成及审查的练习，返回题干并等待学生作答',
        { subject: { ...s('学科'), default: 'flight_principles' }, topic: { ...s('中文知识点；数值模板可用mach/lift/stall'), maxLength: 200 },
          question_type: { ...s('题型'), enum: ['single', 'multiple', 'judge', 'fill', 'numeric', 'short_answer'], default: 'single' },
          difficulty: { ...s('难度'), enum: ['basic', 'transfer'], default: 'basic' },
          sources_json: { ...s('知识库节点真实检索片段的JSON数组；字段id/file/locator/locator_type/text；不得由模型编造原文'), maxLength: 30000 },
          question_json: { ...s('出题大模型的结构化JSON原文'), maxLength: 22000 }, review_json: { ...s('独立审题节点JSON原文，须有approved与reason'), maxLength: 3000 } }, exerciseSchema, ['topic']),
      [`${root}/respond`]: post('respondAviationPractice', '提交学生答案原文和理由，或请求提示/解析；简答awaiting_assessment时将内部assessment_context传给评价大模型',
        { exercise_token: token, action: { ...s('意图'), enum: ['answer', 'hint', 'explain', 'give_up', 'status'], default: 'answer' },
          answer: { ...s('学生答案原文；选择字母、对错、数值、短语或完整简答；不代答'), maxLength: 6000 },
          reason: { ...s('学生给出的理由原文，可省略；客观题理由不自动认定正确'), maxLength: 3000 } }, exerciseSchema, ['exercise_token']),
      [`${root}/assess`]: post('commitAviationAssessment', '校验女娲简答评价节点的逐项证据，按评分要点计算得分；不确定时返回待复核，禁止模型自行给总分',
        { exercise_token: token, assessment_json: { ...s('评价模型JSON原文：items数组含id/status/evidence/feedback，及summary'), maxLength: 22000 } }, exerciseSchema),
      [`${root}/status`]: post('getAviationPracticeStatus', '恢复已有题干、提交状态与评价结果，重试不会覆盖首次作答',
        { exercise_token: token }, exerciseSchema),
    } };
}
