const express = require('express');
const { param, query, validationResult } = require('express-validator');
const { toggle, list } = require('../controllers/favoriteController');

const router = express.Router();

router.get('/', [
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('size').optional().isInt({ min: 1, max: 100 }).toInt(),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, list);

router.post('/:question_id', [
  param('question_id').isInt().withMessage('题目 ID 无效'),
], (req, res, next) => {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}, toggle);

module.exports = router;
