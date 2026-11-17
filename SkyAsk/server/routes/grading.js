const express = require('express');
const { body, validationResult } = require('express-validator');
const { gradeFreeAnswer } = require('../services/agentTools');
const { ok, fail } = require('../config/response');

const router = express.Router();

// POST /api/grading/free —— 变式题 / 自由文本判分（云朵现编题，无 DB id）
router.post(
  '/free',
  [
    body('user_answer').isString().withMessage('user_answer 必填').bail().isLength({ max: 5000 }).withMessage('作答内容不得超过 5000 字'),
    body('correct_answer').optional().isString(),
    body('question_text').optional().isString(),
    body('threshold').optional().isFloat({ min: 0, max: 1 }).withMessage('threshold 需在 0~1 之间'),
  ],
  (req, res, next) => {
    const e = validationResult(req);
    if (!e.isEmpty()) return res.status(400).json({ code: 400, message: e.array()[0].msg });
    next();
  },
  (req, res) => {
    const { question_text, user_answer, correct_answer, threshold } = req.body;
    if (!correct_answer && !question_text) {
      return fail(res, 400, '请提供 correct_answer 或 question_text 之一以定位判分基准');
    }
    return ok(res, gradeFreeAnswer({ question_text, user_answer, correct_answer: correct_answer || '', threshold }));
  }
);

module.exports = router;
