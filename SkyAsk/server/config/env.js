/**
 * 环境变量集中管理与校验
 * 启动时校验必填项，缺失则抛出明确错误，避免运行时才暴露问题。
 */
require('dotenv').config();
const { positiveInt } = require('../utils/securityPolicy');

const isProd = process.env.NODE_ENV === 'production';

// 必填项校验（生产环境严格，开发环境放宽 AI/R2 等外部依赖）
// 🔴 数据库自 SQLite→RDS MySQL 迁移（2026-10）后没有任何本地文件回退，
//    DB_* 与 JWT_SECRET 一样属于「缺了就无法启动」的硬依赖，全环境必填。
// 🔴 生产不再强制 R2 / NUWA（2026-10 部署调整）：这两者是可降级的外部集成——
//    上传未配置时 uploadController 明确返回「R2 存储未配置」；女娲未配置时 AI 接口
//    在调用点报错。把它们列入启动必填会让「先部署核心功能、集成后补」的合法形态无法启动。
const REQUIRED = ['JWT_SECRET', 'DB_USER', 'DB_PASSWORD', 'DB_NAME'];
const REQUIRED_PROD = [...REQUIRED];

function parseCors(origin) {
  if (!origin) return null;
  if (origin === '*') throw new Error('CORS_ORIGIN 不允许通配符，请填写可信前端来源');
  return origin
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function validate() {
  const list = isProd ? REQUIRED_PROD : REQUIRED;
  const missing = list.filter((k) => !process.env[k]);
  if (missing.length > 0) {
    throw new Error(
      `环境变量缺失: ${missing.join(', ')}，请检查 .env 文件配置`
    );
  }
  // 🔴 红线：JWT_SECRET 必须 ≥32 位随机字符串，否则直接阻断启动（不再只是警告）
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error(
      'JWT_SECRET 强度不足：必须至少 32 位随机字符串（推荐 openssl rand -base64 48）。弱密钥可被暴力破解，导致全站账户接管。'
    );
  }
}

validate();

module.exports = {
  isProd,
  isDev: !isProd,
  port: parseInt(process.env.PORT || '3456', 10),
  // ============================================================
  // 数据库（阿里云 RDS MySQL，库 flyask；本地开发经 SSH 隧道接入）
  // ============================================================
  // 时间口径（2026-10 统一）：库内时间一律 UTC（DATETIME 列），
  // 连接层固定 session time_zone='+00:00'（db/pool.js），SQL 显式用 UTC_TIMESTAMP()。
  // 本地隧道示例：
  //   ssh -N -L 3307:rm-bp1165vncu6tt93a0.rwlb.rds.aliyuncs.com:3306 <user>@120.26.122.250
  //   然后 .env 配 DB_HOST=127.0.0.1 DB_PORT=3307
  // 生产（ECS 内网直连）：DB_HOST=rm-bp1165vncu6tt93a0.rwlb.rds.aliyuncs.com DB_PORT=3306
  db: {
    host: process.env.DB_HOST || '127.0.0.1',
    port: parseInt(process.env.DB_PORT || '3306', 10),
    user: process.env.DB_USER || '',
    password: process.env.DB_PASSWORD || '',
    name: process.env.DB_NAME || '',
    // RDS Serverless 连接数有限，池子别开太大；按需调整
    connectionLimit: parseInt(process.env.DB_CONNECTION_LIMIT || '10', 10),
  },
  // CORS 白名单（数组）。默认仅放行本仓库已知前端源，生产请在 .env 显式配置 CORS_ORIGIN
  trustProxy: process.env.TRUST_PROXY || 'loopback',
  corsOrigin: parseCors(process.env.CORS_ORIGIN) || (isProd ? ['https://flyaskagent.cn', 'https://120.26.122.250'] : [
    'http://localhost:3456',
    'http://localhost:4173',
    'http://localhost:5173',
  ]),
  // refresh token 的 httpOnly cookie 名称
  refreshCookieName: process.env.REFRESH_COOKIE_NAME || 'sky_refresh',
  // cookie 是否 Secure。
  // 默认策略：生产强制 true（同站部署可配合代理）。
  // 免费试用安全加固：生产环境始终Secure，旧HTTP过渡例外不再适用。
  cookieSecure:
    isProd || process.env.COOKIE_SECURE === 'true',
  jwtSecret: process.env.JWT_SECRET,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '15m', // access token 短有效期（内存持有）
  jwtRefreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
  bcryptRounds: parseInt(process.env.BCRYPT_ROUNDS || '10', 10),
  // AI 速率限制（窗口内请求数）
  aiRateLimit: {
    windowMs: parseInt(process.env.AI_RATE_WINDOW_MS || '60000', 10),
    max: parseInt(process.env.AI_RATE_MAX || '20', 10),
  },
  // 单用户每日输入、上下文及输出token预算，不是消息条数。
  // Token quotas are deliberately separate from the legacy AI_DAILY_MAX message count.
  aiDailyMax: positiveInt(process.env.AI_DAILY_TOKENS, 20000, 10000000),
  aiIpDailyMax: positiveInt(process.env.AI_IP_DAILY_TOKENS, 100000, 10000000),
  aiGlobalDailyMax: positiveInt(process.env.AI_GLOBAL_DAILY_TOKENS, 1000000, 100000000),
  aiMaxConcurrent: positiveInt(process.env.AI_MAX_CONCURRENT, 8, 100),
  registerIpDailyMax: positiveInt(process.env.REGISTER_IP_DAILY_MAX, 10, 1000),
  registerGlobalDailyMax: positiveInt(process.env.REGISTER_GLOBAL_DAILY_MAX, 100),
  // 登录失败锁定：同一 IP 在窗口内失败 N 次后锁定
  loginRateLimit: {
    windowMs: parseInt(process.env.LOGIN_WINDOW_MS || '900000', 10), // 15 分钟
    max: parseInt(process.env.LOGIN_MAX || '10', 10), // 最多 10 次失败
  },
  // 上传速率限制
  uploadRateLimit: {
    windowMs: parseInt(process.env.UPLOAD_RATE_WINDOW_MS || '60000', 10),
    max: parseInt(process.env.UPLOAD_RATE_MAX || '10', 10),
  },
  // R2
  r2: {
    accountId: process.env.R2_ACCOUNT_ID || '',
    accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
    bucketName: process.env.R2_BUCKET_NAME || '',
    publicUrl: (process.env.R2_PUBLIC_URL || '').replace(/\/$/, ''),
  },
  localAgent: {
    enabled: process.env.FLYASK_AGENT_PROVIDER === 'local',
    endpoint: process.env.FLYASK_MODEL_ENDPOINT || process.env.NUWA_API_ENDPOINT || '',
    apiKey: process.env.FLYASK_MODEL_API_KEY || process.env.NUWA_API_KEY || '',
    model: process.env.FLYASK_MODEL_NAME || 'qwen/qwen3.6-plus',
    answerModel: process.env.FLYASK_ANSWER_MODEL || '',
    reviewModel: process.env.FLYASK_REVIEW_MODEL || '',
    visionModel: process.env.FLYASK_VISION_MODEL || '',
    visionEndpoint: process.env.FLYASK_VISION_ENDPOINT || process.env.FLYASK_MODEL_ENDPOINT || '',
    visionApiKey: process.env.FLYASK_VISION_API_KEY || process.env.FLYASK_MODEL_API_KEY || '',
  },
  // 女娲
  nuwa: {
    ...require('../utils/nativeAgentConfig').nativeAgentConfig(process.env),
    // Separate transcription model on the same gateway; teaching agents stay unchanged.
    visionModel: process.env.NUWA_VISION_MODEL || 'qwen/qwen3.6-plus',
    endpoint: process.env.NUWA_API_ENDPOINT || '',
    apiKey: process.env.NUWA_API_KEY || '',
    // 双智能体（共用插件与后端 API，仅 system prompt 不同）：
    //   极速版（speed）：直接给答案+解析+变式题，前端「极速模式」调用
    //   引导版（guide）：苏格拉底式反问引导，前端「学习模式」调用
    // 女娲侧按 model 字段路由到对应 agent；缺省回退 NUWA_MODEL，再回退 'default'（裸 LLM）。
    agentSpeedId: process.env.NUWA_AGENT_SPEED_ID || process.env.NUWA_MODEL || 'default',
    agentGuideId: process.env.NUWA_AGENT_GUIDE_ID || process.env.NUWA_MODEL || 'default',
    // 默认模式：speed（极速）| guide（学习/引导）。前端可逐次覆盖。
    defaultMode: process.env.NUWA_DEFAULT_MODE === 'guide' ? 'guide' : 'speed',
    // 是否交由女娲 agent 自带 system prompt（推荐 true，与「只切换系统提示词」一致，避免双 prompt 冲突）。
    // 设为 'false' 时后端仍下发本地 AI_SYSTEM_PROMPT（裸 LLM 兜底场景）。
    usePlatformSystemPrompt: process.env.NUWA_USE_PLATFORM_PROMPT !== 'false',
  },
  // 历史配置字段保留；共享服务头不再授权读取任意学生数据。
  // 用户接口使用本人 JWT；学习档案插件沿用现有的短期只读授权协议。
  serviceToken: process.env.SKYASK_SERVICE_TOKEN || '',
};
