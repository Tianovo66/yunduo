const express = require('express');
const { query, validationResult } = require('express-validator');
const NodeCache = require('node-cache');
const { fetchCurrentWeather, searchCity } = require('../utils/weatherClient');
const { ok } = require('../config/response');
const { asyncHandler } = require('../utils/asyncHandler');
const logger = require('../config/logger');

const router = express.Router();

function check(req, res, next) {
  const errs = validationResult(req);
  if (!errs.isEmpty()) return res.status(400).json({ code: 400, message: errs.array()[0].msg });
  next();
}

/**
 * 天气专用有界缓存。
 * 坐标键空间理论很大（0.1° 粒度也有百万级组合），共享的全局缓存无 key 上限，
 * 因此这里单独用 maxKeys 有界的 NodeCache（TTL 15 分钟，城市级精度足够）。
 */
const wCache = new NodeCache({ stdTTL: 900, maxKeys: 1000, useClones: false });

/** 上一次成功的天气（外呼失败时的降级返回；进程内存，重启即失，可接受） */
let lastGood = null;

// GET /api/weather?lat=&lon= —— 当前天气（Open-Meteo 代理）
// 语义：天气是锦上添花 —— 外呼失败不报错：有 lastGood 回 lastGood(带 stale)，否则 data=null，
//       前端据此静默隐藏/显示占位，绝不弹错、绝不挂住请求。
router.get(
  '/',
  [
    query('lat').isFloat({ min: -90, max: 90 }).withMessage('lat 非法').toFloat(),
    query('lon').isFloat({ min: -180, max: 180 }).withMessage('lon 非法').toFloat(),
  ],
  check,
  asyncHandler(async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    const key = `${lat.toFixed(1)}:${lon.toFixed(1)}`;

    const hit = wCache.get(key);
    if (hit) return ok(res, hit);

    try {
      const data = await fetchCurrentWeather(lat, lon);
      wCache.set(key, data);
      lastGood = data;
      return ok(res, data);
    } catch (e) {
      logger.warn({ err: e.message, lat: key }, '[weather] 外呼失败，降级返回');
      return ok(res, lastGood ? { ...lastGood, stale: true } : null);
    }
  })
);

// GET /api/weather/city?q=杭州 —— 城市搜索（geocoding 代理，中文）
router.get(
  '/city',
  [query('q').isString().trim().isLength({ min: 1, max: 50 }).withMessage('搜索词需 1~50 字')],
  check,
  asyncHandler(async (req, res) => {
    try {
      const list = await searchCity(req.query.q.trim());
      return ok(res, { list });
    } catch (e) {
      logger.warn({ err: e.message }, '[weather] 城市搜索失败');
      return ok(res, { list: [] });
    }
  })
);

module.exports = router;
