const express = require('express');
const { body, param, query, validationResult } = require('express-validator');
const { listPosts, createPost, getPost, removePost, toggleLike, addComment } = require('../controllers/communityController');

const router = express.Router();
router.use(require('../middleware/rateLimit').writeLimiter);

function check(req, res, next) {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}

// 帖子列表
router.get('/', [
  query('tag').optional().isIn(['求助', '笔记', '经验']).withMessage('标签无效'),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('size').optional().isInt({ min: 1, max: 50 }).toInt(),
  query('sort').optional().isIn(['new', 'hot']).withMessage('排序方式无效'),
], check, listPosts);

// 发帖
router.post('/', [
  body('title').isString().trim().isLength({ min: 1, max: 100 }).withMessage('标题需 1~100 字'),
  body('content').isString().trim().isLength({ min: 1, max: 2000 }).withMessage('正文需 1~2000 字'),
  body('tag').optional().isIn(['求助', '笔记', '经验']).withMessage('标签无效'),
], check, createPost);

// 帖子详情
router.get('/:id', [
  param('id').isInt({ min: 1 }).withMessage('帖子 ID 无效'),
], check, getPost);

// 删除自己的帖子（仅作者本人；级联清评论/点赞）
router.delete('/:id', [
  param('id').isInt({ min: 1 }).withMessage('帖子 ID 无效'),
], check, removePost);

// 点赞 / 取消点赞
router.post('/:id/like', [
  param('id').isInt({ min: 1 }).withMessage('帖子 ID 无效'),
], check, toggleLike);

// 评论
router.post('/:id/comments', [
  param('id').isInt({ min: 1 }).withMessage('帖子 ID 无效'),
  body('content').isString().trim().isLength({ min: 1, max: 1000 }).withMessage('评论需 1~1000 字'),
], check, addComment);

module.exports = router;
