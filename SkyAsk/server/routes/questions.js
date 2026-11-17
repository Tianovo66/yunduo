const express = require('express');
const { body, query, param, validationResult } = require('express-validator');
const { subjects, list, detail, answer } = require('../controllers/questionController');
// 题型白名单统一取自常量模块，避免新增题型时漏改路由校验导致 400
const { ALL_TYPES } = require('../constants/questionTypes');

const router = express.Router();

router.get('/subjects', subjects);

router.get('/', [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('size').optional().isInt({ min: 1, max: 100 }).toInt(),
  query('subject_id').optional().isInt().toInt(),
  query('chapter_id').optional().isInt().toInt(),
  query('kp_id').optional().isInt().toInt(),
  query('difficulty').optional().isInt({ min: 1, max: 5 }).toInt(),
  // ❌ 旧实现：硬编码题型且漏了 essay，大题筛选一律 400
  // query('type').optional().isIn(['single', 'multiple', 'judge', 'fill']),
  query('type').optional().isIn(ALL_TYPES),
  query('keyword').optional().trim().isLength({ min: 1, max: 100 }).withMessage('搜索关键词需在 1-100 字'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, list);

router.get('/:id', [
  param('id').isInt().withMessage('题目 ID 无效'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, detail);

// W1-3 判分权威：单题作答由后端比对落库，客户端不再自行判分
router.post('/:id/answer', [
  param('id').isInt().withMessage('题目 ID 无效'),
  // ❌ 旧实现：上限 500 字，大题（essay）正常作答就会超限被拒
  // body('user_answer').isString().withMessage('user_answer 必填').bail()
  //   .isLength({ min: 1, max: 500 }).withMessage('作答内容需在 1-500 字'),
  body('user_answer').isString().withMessage('user_answer 必填').bail()
    .isLength({ min: 1, max: 5000 }).withMessage('作答内容需在 1-5000 字'),
  body('used_time').optional().isInt({ min: 0, max: 86400 }).toInt(),
  body('client_uuid').optional().isString().isLength({ max: 64 }).withMessage('client_uuid 过长'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, answer);

module.exports = router;
