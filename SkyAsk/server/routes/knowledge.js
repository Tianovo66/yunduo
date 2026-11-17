const express = require('express');
const { param, query, validationResult } = require('express-validator');
const { getKnowledgePoint } = require('../services/agentTools');
const { ok, fail } = require('../config/response');
const { asyncHandler } = require('../utils/asyncHandler');

const router = express.Router();

// GET /api/knowledge/:id —— 知识点讲解与关联推荐（云朵插件五）
// 注：本路由不经控制器，直接调 agentTools（MySQL 迁移后为 async），故单独包 asyncHandler
router.get(
  '/:id',
  [param('id').isInt().withMessage('知识点 ID 无效'), query('includeQuestions').optional().isIn(['true', 'false'])],
  (req, res, next) => {
    const e = validationResult(req);
    if (!e.isEmpty()) return res.status(400).json({ code: 400, message: e.array()[0].msg });
    next();
  },
  asyncHandler(async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const includeQuestions = req.query.includeQuestions !== 'false';
    const kp = await getKnowledgePoint(id, { includeQuestions });
    if (!kp) return fail(res, 404, '知识点不存在', 404);
    return ok(res, kp);
  })
);

module.exports = router;
