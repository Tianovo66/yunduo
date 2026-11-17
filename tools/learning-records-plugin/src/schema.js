const count = description => ({ type: 'integer', minimum: 0, description });
const object = properties => ({ type: 'object', additionalProperties: false, properties, required: Object.keys(properties) });
const strings = description => ({ type: 'array', description, items: { type: 'string' } });
const common = { data_source: { type: 'string', description: 'synthetic_demo为合成演示，flyask_authenticated_api为当前登录用户统计' },
  is_demo: { type: 'boolean', description: '是否为合成演示；必须向学生说明' }, timezone: { type: 'string', enum: ['Asia/Shanghai'] } };
export const summarySchema = object({ ...common, study_seconds: object({ today: count('今日上报作答用时，秒'),
  rolling_7_days: count('近7日上报作答用时，秒'), all_time: count('累计上报作答用时，秒') }),
  today_answer_attempts: count('今日作答次数，可能包含重做'), active_streak_days: count('连续答题天数'), limitations: strings('统计限制') });
export const trendSchema = object({ ...common, days: { type: 'integer', minimum: 1, maximum: 30 },
  counting_basis: { type: 'string', enum: ['answer_attempts_including_retries'] }, trend: { type: 'array', maxItems: 30, items: object({
    date: { type: 'string', format: 'date' }, total: count('作答次数'), correct: count('答对次数'),
    accuracy_percent: { type: 'integer', minimum: 0, maximum: 100, nullable: true, description: '无作答时null，不是0分' } }) }, limitations: strings('统计限制') });
export function openApi(publicBase = 'https://flyaskagent.cn', mode = 'full') {
  const demoOnly = mode === true || mode === 'demo';
  const nuwaOnly = mode === 'nuwa';
  const response = schema => ({ description: '成功', content: { 'application/json': { schema } } });
  const errors = { 400: { description: '参数不合法；拒绝userId等身份选择参数' }, 401: { description: '需要有效的飞问登录身份' },
    403: { description: '登录被拒绝或来源不允许' }, 502: { description: '上游数据格式错误' }, 503: { description: '飞问统计服务暂不可用' } };
  const paths = { '/plugins/learning-records/demo': { get: { operationId: 'getLearningDemo', summary: '读取标注为合成数据的学习概览；不读取真实学生记录',
    security: [], responses: { 200: response(summarySchema), 400: errors[400] } } } };
  if (!demoOnly) Object.assign(paths, {
    '/plugins/learning-records/summary': { get: { operationId: 'getLearningSummary', summary: '读取当前飞问登录用户的作答用时和连续答题天数',
      security: [{ flyaskLogin: [] }], responses: { 200: response(summarySchema), ...errors } } },
    '/plugins/learning-records/trend': { get: { operationId: 'getLearningTrend', summary: '读取当前飞问登录用户最近1至30日作答趋势',
      security: [{ flyaskLogin: [] }], parameters: [{ name: 'days', in: 'query', required: false, description: '统计天数，默认7',
        schema: { type: 'integer', minimum: 1, maximum: 30, default: 7 } }], responses: { 200: response(trendSchema), ...errors } } },
  });
  if (!demoOnly) {
    const code = { type: 'string', minLength: 32, maxLength: 32, description: '学生在飞问登录并确认女娲授权后获得的只读授权码；有效5分钟，不能自造或用userId替代。缺失或过期时请学生回到飞问重新授权。' };
    const delegated = (operationId, summary, schema, trend = false) => ({ post: {
      operationId, summary, security: [], requestBody: { required: true, content: { 'application/json': { schema: {
        type: 'object', additionalProperties: false, required: ['learning_code'], properties: { learning_code: code,
          ...(trend ? { days: { type: 'integer', minimum: 1, maximum: 30, default: 7, description: '统计天数，1至30，默认7' } } : {}) } } } } },
      responses: { 200: response(schema), ...errors } } });
    Object.assign(paths, {
      '/plugins/learning-records/granted-summary': delegated('getMyLearningSummary', '读取已授权学生的真实学习概览；须先在飞问登录并确认只读授权', summarySchema),
      '/plugins/learning-records/granted-trend': delegated('getMyLearningTrend', '读取已授权学生的真实答题趋势；无记录时如实返回，不生成演示数据', trendSchema, true),
    });
    if (nuwaOnly) {
      for (const path of Object.keys(paths)) if (!path.includes('/granted-')) delete paths[path];
    } else Object.assign(paths, {
      '/plugins/learning-records/grant': { post: { operationId: 'authorizeNuwaLearningRecords', summary: '飞问登录学生确认后签发5分钟只读授权码', security: [{ flyaskLogin: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: object({ consent: { type: 'boolean', enum: [true], description: '学生明确确认本次只读授权' } }) } } },
        responses: { 200: response(object({ learning_code: code, expires_at: { type: 'string', format: 'date-time' }, scope: strings('只读授权范围'), usage_limit: count('最大使用次数') })), ...errors } } },
      '/plugins/learning-records/revoke': { post: { operationId: 'revokeLearningAuthorization', summary: '持授权码撤销本次只读授权，不改变账号或学习记录', security: [],
        requestBody: { required: true, content: { 'application/json': { schema: object({ learning_code: code }) } } }, responses: { 200: response(object({ revoked: { type: 'boolean' } })), ...errors } } },
    });
  }
  return { openapi: '3.0.3', info: { title: demoOnly ? '飞问学习档案演示' : '飞问真实学习档案', version: '2.0.0',
    description: demoOnly ? '只提供标注为合成数据的演示概览，不代表真实学生记录。' : '真实统计仅由飞问当前登录会话注入Bearer认证头；不能固定学生令牌到共享女娲插件。' },
    servers: [{ url: publicBase }], paths, ...(demoOnly || nuwaOnly ? { security: [] } : { components: { securitySchemes: {
      flyaskLogin: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: '由飞问当前登录会话注入，不由模型选择身份。' } } } }) };
}
