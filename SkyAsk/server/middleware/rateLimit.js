/**
 * 速率限制中间件
 * 基于 express-rate-limit，提供全局和路由级限制。
 */
const rateLimit = require('express-rate-limit');
const config = require('../config/env');

/** 全局 API 限制（宽松，容忍误报） */
const globalLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 分钟
  max: 300, // 每分钟最多 300 次
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: 429, message: '请求过于频繁，请稍后再试' },
});

/**
 * 登录/注册失败锁定（按 IP）
 * 同一 IP 在窗口内失败超过阈值即锁定——阻断爆破。
 * 注意：仅对 401 失败计数（由调用方在失败响应时触发 incrLoginFail）。
 */
const loginLimiter = rateLimit({
  windowMs: config.loginRateLimit.windowMs,
  max: config.loginRateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true, // 只统计失败请求 → 等价于「失败 N 次锁定」
  message: { code: 429, message: '尝试次数过多，账号已临时锁定，请稍后再试' },
});

/** AI 接口每用户限制（窗口内请求数） */
const aiLimiter = rateLimit({
  windowMs: config.aiRateLimit.windowMs,
  max: config.aiRateLimit.max,
  keyGenerator: (req) => `ai_${req.user?.id || 'anon'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: 429, message: 'AI 请求过于频繁，请稍后再试' },
});

/** 上传接口限制 */
const uploadLimiter = rateLimit({
  windowMs: config.uploadRateLimit.windowMs,
  max: config.uploadRateLimit.max,
  keyGenerator: (req) => `up_${req.user?.id || 'anon'}`,
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: 429, message: '上传过于频繁，请稍后再试' },
});

/**
 * 账户敏感操作限制（按用户，2026-10 新增）。
 * 防"持有 access token 的攻击者对旧密码/注销密码做在线爆破"：
 * 每用户 15 分钟窗口内最多 10 次失败尝试（成功不计）。
 * 注意挂载顺序：必须位于 authMiddleware 之后（keyGenerator 依赖 req.user.id）。
 */
const accountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  keyGenerator: (req) => `acct_${req.user?.id || req.ip}`,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { code: 429, message: '尝试次数过多，请 15 分钟后再试' },
});

const registrationLimiter = rateLimit({ windowMs: 3600000, max: 10, standardHeaders: true, legacyHeaders: false,
  message: { code:429, message:'注册尝试过于频繁，请一小时后再试' } });
const sessionLimiter = rateLimit({ windowMs: 60000, max: 30, standardHeaders: true, legacyHeaders:false,
  message: { code:429, message:'会话操作过于频繁，请稍后再试' } });
const loginAccountLimiter = rateLimit({ windowMs: 900000, max: 10, skipSuccessfulRequests:true,
  keyGenerator:req=> require('crypto').createHash('sha256').update(String(req.body?.username || '').trim().toLowerCase()).digest('hex'),
  standardHeaders:true, legacyHeaders:false, message:{code:429,message:'登录尝试过于频繁，请15分钟后再试'} });
const writeLimiter = rateLimit({ windowMs:60000, max:20, keyGenerator:req=>`write_${req.user.id}`,
  standardHeaders:true, legacyHeaders:false, message:{code:429,message:'操作过于频繁，请稍后再试'} });
module.exports = { globalLimiter, loginLimiter, aiLimiter, uploadLimiter, accountLimiter, registrationLimiter, sessionLimiter, loginAccountLimiter, writeLimiter };
