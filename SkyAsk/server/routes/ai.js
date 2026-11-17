const express = require('express');
const { body, validationResult } = require('express-validator');
const { chat, getHistory } = require('../controllers/aiController');
const { aiLimiter } = require('../middleware/rateLimit');
const { getUsage } = require('../middleware/aiBudget');

const router = express.Router();
router.get('/knowledge/status', require('../utils/asyncHandler').asyncHandler(async (_req,res)=>{
  const kb=require('../services/localKnowledge').knowledge();await kb.refresh();res.json({code:0,data:kb.stats()});
}));
router.post('/knowledge/search', aiLimiter, require('../utils/asyncHandler').asyncHandler(async (req,res)=>{
  const {exact}=require('../services/learningEvidence');exact(req.body,['query','subject']);
  const sources=await require('../services/localKnowledge').knowledge().search(req.body.query,{subject:req.body.subject});
  res.json({code:0,data:{sources,data_source:'flyask_local_markdown',is_demo:false}});
}));
router.get('/runtime', (_req, res) => {
  const cfg = require('../config/env').nuwa;
  const local = require('../config/env').localAgent;
  if(local?.enabled)return res.json({code:0,data:{provider:'flyask_local_agent',service_status:local.apiKey&&local.endpoint?'configured':'unconfigured',personal_learning_available:true,guide_configured:Boolean(local.apiKey&&local.endpoint),speed_configured:Boolean(local.apiKey&&local.endpoint),vision_configured:Boolean(local.visionModel&&local.visionApiKey&&local.visionEndpoint)}});
  res.json({ code: 0, data: {
    provider: cfg.nativeAgentEnabled ? 'nuwa_published_agent' : 'legacy_model_gateway',
    service_status: cfg.nativeAgentEnabled && cfg.nativeMaintenance ? 'maintenance' : cfg.nativeAgentEnabled ? 'configured' : 'legacy',
    personal_learning_available: Boolean(cfg.nativeAgentEnabled && !cfg.nativeMaintenance && cfg.nativeAgentApiKey),
    guide_configured: Boolean(cfg.nativeAgentApiKey),
    speed_configured: Boolean(cfg.nativeSpeedAgentApiKey || cfg.nativeAgentApiKey),
  } });
});
const learningRecords = require('../controllers/learningRecordsController');
const nuwaLearning = require('../controllers/nuwaLearningController');
router.use('/attachments', require('./aiAttachments'));
router.get('/learning-records', learningRecords.read);
router.post('/learning-records/grant', learningRecords.grant);
router.post('/learning-records/revoke', learningRecords.revoke);
router.post('/nuwa-learning/grant', nuwaLearning.grant);
router.post('/nuwa-learning/revoke', nuwaLearning.revoke);

// 每日预算网关：超限直接拒绝（防御成本爆炸 / 注入循环）
router.get('/usage', getUsage);

router.post('/chat', [
  aiLimiter,
  // question_id 可缺省/为 0：此时为通用答疑（不绑定具体题目）
  body('question_id').optional({ values: 'null' }).isInt({ min: 0 }).withMessage('题目 ID 无效'),
  // 学习模式：speed（极速，直接给答案）| guide（学习，苏格拉底式引导）。缺省走 config.nuwa.defaultMode
  body('mode').optional().isIn(['speed', 'guide']).withMessage('学习模式无效'),
  body('learning_consent').optional().custom(value => typeof value === 'boolean').withMessage('学习记录授权必须为布尔值'),
  body('thread_id').optional().isString().matches(/^[A-Za-z0-9_-]{1,80}$/).withMessage('对话标识无效'),
  body('self_check_id').optional().isUUID(4).withMessage('自测标识无效'),
  // 🔴 硬性长度上限：阻断超长注入与上下文撑爆
  body('message').isString().bail().trim().isLength({ min: 1, max: 2000 }).withMessage('消息内容需在 1-2000 字之间'),
  body('attachments').optional().isArray({ max: 3 }).withMessage('一次最多发送3个附件'),
  body('attachments.*.name').isString().bail().isLength({ min: 1, max: 180 }).withMessage('附件名称无效'),
  body('attachments.*.text').isString().bail().trim().isLength({ min: 1, max: 6000 }).withMessage('附件正文需在1-6000字之间'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, chat);

router.get('/history', getHistory);

module.exports = router;
