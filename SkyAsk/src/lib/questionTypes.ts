/**
 * 题型常量 —— Web 端唯一定义源，与后端 server/constants/questionTypes.js 一一对应。
 *
 * 🔴 此前 TYPE_LABELS 在 QuestionListPage / MistakesPage / FavoritesPage /
 *    QuestionDetailPage 四处各写了一份，且全部只有 single/multiple/judge/fill，
 *    后端新增 essay（大题）后这四处一律显示原始英文 "essay"，
 *    筛选下拉里也选不到大题。现统一收敛到本模块。
 *
 * 新增题型时，前后端各改一处即可：
 *   后端 server/constants/questionTypes.js  +  本文件  +  Flutter question.dart
 */

export const SINGLE = 'single';
export const MULTIPLE = 'multiple';
export const JUDGE = 'judge';
export const FILL = 'fill';
export const ESSAY = 'essay';

/** 全部合法题型 */
export const ALL_TYPES = [SINGLE, MULTIPLE, JUDGE, FILL, ESSAY] as const;

export type QuestionType = (typeof ALL_TYPES)[number];

export interface TypeMeta {
  /** 中文短标签，用于列表徽标 */
  label: string;
  /** 中文全称，用于管理端下拉 */
  fullLabel: string;
  /** 是否需要 options 表配套选项 */
  hasOptions: boolean;
  /** 是否为自由文本作答（渲染输入框而非选项） */
  freeText: boolean;
  /** 缺省满分（后端 question.score 为空时的兜底） */
  defaultScore: number;
}

/** 题型元信息，字段与后端 TYPE_META 保持同名同义 */
export const TYPE_META: Record<string, TypeMeta> = {
  [SINGLE]: { label: '单选', fullLabel: '单选题', hasOptions: true, freeText: false, defaultScore: 1 },
  [MULTIPLE]: { label: '多选', fullLabel: '多选题', hasOptions: true, freeText: false, defaultScore: 2 },
  [JUDGE]: { label: '判断', fullLabel: '判断题', hasOptions: true, freeText: false, defaultScore: 1 },
  [FILL]: { label: '填空', fullLabel: '填空题', hasOptions: false, freeText: true, defaultScore: 2 },
  [ESSAY]: { label: '大题', fullLabel: '大题（简答/论述）', hasOptions: false, freeText: true, defaultScore: 5 },
};

/** 未知题型兜底，避免 UI 出现 undefined */
const UNKNOWN_META: TypeMeta = {
  label: '未知',
  fullLabel: '未知题型',
  hasOptions: false,
  freeText: true,
  defaultScore: 1,
};

export function typeMeta(t: string | undefined | null): TypeMeta {
  return (t && TYPE_META[t]) || UNKNOWN_META;
}

/** 列表徽标用短标签；未知题型回落到原始字符串，便于排查脏数据 */
export function typeLabel(t: string | undefined | null): string {
  if (t && TYPE_META[t]) return TYPE_META[t].label;
  return t || '未知';
}

export function hasOptions(t: string | undefined | null): boolean {
  return typeMeta(t).hasOptions;
}

export function isFreeText(t: string | undefined | null): boolean {
  return typeMeta(t).freeText;
}

export function isValidType(t: unknown): t is QuestionType {
  return typeof t === 'string' && (ALL_TYPES as readonly string[]).includes(t);
}

/** 供筛选下拉 / 管理端选择器直接消费 */
export const TYPE_OPTIONS = ALL_TYPES.map((v) => ({
  value: v,
  label: TYPE_META[v].label,
  fullLabel: TYPE_META[v].fullLabel,
}));
