const crypto = require('crypto');
function positiveInt(value, fallback, max = 1000000) {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) throw new Error('安全额度配置必须为范围内的正整数');
  return n;
}
function ipKey(ip, secret) {
  let normalized = String(ip || 'unknown').replace(/^::ffff:/, '').toLowerCase();
  if (normalized.includes(':')) {
    try {
      normalized = new URL(`http://[${normalized}]/`).hostname.slice(1, -1);
      const [head, tail = ''] = normalized.split('::');
      const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
      const segments = normalized.includes('::') ? [...left, ...Array(8-left.length-right.length).fill('0'), ...right] : left;
      normalized = segments.slice(0, 4).map(s => parseInt(s || '0', 16).toString(16)).join(':') + '::/64';
    } catch { normalized = 'invalid-ip'; }
  }
  return crypto.createHmac('sha256', secret).update(normalized).digest('hex').slice(0, 40);
}
function beijingDay(now = Date.now()) { return new Date(now + 8 * 3600000).toISOString().slice(0, 10); }
function nextReset(now = Date.now()) { return new Date(Date.parse(`${beijingDay(now)}T00:00:00+08:00`) + 86400000).toISOString(); }
module.exports = { positiveInt, ipKey, beijingDay, nextReset };
