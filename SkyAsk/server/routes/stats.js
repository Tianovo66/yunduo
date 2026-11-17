const express = require('express');
const { query, validationResult } = require('express-validator');
const { mine, daily, trend } = require('../controllers/statsController');
const router = express.Router();
router.get('/mine', mine);
router.get('/daily', daily);
router.get('/trend', [
  query('days').optional().isInt({ min: 1, max: 30 }).toInt(),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, trend);
module.exports = router;
