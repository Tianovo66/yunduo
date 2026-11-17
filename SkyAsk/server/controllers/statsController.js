const { getUserStats, getDailyStats, getAccuracyTrend } = require('../db/queries');
const { cachedAsync } = require('../config/cache');
const { ok } = require('../config/response');
const { wrapHandlers } = require('../utils/asyncHandler');

async function mine(req, res) {
  const userId = req.user.id;
  const key = `stats:${userId}`;
  const data = await cachedAsync(key, async () => {
    const [stats, daily] = await Promise.all([getUserStats(userId), getDailyStats(userId)]);
    return { ...stats, streak: daily.streak, todayCount: daily.todayCount };
  }, 300);
  return ok(res, data);
}

async function daily(req, res) {
  const userId = req.user.id;
  const d = await getDailyStats(userId);
  return ok(res, d);
}

/** 近 N 天答题正确率趋势（默认 7 天，1-30 天） */
async function trend(req, res) {
  const userId = req.user.id;
  const days = Math.min(Math.max(parseInt(req.query.days, 10) || 7, 1), 30);
  return ok(res, await getAccuracyTrend(userId, days));
}

module.exports = wrapHandlers({ mine, daily, trend });
