/**
 * 后台题目管理路由
 * ============================================================
 * 挂载点：/api/admin（在 index.js 中已先经过 authMiddleware）
 *
 * 权限模型：
 *   authMiddleware  → 解析 JWT，填充 req.user.id
 *   requireAdmin    → 到数据库查 users.role，非 admin 一律 403
 *   两层缺一不可。JWT 里的 role 声明不可信（旧 token 会带着过期权限），
 *   因此角色一律以数据库为准。
 *
 * 校验分层：
 *   本层（express-validator）→ 只做类型/长度/范围等「格式级」校验
 *   控制器 validateQuestionPayload → 做跨字段的「语义级」校验
 *       （如：单选题答案必须恰好 1 个、答案必须是选项标签的子集、
 *             填空题答案数组长度必须与 blank_count 一致等）
 *   两层职责不重叠，避免同一规则两处维护而漂移。
 */
const express = require('express');
const { body, query, param, validationResult } = require('express-validator');
const requireAdmin = require('../middleware/requireAdmin');
const { ALL_TYPES } = require('../constants/questionTypes');
const ctrl = require('../controllers/adminQuestionController');

const router = express.Router();

/** 统一的校验结果处理器，避免每个路由重复三行样板 */
function check(req, res, next) {
  const errs = validationResult(req);
  if (!errs.isEmpty()) {
    return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  }
  next();
}

// ============================================================
// 全量鉴权：本路由下所有接口都要求 admin 角色
// ============================================================
router.use(requireAdmin);

// ============================================================
// 元数据 / 概览
// ============================================================

/** GET /api/admin/meta —— 题型与难度枚举，供前端表单渲染下拉框 */
router.get('/meta', ctrl.meta);

/** GET /api/admin/overview —— 题库总量、分布与健康检查 */
router.get('/overview', ctrl.overview);

// ============================================================
// 题目 CRUD
// ============================================================

router.get('/questions', [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('size').optional().isInt({ min: 1, max: 100 }).toInt().withMessage('每页条数需在 1-100'),
  query('type').optional().isIn(ALL_TYPES).withMessage('题型不合法'),
  query('difficulty').optional().isInt({ min: 1, max: 5 }).toInt(),
  query('subject_id').optional().isInt({ min: 1 }).toInt(),
  query('chapter_id').optional().isInt({ min: 1 }).toInt(),
  query('kp_id').optional().isInt({ min: 1 }).toInt(),
  query('keyword').optional().trim().isLength({ min: 1, max: 100 }).withMessage('关键词需在 1-100 字'),
], check, ctrl.listQuestions);

router.get('/questions/:id', [
  param('id').isInt({ min: 1 }).withMessage('题目 ID 无效'),
], check, ctrl.getQuestion);

/**
 * 题目写入的公共格式校验。
 * partial=true 时（PUT 局部更新）所有字段都变成 optional，
 * 语义级的必填判断交给控制器在「合并已有记录之后」再做，
 * 否则局部更新会被误判为缺字段。
 */
function questionBodyRules(partial) {
  const opt = (chain) => (partial ? chain.optional() : chain);
  return [
    opt(body('question_type').isIn(ALL_TYPES).withMessage('题型不合法')),
    opt(body('stem').isString().withMessage('题干必须为字符串').bail()
      .trim().isLength({ min: 1, max: 2000 }).withMessage('题干需在 1-2000 字')),
    opt(body('correct_answer').isString().withMessage('答案必须为字符串').bail()
      .isLength({ min: 1, max: 5000 }).withMessage('答案需在 1-5000 字')),
    body('explanation').optional({ nullable: true }).isString().isLength({ max: 5000 }).withMessage('解析不得超过 5000 字'),
    body('difficulty').optional().isInt({ min: 1, max: 5 }).toInt().withMessage('难度需在 1-5'),
    body('score').optional().isFloat({ min: 0, max: 100 }).toFloat().withMessage('分值需在 0-100'),
    body('blank_count').optional().isInt({ min: 0, max: 20 }).toInt().withMessage('填空数需在 0-20'),
    // questions 表通过 knowledge_point_id 单点关联分类树，
    // 不存在 subject_id / chapter_id / source 列，故不接收这些字段
    body('knowledge_point_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
    // scoring_rubric 允许对象或 JSON 字符串，结构细节由控制器校验
    body('scoring_rubric').optional({ nullable: true }),
    // options 表列名为 label / content，与数据层 replaceOptions 保持一致
    body('options').optional().isArray({ max: 10 }).withMessage('选项最多 10 个'),
    body('options.*.label').optional().isString().trim().isLength({ min: 1, max: 8 }).withMessage('选项标签需在 1-8 字'),
    body('options.*.content').optional().isString().trim().isLength({ min: 1, max: 1000 }).withMessage('选项内容需在 1-1000 字'),
  ];
}

router.post('/questions', questionBodyRules(false), check, ctrl.createQuestion);

router.put('/questions/:id', [
  param('id').isInt({ min: 1 }).withMessage('题目 ID 无效'),
  ...questionBodyRules(true),
], check, ctrl.updateQuestion);

/**
 * DELETE /api/admin/questions/:id
 * 不带 confirm 时返回 409 + 影响面统计（关联的作答记录 / 错题本 / 收藏数），
 * 带 confirm=true 才真正删除。防止误点一键清空历史数据。
 */
router.delete('/questions/:id', [
  param('id').isInt({ min: 1 }).withMessage('题目 ID 无效'),
  query('confirm').optional().isBoolean().toBoolean(),
], check, ctrl.deleteQuestion);

/** POST /api/admin/questions/bulk —— 批量导入，全成功或全回滚 */
router.post('/questions/bulk', [
  body('items').isArray({ min: 1, max: 500 }).withMessage('导入条目需在 1-500 条'),
], check, ctrl.bulkImport);

/**
 * 判分预览 —— 出题人自测。
 *
 * 模式 B（草稿预览，无需先入库）：POST /questions/preview-grade
 *   Body: { question_type, correct_answer, score?, scoring_rubric?, blank_count?, user_answer }
 * 模式 A（已入库题目）：      POST /questions/:id/preview-grade
 *   Body: { user_answer }
 *
 * ⚠️ 注册顺序要点：/questions/preview-grade 必须排在 /questions/:id/preview-grade 之前，
 *    否则字面量 "preview-grade" 会被 :id 通配吞掉。
 */
const PREVIEW_RULES = [
  body('user_answer').isString().withMessage('模拟作答必须为字符串').bail()
    .isLength({ max: 5000 }).withMessage('模拟作答不得超过 5000 字'),
];

router.post('/questions/preview-grade', PREVIEW_RULES, check, ctrl.previewGrade);

router.post('/questions/:id/preview-grade', [
  param('id').isInt({ min: 1 }).withMessage('题目 ID 无效'),
  ...PREVIEW_RULES,
], check, ctrl.previewGrade);

// ============================================================
// 科目 / 章节 / 知识点
// ============================================================

const NAME_RULE = body('name').isString().withMessage('名称必须为字符串').bail()
  .trim().isLength({ min: 1, max: 100 }).withMessage('名称需在 1-100 字');

// subjects 表实际只有 id / name / icon 三列，不接收 description / sort_order
router.post('/subjects', [
  NAME_RULE,
  body('icon').optional({ nullable: true }).isString().isLength({ max: 100 }),
], check, ctrl.createSubject);

router.put('/subjects/:id', [
  param('id').isInt({ min: 1 }).withMessage('科目 ID 无效'),
  body('name').optional().isString().trim().isLength({ min: 1, max: 100 }).withMessage('名称需在 1-100 字'),
  body('icon').optional({ nullable: true }).isString().isLength({ max: 100 }),
], check, ctrl.updateSubject);

router.delete('/subjects/:id', [
  param('id').isInt({ min: 1 }).withMessage('科目 ID 无效'),
], check, ctrl.deleteSubject);

// chapters 表实际列：id / subject_id / name / parent_id
router.post('/chapters', [
  NAME_RULE,
  body('subject_id').isInt({ min: 1 }).withMessage('所属科目不能为空').toInt(),
  body('parent_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
], check, ctrl.createChapter);

router.put('/chapters/:id', [
  param('id').isInt({ min: 1 }).withMessage('章节 ID 无效'),
  body('name').optional().isString().trim().isLength({ min: 1, max: 100 }).withMessage('名称需在 1-100 字'),
  body('parent_id').optional({ nullable: true }).isInt({ min: 1 }).toInt(),
], check, ctrl.updateChapter);

router.delete('/chapters/:id', [
  param('id').isInt({ min: 1 }).withMessage('章节 ID 无效'),
], check, ctrl.deleteChapter);

// knowledge_points 表实际列：id / chapter_id / name，不接收 description
router.post('/knowledge-points', [
  NAME_RULE,
  body('chapter_id').isInt({ min: 1 }).withMessage('所属章节不能为空').toInt(),
], check, ctrl.createKnowledgePoint);

router.put('/knowledge-points/:id', [
  param('id').isInt({ min: 1 }).withMessage('知识点 ID 无效'),
  body('name').optional().isString().trim().isLength({ min: 1, max: 100 }).withMessage('名称需在 1-100 字'),
  body('chapter_id').optional().isInt({ min: 1 }).toInt(),
], check, ctrl.updateKnowledgePoint);

router.delete('/knowledge-points/:id', [
  param('id').isInt({ min: 1 }).withMessage('知识点 ID 无效'),
], check, ctrl.deleteKnowledgePoint);

module.exports = router;
