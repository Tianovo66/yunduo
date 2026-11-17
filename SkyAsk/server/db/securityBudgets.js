const { randomUUID } = require('crypto');
const { beijingDay, nextReset, ipKey } = require('../utils/securityPolicy');
function denied(status, message) { return Object.assign(new Error(message), { statusCode: status }); }
function createSecurityBudgets(db, config, now = Date.now) {
  const userBucket = id => `ai:user:${id}`;
  async function lockBuckets(buckets,day,create=false) {
    const sorted=[...buckets].sort((a,b)=>a[0].localeCompare(b[0]));
    if(create)await db.run('INSERT INTO security_daily_usage (bucket,usage_day,used) VALUES '+sorted.map(()=>'(?,?,0)').join(',')+' ON DUPLICATE KEY UPDATE used=used',sorted.flatMap(([bucket])=>[bucket,day]));
    // The ordered upsert and ordered locking read use the same scope order in
    // admission and settlement, retaining cross-process quota serialization.
    const rows=await db.q('SELECT bucket,used FROM security_daily_usage WHERE usage_day=? AND bucket IN ('+sorted.map(()=>'?').join(',')+') ORDER BY bucket FOR UPDATE',[day,...sorted.map(([bucket])=>bucket)]);
    return {sorted,used:new Map(rows.map(row=>[row.bucket,Number(row.used)]))};
  }
  async function increment(buckets, day, amount = 1) {
    const {sorted,used}=await lockBuckets(buckets,day,true);
    for(const [bucket,limit,message]of sorted)if((used.get(bucket)||0)+amount>limit)throw denied(429,message);
    await db.run('UPDATE security_daily_usage SET used=used+? WHERE usage_day=? AND bucket IN ('+sorted.map(()=>'?').join(',')+')',[amount,day,...sorted.map(([bucket])=>bucket)]);
  }
  async function usage(userId) {
    const stamp = now();
    const row = await db.one('SELECT used FROM security_daily_usage WHERE bucket=? AND usage_day=?', [userBucket(userId), beijingDay(stamp)]);
    const used = Number(row?.used || 0);
    return { plan: 'free', unit:'tokens', limit: config.aiDailyMax, used, remaining: Math.max(0, config.aiDailyMax-used), reset_at: nextReset(stamp), timezone: 'Asia/Shanghai', counting:'上游实际usage；缺失时保守预留估算，处理中包含预留额度' };
  }
  async function reserve(userId, ip, amount) {
    if (!Number.isSafeInteger(userId) || userId <= 0) throw denied(401, '请先登录');
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1000000) throw denied(400, '额度预留量无效');
    const stamp = now(), day = beijingDay(stamp), id = randomUUID();
    const buckets = [
      ['ai:global', config.aiGlobalDailyMax, '今日免费服务总量已达上限，请明天再试'],
      [`ai:ip:${ipKey(ip, config.jwtSecret)}`, config.aiIpDailyMax, '当前网络今日请求较多，请明天再试'],
      [userBucket(userId), config.aiDailyMax, '今日云朵免费额度已用尽，北京时间零点恢复'],
    ];
    await db.tx(async () => {
      await increment(buckets, day, amount);
      await db.run('DELETE FROM security_ai_leases WHERE expires_at <= UTC_TIMESTAMP()', []);
      const active = await db.one('SELECT COUNT(*) AS n,MAX(CASE WHEN user_id=? THEN request_id END) AS request_id FROM security_ai_leases', [userId]);
      if (Number(active.n) >= config.aiMaxConcurrent) throw denied(429, '云朵当前繁忙，请稍后再试');
      if (active.request_id) throw denied(409, '你已有一条云朵消息正在处理，请等待完成');
      await db.run('INSERT INTO security_ai_leases (user_id, request_id, expires_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL 360 SECOND))', [userId, id]);
    });
    let settlement;
    return {
      id,
      settle(success, actual = null) {
        if (!settlement) settlement = db.tx(async () => {
          // Same order as admission; refund/charge is atomic across all scopes.
          const {sorted}=await lockBuckets(buckets,day);
          const removed = await db.run('DELETE FROM security_ai_leases WHERE user_id=? AND request_id=?', [userId, id]);
          if (!removed.affectedRows) return;
          const deltas=sorted.map(([bucket])=>[bucket,(success?(actual??amount):(bucket===userBucket(userId)?0:amount))-amount]);
          await db.run('UPDATE security_daily_usage SET used=GREATEST(0,CAST(used AS SIGNED)+(CASE bucket '+deltas.map(()=> 'WHEN ? THEN ?').join(' ')+' ELSE 0 END)) WHERE usage_day=? AND bucket IN ('+sorted.map(()=>'?').join(',')+')',[...deltas.flat(),day,...sorted.map(([bucket])=>bucket)]);
          // Network/global attempts remain counted so repeated failed calls cannot exhaust provider credits.
        });
        return settlement;
      },
    };
  }
  async function registerAttempt(ip) {
    return db.tx(() => increment([
      ['register:global', config.registerGlobalDailyMax, '今日注册名额已达上限，请明天再试'],
      [`register:ip:${ipKey(ip, config.jwtSecret)}`, config.registerIpDailyMax, '当前网络今日注册尝试已达上限，请明天再试'],
    ], beijingDay(now())));
  }
  return { usage, reserve, registerAttempt };
}
let instance;
function budgets() {
  if (!instance) instance = createSecurityBudgets(require('./pool'), require('../config/env'));
  return instance;
}
module.exports = { createSecurityBudgets, budgets };
