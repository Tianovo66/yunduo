const express = require('express');
const { createSelfCheckService } = require('../utils/selfChecks');
const service = createSelfCheckService({ repo: require('../db/selfChecks'), practice: require('../utils/selfCheckPractice') });
const router = express.Router();
// This evidence belongs to the current student's JWT, never a model/service supplied user ID.
router.use((req, res, next) => {
  if (!Number.isSafeInteger(req.user?.id) || req.user.id <= 0) return res.status(401).json({ code: 401, message: '请先登录学生账号' });
  if (req.user?.service || req.authMode === 'service' || req.headers['x-skyask-service-token']) return res.status(403).json({ code: 403, message: '请使用学生账号登录后进行学习自测' });
  next();
});
const handle = fn => async (req, res, next) => {
  try { res.json({ code: 0, message: 'ok', data: await fn(req) }); }
  catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ code: error.statusCode, message: error.message });
    next(error);
  }
};
router.get('/', handle(req => service.list(req.user.id)));
router.post('/', handle(req => service.start(req.user.id, req.body)));
router.post('/:id/hint', handle(req => service.hint(req.user.id, req.params.id)));
router.post('/:id/answer', handle(req => service.submit(req.user.id, req.params.id, req.body)));
module.exports = router;
