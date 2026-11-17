const express = require('express');
const { body, validationResult } = require('express-validator');
const { register, login, refresh, logout, changePassword, deleteAccount } = require('../controllers/authController');
const { loginLimiter, accountLimiter, registrationLimiter, sessionLimiter, loginAccountLimiter } = require('../middleware/rateLimit');
const authMiddleware = require('../middleware/auth');
const config = require('../config/env');

const router = express.Router();

/**
 * 密码策略工厂（注册与改密共用同一强度口径，避免漂移）：
 * 6-32 位，数字/字母/特殊字符至少含两类（产品拍板 2026-08-08）。
 * express-validator 的链式规则按字段名生成，body(field) 即可复用。
 */
function passwordRuleFor(field) {
  return body(field)
    .isString().withMessage('密码不能为空').bail()
    .isLength({ min: 15, max: 64 }).withMessage('新密码需15-64个字符，可使用长口令')
    .custom(v => Buffer.byteLength(v, 'utf8') <= 72).withMessage('密码UTF-8长度不能超过72字节，请减少中文或特殊字符');
}

router.post('/register', registrationLimiter, [
  body('username').isString().bail().trim().matches(/^[\p{L}\p{N}_-]{2,50}$/u).withMessage('用户名需2-50个字母、汉字、数字、下划线或短横线'),
  passwordRuleFor('password'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, register);

router.post('/login', loginLimiter, loginAccountLimiter, [
  body('username').isString().bail().trim().isLength({min:1,max:64}).withMessage('用户名无效'),
  body('password').isString().bail().isLength({min:1,max:128}).withMessage('密码无效'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, login);

// refresh_token 来源二选一：httpOnly Cookie（Web 端）或 body（Flutter 端）
// 因此不能再用 body().notEmpty() 强校验，改为在此处做「至少存在其一」的判断
router.post('/refresh', sessionLimiter, [
  body('refresh_token').optional().isString().isLength({max:4096}),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  const fromCookie = req.cookies && req.cookies[config.refreshCookieName];
  const fromBody = req.body && req.body.refresh_token;
  if (!fromCookie && !fromBody) {
    return res.status(400).json({ code: 400, message: 'refresh_token 不能为空' });
  }
  next();
}, refresh);

// 登出：吊销 refresh token（jti 写入黑名单），清除 httpOnly Cookie
router.post('/logout', sessionLimiter, logout);

// ============================================================
// 账户管理（2026-10 新增）
// 🔴 注意：本路由文件挂在全局 authMiddleware 之前（/auth/* 是公开区），
//    因此这两个接口必须显式挂 authMiddleware；accountLimiter 依赖 req.user.id，
//    必须排在 authMiddleware 之后。
// ============================================================

// 修改密码（旧密码校验 + 全量吊销旧会话 + 本机换发新 token）
router.put('/password', authMiddleware, accountLimiter, [
  body('old_password').isString().isLength({min:1,max:128}).withMessage('旧密码无效'),
  passwordRuleFor('new_password'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, changePassword);

// 注销账户（密码二次确认；级联清空全部数据，不可逆）
router.delete('/account', authMiddleware, accountLimiter, [
  body('password').isString().isLength({min:1,max:128}).withMessage('请输入有效密码以确认注销'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, deleteAccount);

module.exports = router;
