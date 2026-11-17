const express = require('express');
const { body, query, validationResult } = require('express-validator');
const ctrl = require('../controllers/learningController');
const { DAILY_QUIZ_MIN, DAILY_QUIZ_MAX } = require('../utils/growth');

const router = express.Router();

function check(req, res, next) {
  const e = validationResult(req);
  if (!e.isEmpty()) return res.status(400).json({ code: 400, message: e.array()[0].msg });
  next();
}

// 画像 + 成长
router.get('/profile', ctrl.profile);
// 首页一次拉齐（画像 / 进度推测 / 对话记录 / 今日题概览）
router.get('/overview', ctrl.overview);

// 设置：每日题量自选
router.patch(
  '/settings',
  [
    body('daily_quiz_count')
      .optional()
      .isInt({ min: DAILY_QUIZ_MIN, max: DAILY_QUIZ_MAX })
      .withMessage(`每日题量需在 ${DAILY_QUIZ_MIN}-${DAILY_QUIZ_MAX} 之间`)
      .toInt(),
  ],
  check,
  ctrl.updateSettings
);

// 打卡
router.post('/checkin', ctrl.doCheckin);
// 打卡日历数据（区间制；缺省当月；跨度上限由控制器校验 62 天）
router.get(
  '/checkins',
  [
    query('from').optional().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('from 需为 YYYY-MM-DD'),
    query('to').optional().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('to 需为 YYYY-MM-DD'),
  ],
  check,
  ctrl.checkins
);

// 今日题集
router.get('/daily', ctrl.dailySet);
router.post(
  '/daily/answer',
  [
    body('question_id').isInt({ min: 1 }).withMessage('题目 ID 无效').toInt(),
    body('user_answer').isString().withMessage('作答内容必须为字符串').bail()
      .isLength({ max: 5000 }).withMessage('单题作答内容不得超过 5000 字'),
    body('used_time').optional().isInt({ min: 0, max: 86400 }).toInt(),
    body('client_uuid').optional().isString().isLength({ max: 64 }).withMessage('client_uuid 过长'),
  ],
  check,
  ctrl.answerDaily
);

// 学习对话记录 / 进度推测
router.get(
  '/timeline',
  [query('days').optional().isInt({ min: 1, max: 30 }).toInt(), query('limit').optional().isInt({ min: 1, max: 100 }).toInt()],
  check,
  ctrl.timeline
);
router.get('/progress', ctrl.progress);

module.exports = router;
