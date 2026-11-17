/**
 * 成长等级体系（云朵成长）。
 * 顶阶经设计评审由「雷暴云」改为「彩虹云」收尾，四阶递进终点为正向奖励。
 * 天气彩蛋中的「雷暴」形态与本体系同名冲突已通过改名规避。
 */
export interface GrowthLevel {
  /** 稳定 key，用于前端状态与后端积分映射 */
  key: string;
  /** 展示名 */
  name: string;
  /** 等级序号 */
  level: number;
  /** 阶段描述 */
  desc: string;
}

export const GROWTH_LEVELS: GrowthLevel[] = [
  { key: 'xiaoyun', name: '小云', level: 1, desc: '入门' },
  { key: 'jiyun', name: '积云', level: 2, desc: '在阶' },
  { key: 'juanyun', name: '卷云', level: 3, desc: '进阶' },
  { key: 'caihongyun', name: '彩虹云', level: 4, desc: '巅峰' },
];

/**
 * @deprecated 🔴 等级阈值以服务端 utils/growth.js 为唯一权威（learning profile 已返回 level），
 * 本函数为早期前端副本且当前无调用方；如需展示等级请直接消费后端返回的 level 字段。
 */
export function getLevelByPoints(points: number): GrowthLevel {
  // 阈值：0 / 200 / 600 / 1200（示例值，待产品确认）
  if (points >= 1200) return GROWTH_LEVELS[3];
  if (points >= 600) return GROWTH_LEVELS[2];
  if (points >= 200) return GROWTH_LEVELS[1];
  return GROWTH_LEVELS[0];
}

export const TOP_LEVEL = GROWTH_LEVELS[GROWTH_LEVELS.length - 1];
