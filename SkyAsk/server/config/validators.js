/**
 * express-validator 校验规则集
 */
const { body, param, query } = require('express-validator');

const auth = {
  register: [
    body('username')
      .trim()
      .isLength({ min: 2, max: 50 }).withMessage('用户名长度需在 2-50 个字符之间')
      .matches(/^[a-zA-Z0-9_一-龥]+$/).withMessage('用户名仅支持字母、数字、下划线和中文'),
    body('password')
      .isLength({ min: 6, max: 128 }).withMessage('密码长度需在 6-128 个字符之间'),
  ],
  login: [
    body('username').trim().notEmpty().withMessage('用户名不能为空'),
    body('password').notEmpty().withMessage('密码不能为空'),
  ],
};

const questions = {
  list: [
    query('page').optional().isInt({ min: 1 }).toInt().withMessage('page 必须为正整数'),
    query('size').optional().isInt({ min: 1, max: 100 }).toInt().withMessage('size 需在 1-100 之间'),
    query('subject_id').optional().isInt().toInt(),
    query('chapter_id').optional().isInt().toInt(),
    query('kp_id').optional().isInt().toInt(),
    query('difficulty').optional().isInt({ min: 1, max: 5 }).toInt(),
    query('type').optional().isIn(['single', 'multiple', 'judge', 'fill']),
  ],
  detail: [
    param('id').isInt().withMessage('题目 ID 无效'),
  ],
};

const exam = {
  generate: [
    body('subject_id').isInt({ min: 1 }).withMessage('科目 ID 不能为空'),
    body('question_count').isInt({ min: 1, max: 200 }).withMessage('题目数量需在 1-200 之间'),
    body('difficulty').optional().isInt({ min: 1, max: 5 }),
  ],
  submit: [
    body('answers').isArray({ min: 1 }).withMessage('答题列表不能为空'),
    body('answers.*.question_id').isInt().withMessage('题目 ID 无效'),
    body('answers.*.user_answer').isString().withMessage('答案必须为字符串'),
  ],
};

const mistakes = {
  list: [
    query('kp_id').optional().isInt().toInt(),
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('size').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
  master: [
    param('question_id').isInt().withMessage('题目 ID 无效'),
  ],
};

const favorites = {
  toggle: [
    param('question_id').isInt().withMessage('题目 ID 无效'),
  ],
  list: [
    query('page').optional().isInt({ min: 1 }).toInt(),
    query('size').optional().isInt({ min: 1, max: 100 }).toInt(),
  ],
};

const ai = {
  chat: [
    body('question_id').isInt({ min: 1 }).withMessage('题目 ID 不能为空'),
    body('message').trim().isLength({ min: 1 }).withMessage('消息内容不能为空'),
  ],
};

const uploadImg = [];

module.exports = { auth, questions, exam, mistakes, favorites, ai, uploadImg };
