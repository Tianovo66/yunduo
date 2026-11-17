/**
 * 成长体系（云朵四阶）——后端为唯一权威。
 *
 * 与前端 src/lib/growthLevels.ts 的展示名、阈值保持一致；
 * 前端只做渲染，等级/进度一律以本模块计算结果为准，避免两端算法漂移。
 *
 * 四阶：小云(Lv.1) → 积云(Lv.2) → 卷云(Lv.3) → 彩虹云(Lv.4)
 * 顶阶原型中为「雷暴云」，因与天气彩蛋「雷暴」形态重名，设计评审已改为「彩虹云」。
 */

const LEVELS = [
  { key: 'xiaoyun', name: '小云', level: 1, desc: '入门', min: 0 },
  { key: 'jiyun', name: '积云', level: 2, desc: '在阶', min: 200 },
  { key: 'juanyun', name: '卷云', level: 3, desc: '进阶', min: 600 },
  { key: 'caihongyun', name: '彩虹云', level: 4, desc: '巅峰', min: 1200 },
];

/** 积分规则（集中定义，便于后续调参与审计） */
const POINTS = {
  /** 每日打卡 */
  CHECKIN: 10,
  /** 连续打卡满 7 天额外奖励 */
  STREAK_WEEK_BONUS: 20,
  /** 单题答对 */
  ANSWER_CORRECT: 2,
  /** 单题答错（保留鼓励分，避免"怕错不答"） */
  ANSWER_WRONG: 1,
  /** 完成当日整套题 */
  DAILY_SET_DONE: 10,
  /** 社区发帖 */
  POST_CREATE: 10,
  /** 社区帖子被赞（给帖子作者） */
  POST_LIKED: 2,
};

/** 每日题量可选档位（设置 - 我的中心 - 设置） */
const DAILY_QUIZ_OPTIONS = [5, 10, 15, 20, 30, 50];
const DAILY_QUIZ_MIN = 5;
const DAILY_QUIZ_MAX = 50;
const DAILY_QUIZ_DEFAULT = 20;

/**
 * 根据积分计算等级与升级进度。
 * @param {number} rawPoints
 * @returns {{key:string,name:string,level:number,desc:string,points:number,
 *            currentMin:number,nextMin:number|null,toNext:number,progress:number,isMax:boolean}}
 */
function levelByPoints(rawPoints) {
  const points = Number.isFinite(Number(rawPoints)) ? Math.max(0, Math.floor(Number(rawPoints))) : 0;
  let idx = 0;
  for (let i = LEVELS.length - 1; i >= 0; i -= 1) {
    if (points >= LEVELS[i].min) {
      idx = i;
      break;
    }
  }
  const cur = LEVELS[idx];
  const next = LEVELS[idx + 1] || null;
  const currentMin = cur.min;
  const nextMin = next ? next.min : null;
  const span = next ? next.min - cur.min : 0;
  // 满级时进度条固定 100%，避免除零与"永远差一点"的观感
  const progress = next ? Math.min(100, Math.round(((points - currentMin) / span) * 100)) : 100;
  return {
    key: cur.key,
    name: cur.name,
    level: cur.level,
    desc: cur.desc,
    points,
    currentMin,
    nextMin,
    toNext: next ? Math.max(0, next.min - points) : 0,
    progress,
    isMax: !next,
  };
}

/** 把任意入参夹逼到合法的每日题量 */
function clampDailyQuizCount(n) {
  const v = Math.floor(Number(n));
  if (!Number.isFinite(v)) return DAILY_QUIZ_DEFAULT;
  return Math.min(DAILY_QUIZ_MAX, Math.max(DAILY_QUIZ_MIN, v));
}

module.exports = {
  LEVELS,
  POINTS,
  DAILY_QUIZ_OPTIONS,
  DAILY_QUIZ_MIN,
  DAILY_QUIZ_MAX,
  DAILY_QUIZ_DEFAULT,
  levelByPoints,
  clampDailyQuizCount,
};
