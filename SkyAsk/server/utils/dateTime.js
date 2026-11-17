/**
 * 北京时间（UTC+8）日期工具 —— 产品日界统一口径。
 *
 * 背景：库内时间戳统一以 SQLite datetime('now') 存 UTC，但「今天/昨天/连续打卡」
 * 这类日界语义必须对齐用户所在时区（中国 = UTC+8，无夏令时）。
 * 此前 stats / aiBudget 各自用 UTC 日界，与签到/每日题的本地日界错位（北京时间
 * 00:00-08:00 之间"今日"算成昨天）。现统一收口到本模块。
 *
 * 实现说明：北京时间 = UTC+8 固定偏移，直接用 Date + 8h 换算（北京无 DST，偏移恒定），
 * 与服务器 TZ 设置无关，任何部署环境结果一致。
 */

/** 返回北京时间偏移 N 天的 YYYY-MM-DD 字符串（offsetDays=0 即今天） */
function beijingDateStr(offsetDays = 0) {
  const ms = Date.now() + 8 * 3600000 + offsetDays * 86400000;
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** 今天（北京时间） */
function beijingTodayStr() {
  return beijingDateStr(0);
}

/** 昨天（北京时间） */
function beijingYesterdayStr() {
  return beijingDateStr(-1);
}

/** 北京时间当前完整时间串 YYYY-MM-DD HH:mm:ss（用于合成时间线事件等展示场景） */
function beijingNowStr() {
  const ms = Date.now() + 8 * 3600000;
  const d = new Date(ms);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/**
 * 'YYYY-MM-DD' 加减天数（纯 UTC 字符串运算，不经过本地时区的 Date 解析）。
 * 打卡日历的连续段推演需要相对任意基准日（last_checkin_date）做日期加减，
 * beijingDateStr 只能相对"现在"，故单独提供本函数。
 * 非法输入返回 null。
 */
function addDaysStr(dateStr, n) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr == null ? '' : dateStr));
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + Number(n) * 86400000;
  const d = new Date(t);
  const pad = (x) => String(x).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/**
 * 把时间值归一化为 MySQL DATETIME 可写的 UTC 字符串 'YYYY-MM-DD HH:mm:ss'。
 *
 * 🔴 SQLite→MySQL 迁移的坑：authController 历史上把 refresh token 的 expires_at
 *    用 new Date(...).toISOString() 写成 '2026-08-13T20:02:38.000Z'。
 *    SQLite 的 TEXT 列照单全收，但 MySQL DATETIME 在严格模式下遇到 'T'/'Z' 直接 1292 报错。
 *    所有写入 DATETIME 列的 JS 时间值（string | Date | number）统一经此归一化。
 * 接受：Date 对象 / 毫秒时间戳 / ISO 串 / 'YYYY-MM-DD HH:mm:ss'（原样）/ 'YYYY-MM-DD'（补 00:00:00）。
 * 返回：'YYYY-MM-DD HH:mm:ss'（UTC）；非法值返回 null（调用方决定兜底）。
 */
function toUtcSqlStr(value) {
  if (value == null || value === '') return null;
  const pad = (n) => String(n).padStart(2, '0');
  const fmt = (d) => {
    if (Number.isNaN(d.getTime())) return null;
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  };
  if (value instanceof Date) return fmt(value);
  if (typeof value === 'number') return fmt(new Date(value));
  const s = String(value).trim();
  // 已是 SQL 口径（含纯日期）：原样补全，不做时区换算
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s} 00:00:00`;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return s;
  // ISO 串等其它格式：按 UTC 解析后格式化
  const t = Date.parse(s);
  return Number.isFinite(t) ? fmt(new Date(t)) : null;
}

/** 当前 UTC 时间串 'YYYY-MM-DD HH:mm:ss'（写 DATETIME 列用，口径与 SQL 的 UTC_TIMESTAMP() 一致） */
function utcNowStr() {
  return toUtcSqlStr(new Date());
}

module.exports = { beijingDateStr, beijingTodayStr, beijingYesterdayStr, beijingNowStr, toUtcSqlStr, utcNowStr, addDaysStr };
