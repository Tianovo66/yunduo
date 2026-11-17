const str = description => ({ type: 'string', description });
const number = description => ({ type: 'number', description });
const strings = description => ({ type: 'array', description, items: { type: 'string' } });
const object = (properties, required = Object.keys(properties)) => ({ type: 'object', additionalProperties: false, properties, required });
const common = { question_id: str('题目唯一标识'), topic: str('知识点标识'), difficulty: str('basic基础题或transfer迁移题'),
  answer_unit: str('学生答案所用单位；1表示无量纲'), absolute_tolerance: number('接受的绝对数值误差'),
  assumptions: strings('公式适用条件'), record_saved: { type: 'boolean', description: '固定false；不会写入个人学习记录' } };
export const questionSchema = object({ ...common, question_token: str('服务生成的不透明题目标识，保留原文传给判分工具，不能修改或自造'),
  stem: str('展示给学生的原创题干，不含标准答案'), hint: str('非答案提示'), expires_at: { type: 'string', format: 'date-time' },
  content_origin: str('题目创作版本'), instruction: str('教学使用要求') });
export const gradeSchema = object({ ...common, submitted_answer: number('学生提交的数值'), correct: { type: 'boolean' },
  score: { type: 'integer', minimum: 0, maximum: 1 }, max_score: { type: 'integer', enum: [1] }, expected_answer: number('判分后公开的标准结果'),
  explanation_steps: strings('计算解析'), error_hypothesis: { type: 'string', nullable: true, description: '待验证的错因假设；正确时为null' },
  next_step: str('下一步练习建议'), references: { type: 'array', items: object({ title: str('来源标题'), url: { type: 'string', format: 'uri' } }) },
  counting_basis: str('自测统计边界'), limitations: strings('能力限制') });
const response = schema => ({ description: '成功', content: { 'application/json': { schema } } });
const errors = { 400: { description: '未知参数、身份选择参数、答案格式或题目标识不合法' }, 410: { description: '题目超过30分钟有效期' }, 413: { description: '请求超过8KiB' }, 429: { description: '请求过于频繁' } };
export function openApi(base = 'https://flyaskagent.cn') {
  return { openapi: '3.0.3', info: { title: '飞问原创练习与判分', version: '1.0.0',
    description: '独立编写的参数化教学自测。先出题，学生作答后判分并反馈，不读教材/题库、不访问学生记录。不用于考试或积分，不保存成绩。' },
    servers: [{ url: base }], security: [], paths: {
      '/plugins/original-practice/catalog': { get: { operationId: 'getPracticeTopics', summary: '查询原创自测支持的知识点及难度', responses: { 200: response(object({
        topics: { type: 'array', items: object({ id: str('mach/lift/stall'), name: str('知识点名称'), levels: strings('支持的难度') }) },
        content_origin: str('创作版本'), record_saved: { type: 'boolean' }, purpose: str('使用范围') })) } } },
      '/plugins/original-practice/question': { post: { operationId: 'createOriginalQuestion', summary: '生成一道原创练习；向学生展示题干，等待学生回答后再判分',
        requestBody: { required: true, content: { 'application/json': { schema: object({ topic: { type: 'string', enum: ['mach', 'lift', 'stall'], description: '知识点' },
          difficulty: { type: 'string', enum: ['basic', 'transfer'], default: 'basic', description: '基础或迁移练习' } }, ['topic']) } } },
        responses: { 200: response(questionSchema), ...errors } } },
      '/plugins/original-practice/grade': { post: { operationId: 'gradeOriginalAnswer', summary: '学生作答后提交数值和原题目标识；返回判分、解析和待验证错因',
        requestBody: { required: true, content: { 'application/json': { schema: object({ question_token: { type: 'string', maxLength: 2048, description: '上一工具返回的question_token原文' },
          answer: { type: 'number', minimum: 0, maximum: 1e9, description: '学生实际给出的答案，单位按题目要求，不能替学生作答' } }) } } },
        responses: { 200: response(gradeSchema), ...errors } } },
    } };
}
