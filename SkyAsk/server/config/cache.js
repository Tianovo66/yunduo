/**
 * 内存缓存层
 * TTL 默认 60s，支持预热、通配失效、命中率统计。
 */
const NodeCache = require('node-cache');
const logger = require('./logger');

const cache = new NodeCache({
  stdTTL: 60,
  checkperiod: 30,
  useClones: false,
});

// 命中率统计
let hits = 0;
let misses = 0;
const METRICS_INTERVAL = 5 * 60 * 1000;

/** 同步读取，未命中调用 loader 写入 */
function cached(key, loader, ttl = 60) {
  const v = cache.get(key);
  if (v !== undefined) { hits++; return v; }
  misses++;
  const data = loader();
  if (data !== undefined && data !== null) cache.set(key, data, ttl);
  return data;
}

/** 异步版 */
async function cachedAsync(key, loader, ttl = 60) {
  const v = cache.get(key);
  if (v !== undefined) { hits++; return v; }
  misses++;
  const data = await loader();
  if (data !== undefined && data !== null) cache.set(key, data, ttl);
  return data;
}

/** 按前缀失效 */
function invalidate(prefix) {
  const keys = cache.keys().filter(k => k.startsWith(prefix));
  if (keys.length > 0) { cache.del(keys); logger.debug({ count: keys.length }, '[cache] invalidate %s', prefix); }
}

function invalidateAll() { cache.flushAll(); }

/** 预热缓存 */
function warm(key, data, ttl) { if (data !== undefined && data !== null) cache.set(key, data, ttl); }

// 每 5 分钟输出命中率
setInterval(() => {
  const total = hits + misses;
  if (total > 0) logger.debug({ hits, misses, rate: `${((hits / total) * 100).toFixed(1)}%` }, '[cache] 命中率统计');
  hits = 0; misses = 0;
}, METRICS_INTERVAL).unref?.();

module.exports = { cache, cached, cachedAsync, invalidate, invalidateAll, warm };
