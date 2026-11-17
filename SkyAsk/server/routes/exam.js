const express = require('express');
const { body, validationResult } = require('express-validator');
const { generate, submit, weakness } = require('../controllers/examController');

const router = express.Router();

router.post('/weakness', [
  body('question_count').optional().isInt({ min: 1, max: 200 }),
], (req, res, next) => { const e = validationResult(req); if (!e.isEmpty()) return res.status(400).json({ code: 400, message: e.array()[0].msg }); next(); }, weakness);

router.post('/generate', [
  body('subject_id').isInt({ min: 1 }).withMessage('科目 ID 不能为空'),
  body('question_count').isInt({ min: 1, max: 200 }).withMessage('题目数量需在 1-200'),
], (req, res, next) => { const e = validationResult(req); if (!e.isEmpty()) return res.status(400).json({ code: 400, message: e.array()[0].msg }); next(); }, generate);

// ❌ 旧实现：answers 无长度上限、user_answer 无长度上限，可被灌入超大数组撑爆内存
// router.post('/submit', [
//   body('answers').isArray({ min: 1 }).withMessage('答题列表不能为空'),
//   body('answers.*.question_id').isInt(),
//   body('answers.*.user_answer').isString(),
// ], ...);
router.post('/submit', [
  body('answers').isArray({ min: 1, max: 200 }).withMessage('答题列表需在 1-200 条'),
  body('answers.*.question_id').isInt({ min: 1 }).withMessage('题目 ID 无效'),
  body('answers.*.user_answer').isString().withMessage('作答内容必须为字符串').bail()
    .isLength({ max: 5000 }).withMessage('单题作答内容不得超过 5000 字'),
  body('answers.*.used_time').optional().isInt({ min: 0, max: 86400 }).toInt(),
  body('answers.*.client_uuid').optional().isString().isLength({ max: 64 }).withMessage('client_uuid 过长'),
], (req, res, next) => { const e = validationResult(req); if (!e.isEmpty()) return res.status(400).json({ code: 400, message: e.array()[0].msg }); next(); }, submit);

module.exports = router;
