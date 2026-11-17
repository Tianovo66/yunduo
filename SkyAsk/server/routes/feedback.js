const express = require('express');
const { body, validationResult } = require('express-validator');
const { saveFeedback } = require('../db/queries');
const { ok } = require('../config/response');
const { asyncHandler } = require('../utils/asyncHandler');

const router = express.Router();
router.use(require('../middleware/rateLimit').writeLimiter);

function check(req, res, next) {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}

// POST /api/feedback —— 留言反馈（登录态；内容落 user_feedback 表，后台管理界面后续按需补）
router.post(
  '/',
  [
    body('content').isString().trim().isLength({ min: 1, max: 2000 }).withMessage('内容需 1~2000 字'),
    body('contact').optional({ nullable: true }).isString().trim().isLength({ max: 128 }).withMessage('联系方式过长'),
  ],
  check,
  asyncHandler(async (req, res) => {
    const r = await saveFeedback(req.user.id, req.body.content.trim(), req.body.contact ? req.body.contact.trim() : null);
    return ok(res, { id: r.id }, '已收到你的反馈，感谢！');
  })
);

module.exports = router;
