const express = require('express');
const { body, validationResult } = require('express-validator');
const { chat, getHistory } = require('../controllers/aiController');
const { aiLimiter } = require('../middleware/rateLimit');
const { checkBudget, consume } = require('../middleware/aiBudget');

const router = express.Router();

// 每日预算网关：超限直接拒绝（防御成本爆炸 / 注入循环）
function budgetGate(req, res, next) {
  const r = checkBudget(req.user?.id);
  if (!r.ok) {
    return res.status(429).json({ code: 429, message: '今日 AI 问答额度已用尽，明天再来吧' });
  }
  res.on('finish', () => { if (res.statusCode < 400) consume(req.user?.id); });
  next();
}

router.post('/chat', [
  aiLimiter,
  budgetGate,
  // question_id 可缺省/为 0：此时为通用答疑（不绑定具体题目）
  body('question_id').optional({ values: 'null' }).isInt({ min: 0 }).withMessage('题目 ID 无效'),
  // 学习模式：speed（极速，直接给答案）| guide（学习，苏格拉底式引导）。缺省走 config.nuwa.defaultMode
  body('mode').optional().isIn(['speed', 'guide']).withMessage('学习模式无效'),
  // 🔴 硬性长度上限：阻断超长注入与上下文撑爆
  body('message').trim().isLength({ min: 1, max: 2000 }).withMessage('消息内容需在 1-2000 字之间'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, chat);

router.get('/history', getHistory);

module.exports = router;
