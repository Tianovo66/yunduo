const express = require('express');
const { body, query, param, validationResult } = require('express-validator');
const { list, master, retry } = require('../controllers/mistakeController');

const router = express.Router();

router.get('/', [
  query('kp_id').optional().isInt().toInt(),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('size').optional().isInt({ min: 1, max: 100 }).toInt(),
  // due_only：仅返回到期需复习的错题（SM-2 next_review_at <= now，NULL 视为到期）
  query('due_only').optional().isBoolean().withMessage('due_only 需为布尔值').toBoolean(),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, list);

router.post('/:question_id/master', [
  param('question_id').isInt().withMessage('题目 ID 无效'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, master);

// 错题重做提交（SM-2 调度 + 判分）
router.post('/:question_id/retry', [
  param('question_id').isInt().withMessage('题目 ID 无效'),
  body('user_answer').isString().withMessage('user_answer 必填').bail().isLength({ max: 5000 }).withMessage('作答内容不得超过 5000 字'),
  body('used_time').optional().isInt({ min: 0, max: 86400 }).toInt(),
  body('client_uuid').optional().isString().isLength({ max: 64 }).withMessage('client_uuid 过长'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, retry);

module.exports = router;
