import { cn } from '@/lib/utils';

export type CloudExpression =
  | 'default'
  | 'thinking'
  | 'comfort'
  | 'encourage'
  | 'celebrate';
export type CloudWeather = 'sun' | 'cloudy' | 'rain' | 'thunder' | null;

interface CloudIPProps {
  expression?: CloudExpression;
  weather?: CloudWeather;
  /**
   * 成长等级形态（小云/积云/卷云/彩虹云）。
   * 传入 level 时按等级绘制专属矢量云体与表情，expression/weather 被忽略。
   */
  level?: 1 | 2 | 3 | 4;
  /** 像素尺寸（正方形） */
  size?: number;
  /** sky=天空蓝填充（浅底用）；white=白色填充（深底/彩色底用） */
  variant?: 'sky' | 'white';
  /** 是否启用轻微上下飘动动画 */
  float?: boolean;
  className?: string;
}

const INK = '#2B3A4A';
const WARM = '#FFD966';
const WARM_DARK = '#FFB300';
const SKY = '#87CEEB';
const SKY_DARK = '#5BB8E0';
const WHITE = '#FFFFFF';
const RAINBOW = ['#FF8A80', '#FFD54F', '#80DEEA']; // 彩虹红/黄/青

/** 圆眼 */
const eye = (x: number, y: number, r = 5) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${INK}"/>`;
/** 弯笑眼（开心） */
const happyEyes = (x1 = 48, x2 = 80, y = 70) =>
  `<path d="M${x1} ${y} Q${x1 + 6} ${y - 8} ${x1 + 12} ${y}" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
  `<path d="M${x2} ${y} Q${x2 + 6} ${y - 8} ${x2 + 12} ${y}" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
/** 腮红 */
const cheek = (x = 44, y = 84, rx = 8) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="5" fill="${WARM}" opacity="0.55"/>` +
  `<ellipse cx="${140 - x}" cy="${y}" rx="${rx}" ry="5" fill="${WARM}" opacity="0.55"/>`;
/** 微笑 */
const smile = (from = 58, to = 82, dip = 88) =>
  `<path d="M${from} ${dip - 2} Q${(from + to) / 2} ${dip + 4} ${to} ${dip - 2}" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
/** 大笑 */
const bigSmile = (from = 54, to = 86, dip = 90) =>
  `<path d="M${from} ${dip - 4} Q${(from + to) / 2} ${dip + 12} ${to} ${dip - 4}" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
/** 四角星点缀 */
const spark = (x: number, y: number, s = 1) =>
  `<path d="M${x} ${y - s * 5} L${x + s * 1.2} ${y - s * 1.2} L${x + s * 5} ${y} L${x + s * 1.2} ${y + s * 1.2} L${x} ${y + s * 5} L${x - s * 1.2} ${y + s * 1.2} L${x - s * 5} ${y} L${x - s * 1.2} ${y - s * 1.2} Z" fill="${WARM}"/>`;

/** 标准云（表情/天气）：单团饱满云体，脸随 expression/weather 变化 */
function buildStandardCloud(expression: CloudExpression, weather: CloudWeather, variant: 'sky' | 'white') {
  const bodyFill = variant === 'white' ? WHITE : SKY;
  let face = '';
  if (expression === 'default') {
    face = eye(54, 68) + eye(86, 68) + cheek() + smile();
  } else if (expression === 'thinking') {
    face =
      `<path d="M48 70 l6 -4 M54 70 l-6 -4" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><path d="M80 70 l6 -4 M86 70 l-6 -4" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
      cheek() +
      `<path d="M62 90 q8 4 16 0" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
  } else if (expression === 'comfort') {
    face =
      `<path d="M48 66 Q54 74 60 66" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><path d="M80 66 Q86 74 92 66" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
      `<path d="M58 92 Q70 82 82 92" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
      `<path d="M40 80 q-4 8 2 12 q4 -2 2 -8z" fill="${SKY}"/>`;
  } else if (expression === 'encourage') {
    face =
      happyEyes() +
      cheek() +
      `<path d="M56 84 Q70 100 84 84" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
      spark(104, 50, 1.1);
  } else if (expression === 'celebrate') {
    face =
      happyEyes() +
      cheek() +
      `<path d="M54 84 Q70 102 86 84" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
      `<path d="M22 70 L12 50 M118 70 L128 50" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
      spark(108, 46, 1.1) +
      spark(30, 60, 0.8);
  }

  let wx = '';
  if (weather === 'sun') {
    wx = `<g><circle cx="112" cy="34" r="11" fill="${WARM}"/><path d="M112 14v6M112 48v6M92 34h6M126 34h6M98 20l4 4M126 48l-4 4M126 20l-4 4M98 48l4 -4" stroke="${WARM_DARK}" stroke-width="3" stroke-linecap="round"/></g>`;
  } else if (weather === 'cloudy') {
    // 多云/阴：右上角一小团浅灰云（真实天气四态之一，2026-10 新增）
    wx = `<g><circle cx="96" cy="30" r="10" fill="#DCE7F1"/><circle cx="114" cy="27" r="11" fill="#DCE7F1"/><circle cx="128" cy="34" r="9" fill="#DCE7F1"/><rect x="86" y="28" width="52" height="14" rx="7" fill="#DCE7F1"/><rect x="90" y="36" width="44" height="6" rx="3" fill="#C9D8E6"/></g>`;
  } else if (weather === 'rain') {
    wx = `<g><path d="M70 6 a14 14 0 0 1 14 14 H56 a14 14 0 0 1 14 -14z" fill="${INK}"/><path d="M70 20v8" stroke="${INK}" stroke-width="3" stroke-linecap="round"/><path d="M58 116 l-3 8 M70 118 l-3 8 M82 116 l-3 8" stroke="${SKY_DARK}" stroke-width="3" stroke-linecap="round"/></g>`;
  } else if (weather === 'thunder') {
    wx = `<g><path d="M70 18 l-10 22 h12 l-8 18 22 -28 h-12 l8 -12z" fill="${WARM}" stroke="${WARM_DARK}" stroke-width="1.5" stroke-linejoin="round"/></g>`;
  }

  return (
    `<g fill="${bodyFill}">` +
    `<ellipse cx="70" cy="74" rx="46" ry="36"/>` +
    `<circle cx="40" cy="80" r="26"/>` +
    `<circle cx="102" cy="80" r="30"/>` +
    `<circle cx="70" cy="54" r="32"/>` +
    `<rect x="40" y="76" width="72" height="30" rx="15"/>` +
    `</g>` +
    face +
    wx
  );
}

/**
 * 成长四阶云体（矢量，与标准云共用同一品牌造型语言）。
 *   Lv1 小云   —— 体格最小的入门形态，简单点眼 + 浅笑
 *   Lv2 积云   —— 蓬松厚实、多一团顶鼓，圆眼微笑带腮红，右上小星
 *   Lv3 卷云   —— 横向延展的细长卷云，两端微翘，眯眯眼 + 两颗星
 *   Lv4 彩虹云 —— 最饱满云体拱在彩虹弧上，弯眼大笑 + 腮红 + 星光
 */
function buildLevelCloud(level: 1 | 2 | 3 | 4) {
  let content: string;

  if (level === 1) {
    // —— 小云：小巧入门 ——
    const body =
      `<g fill="${SKY}">` +
      `<circle cx="70" cy="56" r="21"/>` +
      `<circle cx="47" cy="74" r="17"/>` +
      `<circle cx="93" cy="74" r="19"/>` +
      `<rect x="46" y="72" width="48" height="18" rx="9"/>` +
      `</g>`;
    const face =
      eye(60, 66, 3.5) + eye(80, 66, 3.5) +
      cheek(54, 82, 5) +
      `<path d="M62 80 Q70 88 78 80" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>`;
    content = body + face;
  } else if (level === 2) {
    // —— 积云：蓬松厚实 ——
    const body =
      `<g fill="${SKY}">` +
      `<ellipse cx="70" cy="76" rx="44" ry="30"/>` +
      `<circle cx="44" cy="80" r="24"/>` +
      `<circle cx="98" cy="78" r="27"/>` +
      `<circle cx="70" cy="56" r="28"/>` +
      `<circle cx="70" cy="36" r="15"/>` +
      `<rect x="42" y="76" width="58" height="24" rx="12"/>` +
      `</g>`;
    const face =
      eye(55, 66, 5) + eye(85, 66, 5) +
      cheek(44, 82, 6) +
      smile(58, 82, 84) +
      spark(117, 28, 1.2);
    content = body + face;
  } else if (level === 3) {
    // —— 卷云：横向延展、两端微翘 ——
    const body =
      `<g fill="${SKY}">` +
      `<ellipse cx="70" cy="72" rx="23" ry="19"/>` +
      `<circle cx="45" cy="75" r="16"/>` +
      `<circle cx="95" cy="75" r="16"/>` +
      `<circle cx="24" cy="62" r="11"/>` +
      `<circle cx="118" cy="62" r="11"/>` +
      `<rect x="42" y="72" width="56" height="14" rx="7"/>` +
      `</g>`;
    const face =
      `<path d="M61 66 Q67 60 73 66" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
      `<path d="M67 66 Q73 60 79 66" fill="none" stroke="${INK}" stroke-width="3" stroke-linecap="round"/>` +
      cheek(52, 80, 5) +
      smile(63, 77, 80) +
      spark(30, 92, 0.8) +
      spark(112, 92, 0.8);
    content = body + face;
  } else {
    // —— 彩虹云：饱满云体 + 彩虹弧 + 星光 ——
    const rainbow =
      RAINBOW.map((c, i) => {
        const r = 44 - i * 7;
        return `<path d="M${70 - r} 118 A${r} ${r} 0 0 1 ${70 + r} 118" fill="none" stroke="${c}" stroke-width="6" stroke-linecap="round"/>`;
      }).join('');
    const body =
      `<g fill="${SKY}">` +
      `<ellipse cx="70" cy="74" rx="46" ry="34"/>` +
      `<circle cx="38" cy="80" r="26"/>` +
      `<circle cx="104" cy="78" r="28"/>` +
      `<circle cx="70" cy="54" r="30"/>` +
      `<circle cx="52" cy="34" r="13"/>` +
      `<circle cx="92" cy="36" r="12"/>` +
      `<rect x="42" y="78" width="58" height="22" rx="11"/>` +
      `</g>`;
    const face =
      happyEyes(56, 72, 68) +
      cheek(46, 86, 7) +
      bigSmile(56, 84, 88) +
      spark(30, 24, 1) +
      spark(112, 22, 1.2) +
      spark(16, 108, 0.8);
    content = rainbow + body + face;
  }

  return (
    `<svg viewBox="0 0 140 124" xmlns="http://www.w3.org/2000/svg" style="display:block">` +
    content +
    `</svg>`
  );
}

/**
 * 云朵 IP 组件（智能体「云朵」）。
 * 单一组件、状态驱动：通过 expression / weather / level 切换形态，
 * 改形态只改一处。自包含填充色，不依赖任何外部 CSS 类。
 */
export default function CloudIP({
  expression = 'default',
  weather = null,
  level,
  size = 80,
  variant = 'sky',
  float = false,
  className,
}: CloudIPProps) {
  const inner = level ? buildLevelCloud(level) : buildStandardCloud(expression, weather, variant);
  const svg =
    `<svg viewBox="0 0 140 124" width="${size}" height="${size}" style="display:block" xmlns="http://www.w3.org/2000/svg">` +
    inner +
    `</svg>`;

  return (
    <div
      className={cn('inline-flex', float && 'animate-bounce-slow', className)}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
