import cloudDefault from '@/assets/cloud-ip/Keep_the_exact_same_cute_cloud_2026-07-31T16-39-33.png';
import cloudThinking from '@/assets/cloud-ip/cloud-thinking.png';
import cloudComfort from '@/assets/cloud-ip/cloud-comfort.png';
import cloudEncourage from '@/assets/cloud-ip/cloud-encourage.png';
import cloudCelebrate from '@/assets/cloud-ip/cloud-celebrate.png';
import cloudSun from '@/assets/cloud-ip/cloud-sun.png';
import cloudCloudy from '@/assets/cloud-ip/cloud-cloudy.png';
import cloudRain from '@/assets/cloud-ip/cloud-rain.png';
import cloudThunder from '@/assets/cloud-ip/cloud-thunder.png';
import cloudLevel1 from '@/assets/cloud-ip/cloud-level-1.png';
import cloudLevel2 from '@/assets/cloud-ip/cloud-level-2.png';
import cloudLevel3 from '@/assets/cloud-ip/cloud-level-3.png';
import cloudLevel4 from '@/assets/cloud-ip/cloud-level-4.png';
import cloudEmpty from '@/assets/cloud-ip/cloud-empty.png';
import cloudLogo from '@/assets/cloud-ip/cloud-logo.png';
import cloudSplash from '@/assets/cloud-ip/cloud-splash.png';
import cloudHero from '@/assets/cloud-ip/cloud-hero.png';

/**
 * 云朵 IP 静态图片资产总表。
 * 所有图片均以 `Keep_the_exact_same_cute_cloud_2026-07-31T16-39-33.png`
 * 为唯一风格基准，通过 ImageGen 图生图延展生成。
 */
export const cloudAssets = {
  /** 默认微笑云朵（即用户锁定的最终基准图） */
  default: cloudDefault,

  /** 表情系列 */
  expression: {
    default: cloudDefault,
    thinking: cloudThinking,
    comfort: cloudComfort,
    encourage: cloudEncourage,
    celebrate: cloudCelebrate,
  },

  /** 天气彩蛋系列 */
  weather: {
    sun: cloudSun,
    cloudy: cloudCloudy,
    rain: cloudRain,
    thunder: cloudThunder,
  },

  /** 成长等级：小云 / 积云 / 卷云 / 彩虹云 */
  level: {
    1: cloudLevel1,
    2: cloudLevel2,
    3: cloudLevel3,
    4: cloudLevel4,
  },

  /** 空状态插图 */
  emptyState: cloudEmpty,

  /** Logo / App Icon 底图 */
  logo: cloudLogo,

  /** 移动端 9:16 开屏 */
  splash: cloudSplash,

  /** Web Hero / Open Graph 横幅 */
  hero: cloudHero,
} as const;

export type CloudExpressionKey = keyof typeof cloudAssets.expression;
export type CloudWeatherKey = keyof typeof cloudAssets.weather;
export type CloudLevelKey = keyof typeof cloudAssets.level;
