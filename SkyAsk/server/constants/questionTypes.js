/**
 * 题型常量 —— 全系统唯一定义源
 *
 * 🔴 此前题型字符串 'single' / 'multiple' / 'judge' / 'fill' 散落在
 *    init.js 的 CHECK 约束、routes/questions.js 的 isIn 校验、
 *    config/validators.js、utils/scoring.js、前端 types.ts、Flutter question.dart
 *    共 6 处，新增题型时极易漏改（本次新增 essay 就暴露了这个问题）。
 *    现统一收敛到本模块，后端所有位置引用此常量。
 *
 * 新增题型的完整步骤（务必全部执行）：
 *   1. 在 QUESTION_TYPES 增加枚举项与元信息
 *   2. utils/scoring.js 的 normalizeAnswer / gradeAnswer 增加对应分支
 *   3. src/lib/types.ts 的 QuestionType 联合类型同步
 *   4. hangyi_quiz/lib/models/question.dart 的 QuestionType 同步
 *   5. 三端作答 UI 增加渲染分支
 */

/** 单选题：四选一，correct_answer 形如 "B" */
const SINGLE = 'single';
/** 多选题：多选多，correct_answer 形如 "ABD"（判分忽略顺序与分隔符） */
const MULTIPLE = 'multiple';
/** 判断题：正误二选一，correct_answer 为 "A"(正确) / "B"(错误) */
const JUDGE = 'judge';
/** 填空题：支持多空，correct_answer 为 JSON 数组，详见 utils/scoring.js */
const FILL = 'fill';
/** 大题（简答/论述）：关键词加权判分，correct_answer 为参考答案文本，评分标准存 scoring_rubric */
const ESSAY = 'essay';

/** 全部合法题型（数组，供 SQL CHECK / express-validator isIn 使用） */
const ALL_TYPES = [SINGLE, MULTIPLE, JUDGE, FILL, ESSAY];

/** 需要 options 表配套选项的题型 */
const TYPES_WITH_OPTIONS = [SINGLE, MULTIPLE, JUDGE];

/** 自由文本作答的题型（无选项，客户端渲染输入框） */
const TYPES_FREE_TEXT = [FILL, ESSAY];

/** 题型元信息，供管理端下拉与前端展示 */
const TYPE_META = {
  [SINGLE]: { label: '单选题', hasOptions: true, freeText: false, defaultScore: 1 },
  [MULTIPLE]: { label: '多选题', hasOptions: true, freeText: false, defaultScore: 2 },
  [JUDGE]: { label: '判断题', hasOptions: true, freeText: false, defaultScore: 1 },
  [FILL]: { label: '填空题', hasOptions: false, freeText: true, defaultScore: 2 },
  [ESSAY]: { label: '大题', hasOptions: false, freeText: true, defaultScore: 5 },
};

/** SQL CHECK 约束片段，init.js 直接拼接，避免与本文件枚举脱节 */
const SQL_TYPE_CHECK = ALL_TYPES.map((t) => `'${t}'`).join(', ');

function isValidType(t) {
  return ALL_TYPES.includes(t);
}

function hasOptions(t) {
  return TYPES_WITH_OPTIONS.includes(t);
}

function isFreeText(t) {
  return TYPES_FREE_TEXT.includes(t);
}

module.exports = {
  SINGLE,
  MULTIPLE,
  JUDGE,
  FILL,
  ESSAY,
  ALL_TYPES,
  TYPES_WITH_OPTIONS,
  TYPES_FREE_TEXT,
  TYPE_META,
  SQL_TYPE_CHECK,
  isValidType,
  hasOptions,
  isFreeText,
};
