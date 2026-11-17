// ============================================================
// 数据模型类型定义（对应 Flutter 端模型）
//
// 🔴 字段命名约定：后端返回 snake_case，api.ts 的 camelizeKeys 拦截器
//    统一转成 camelCase，因此这里全部按 camelCase 声明。
//    /auth/* 接口不做转换（见 api.ts），所以登录返回体仍是蛇形。
// ============================================================

// 题型联合类型收敛到 questionTypes.ts，这里 re-export 保持既有 import 路径可用
export type { QuestionType } from './questionTypes';
import type { QuestionType } from './questionTypes';

export interface User {
  id: number;
  username: string;
  /** 角色：'user' | 'admin'。仅 admin 可访问 /api/admin/* */
  role?: string;
  createdAt?: string;
}

export interface Option {
  id: number;
  questionId: number;
  label: string;
  content: string;
}

export interface Question {
  id: number;
  stem: string;
  /** 题型。❌ 旧实现为裸 string，拼错也不报错；现收敛为联合类型 */
  questionType: QuestionType | string;
  difficulty: number;
  correctAnswer?: string;
  explanation?: string;
  knowledgePointId?: number;
  knowledgePointName?: string;
  createdAt?: string;
  options: Option[];
  /**
   * 题目满分。后端 questions.score 列（REAL），为空时按 TYPE_META.defaultScore 兜底。
   * 填空题按答对空位比例给分、大题按关键词命中权重给分，故实得分可为小数。
   */
  score?: number | null;
  /**
   * 填空题空位数。用于 UI 渲染 N 个输入框；
   * 为空/0/1 时按单空处理（提交纯字符串），>1 时提交 JSON 数组字符串。
   */
  blankCount?: number | null;
  /**
   * 🔴 大题评分关键词（answer-bearing 数据，等同答案小抄）。
   *    C 端接口已在 stripAnswer 里剔除，此字段**只会**出现在 /api/admin/* 响应中。
   *    作答页面若读到非 undefined，说明后端出现了泄露回归，应视为缺陷。
   */
  scoringRubric?: string | null;
  /** 当前用户是否已收藏（题目详情接口返回） */
  favorited?: boolean;
  /**
   * 当前用户是否已作答过本题（题目详情 / 收藏列表接口返回）。
   * 🔴 W1-3：未作答时后端不再下发 correctAnswer / explanation，
   *    因此 answered === false 时这两个字段必然为 undefined，
   *    UI 不得再依赖它们做判分或答案展示。
   */
  answered?: boolean;
  /** 上次作答内容，用于还原选择态 */
  lastAnswer?: string | null;
  /** 上次作答是否正确 */
  lastIsCorrect?: boolean | null;
}

/** 填空题逐空判分明细（gradeAnswer 的 detail.blanks） */
export interface FillBlankDetail {
  index: number;
  userAnswer: string;
  correct: boolean;
}

/** 填空题判分明细 */
export interface FillGradeDetail {
  blanks: FillBlankDetail[];
  totalBlanks: number;
  hitBlanks: number;
}

/** 大题判分明细（关键词加权命中制） */
export interface EssayGradeDetail {
  matched: string[];
  missed: string[];
  hitWeight?: number;
  totalWeight?: number;
  passRatio: number;
  /** 无 rubric / 未作答等特殊情形的说明文案 */
  message?: string;
}

export type GradeDetail = FillGradeDetail | EssayGradeDetail | null;

/** 类型守卫：区分填空明细与大题明细
 *
 *  入参放宽到 `GradeDetail | undefined`：所有承载 detail 的结构（PreviewGradeResult /
 *  SubmitResult / ExamAnswerResult）都声明为可选属性 `detail?: GradeDetail`，
 *  读出来的实际类型是 `FillGradeDetail | EssayGradeDetail | null | undefined`。
 *  守卫内部本来就有 `!!d` 运行时判空，把 undefined 纳入签名即可，
 *  避免每个调用点写 `preview.detail!` 这种把空值断言掉的假安全写法。
 */
// ❌ 旧实现（签名不含 undefined，调用点报 TS2345）
// export function isFillDetail(d: GradeDetail): d is FillGradeDetail {
//   return !!d && Array.isArray((d as FillGradeDetail).blanks);
// }
// export function isEssayDetail(d: GradeDetail): d is EssayGradeDetail {
//   return !!d && Array.isArray((d as EssayGradeDetail).matched);
// }
export function isFillDetail(d: GradeDetail | undefined): d is FillGradeDetail {
  return !!d && Array.isArray((d as FillGradeDetail).blanks);
}
export function isEssayDetail(d: GradeDetail | undefined): d is EssayGradeDetail {
  return !!d && Array.isArray((d as EssayGradeDetail).matched);
}

/**
 * 单题作答的后端判分结果（POST /questions/:id/answer）。
 * 🔴 isCorrect 是全系统唯一判分依据，客户端不得自行比对答案。
 *
 * ❌ 旧实现只有 4 个字段，填空的部分得分、大题的关键词命中、
 *    以及"需人工复核"状态在端上完全不可见 —— 大题一律被渲染成"回答错误"。
 */
export interface AnswerResult {
  questionId: number;
  isCorrect: boolean;
  correctAnswer: string;
  explanation: string;
  /** 得分比例 0~1（填空=答对空位占比，大题=命中权重占比） */
  ratio?: number;
  /** 实得分 = ratio × maxScore，保留两位小数 */
  score?: number;
  /** 题目满分 */
  maxScore?: number;
  /** 是否建议人工复核。为 true 时 isCorrect 不可信，UI 须显示"待人工评阅" */
  needsManualReview?: boolean;
  /** 题型相关明细 */
  detail?: GradeDetail;
}

export interface MistakeItem {
  mistakeId: number;
  wrongCount: number;
  lastWrongTime: string;
  mastered: boolean;
  /** 展平在顶层的 question 字段 */
  question: Question;
  // question 的字段也直接展平
  id: number;
  stem: string;
  questionType: QuestionType | string;
  difficulty: number;
  correctAnswer?: string;
  explanation?: string;
  knowledgePointId?: number;
  knowledgePointName?: string;
  options: Option[];
  /** 与 Question 对齐，便于错题复盘页直接渲染填空/大题 */
  score?: number | null;
  blankCount?: number | null;
}

export interface Subject {
  id: number;
  name: string;
  icon?: string;
  chapters: Chapter[];
}

export interface Chapter {
  id: number;
  subjectId: number;
  name: string;
  parentId?: number;
  children: Chapter[];
  knowledgePoints: KnowledgePoint[];
}

export interface KnowledgePoint {
  id: number;
  chapterId: number;
  name: string;
}

export interface AIMessage {
  role: string;
  content: string;
  createdAt?: string;
}

export interface ChatSession {
  sessionKey: string;
  messages: AIMessage[];
}

export interface SseEvent {
  state?: 'running' | 'done' | 'error';
  detail?: string;
  sources?: string[];
  at?: number;
  stage?: string;
  tool?: string;
  type: string;
  tokens?: number;
  source?: 'provider' | 'conservative_estimate';
  contextTrimmed?: boolean;
  content?: string;
  sessionKey?: string;
  fullContent?: string;
  message?: string;
}

export interface ApiResponse<T = any> {
  code: number;
  message: string;
  data?: T;
  success: boolean;
}

export interface PaginatedData<T = any> {
  list: T[];
  total: number;
  page: number;
  size: number;
  hasMore: boolean;
}

// 注：ExamDetail / ExamResult / ExamState 已随「模拟考试」前端功能下线删除
// （2026-10）。后端 /exam/* 接口保留（测试与云朵 agent 依赖），前端不再消费。

/** 当前天气（GET /weather 响应；后端代理 Open-Meteo） */
export interface WeatherData {
  temp: number;
  code: number;
  /** CloudIP 的四态天气：sun 晴 / cloudy 阴云 / rain 雨雪 / thunder 雷暴 */
  category: 'sun' | 'cloudy' | 'rain' | 'thunder';
  text: string;
  /** true = 外呼失败时返回的上一次成功数据（前端静默使用即可） */
  stale?: boolean;
}

/** 城市搜索结果（GET /weather/city） */
export interface WeatherCity {
  name: string;
  region: string;
  lat: number;
  lon: number;
}

/** 打卡日历窗口数据（GET /learning/checkins?from&to） */
export interface CheckinWindow {
  /** 服务端认定的"今天"（北京时间）——前端不要用设备时钟点格子 */
  today: string;
  from: string;
  to: string;
  /** 真实打卡日期（2026-10 上线后逐日存表） */
  actual: string[];
  /** 由 last_checkin_date + streak 精确推演的当前连续段（旧系统无逐日记录，只有这段可还原） */
  inferred: string[];
  /** 权威连续打卡天数（跨月） */
  streak: number;
  checkedInToday: boolean;
  /** actual 明细的最早日期；更早从未记录过（前端据此诚实标注） */
  historyStartsAt: string | null;
}

export interface UserStats {
  todayCount: number;
  streak: number;
  today?: number;
  week?: number;
  total?: number;
}

// ============================================================
// 管理端（/api/admin/*）—— 仅 role='admin' 可访问
//
// ⚠️ 这里的 Question 会带 correctAnswer / explanation / scoringRubric，
//    与 C 端脱敏后的 Question 是同一个 TS 类型但不同的下发口径。
//    管理端组件严禁复用到作答流程中。
// ============================================================

/** 管理端题目写入载荷（POST/PUT /admin/questions） */
export interface AdminQuestionPayload {
  stem: string;
  questionType: QuestionType | string;
  difficulty?: number;
  /**
   * 标准答案。语义按题型区分：
   *  - single/judge：单个 label，如 "B"
   *  - multiple：label 串，如 "ABD"（判分忽略顺序与分隔符）
   *  - fill：JSON 数组字符串，如 '[["伯努利"],["升力","举力"]]'
   *  - essay：参考答案全文（真正的评分依据在 scoringRubric）
   */
  correctAnswer: string;
  explanation?: string;
  knowledgePointId?: number | null;
  /** 满分，留空则按题型 defaultScore */
  score?: number | null;
  /** 填空空位数，留空则由后端从 correctAnswer 推导 */
  blankCount?: number | null;
  /** 大题评分标准 JSON 字符串，见 server/utils/scoring.js parseRubric */
  scoringRubric?: string | null;
  /** 选项。仅 single/multiple/judge 需要；字段名必须是 label/content */
  options?: Array<{ label: string; content: string }>;
}

/** 管理端概览（GET /admin/overview） */
export interface AdminOverview {
  totals: {
    questions: number;
    options: number;
    subjects: number;
    chapters: number;
    knowledgePoints: number;
    users: number;
    [k: string]: number;
  };
  byType: Array<{ questionType: string; count: number }>;
  byDifficulty: Array<{ difficulty: number; count: number }>;
  /** 数据体检：缺选项 / 大题缺评分标准 / 无归属知识点 / 空答案 */
  health: {
    missingOptions: number;
    essayWithoutRubric: number;
    orphanQuestions: number;
    emptyAnswer: number;
    [k: string]: number;
  };
}

/** 删除影响面（DELETE /admin/questions/:id 未带 confirm 时返回 409 + 该结构） */
export interface DeleteImpact {
  questionId: number;
  options: number;
  userRecords: number;
  mistakeBook: number;
  favorites: number;
  [k: string]: number;
}

/** 判分预演结果（/admin/questions/preview-grade） */
export interface PreviewGradeResult {
  isCorrect: boolean;
  ratio: number;
  score: number;
  maxScore: number;
  needsManualReview: boolean;
  detail?: GradeDetail;
}

// ============================================================
// 学习域（首页对话总览 / 每日题 / 成长体系）
// 对应后端 /api/learning/*，响应经拦截器已转为 camelCase
// ============================================================

/** 云朵成长快照（等级由后端按积分推导，前端只渲染） */
export interface GrowthSnapshot {
  key: string;
  name: string;
  level: number;
  desc: string;
  points: number;
  currentMin: number;
  nextMin: number | null;
  /** 距下一阶还差多少积分 */
  toNext: number;
  /** 当前阶内进度 0~100 */
  progress: number;
  isMax: boolean;
  streak: number;
  lastCheckinDate: string | null;
  checkedInToday: boolean;
}

/** 学习画像 */
export interface LearningProfile {
  userId: number;
  grade: string | null;
  semester: string | null;
  currentChapterId: number | null;
  /** 每日题量（学生在「我的中心 - 设置」里自选） */
  dailyQuizCount: number;
  growth: GrowthSnapshot;
  options?: {
    dailyQuizOptions: number[];
    dailyQuizMin: number;
    dailyQuizMax: number;
  };
}

/** 进度推测的单路信号 */
export interface ProgressSignal {
  key: 'chapter' | 'quiz' | 'task' | 'chat' | string;
  label: string;
  /** 0~100 */
  value: number;
  detail: string;
}

/** 学习进度推测 */
export interface LearningProgress {
  /** 综合进度 0~100 */
  overall: number;
  stage: string;
  currentChapter: { id: number; name: string } | null;
  /** 今日正确率，未作答时为 null */
  accuracy: number | null;
  signals: ProgressSignal[];
  suggestion: string;
}

/** 学习时间线气泡（用户 ↔ 云朵） */
export interface TimelineEvent {
  id: string;
  role: 'user' | 'agent';
  kind: 'chat' | 'quiz' | 'chapter' | 'checkin' | 'welcome' | string;
  content: string;
  /** 本地时间，格式 YYYY-MM-DD HH:mm:ss */
  at: string;
}

/** 每日题集中的一道题（未作答时后端不下发答案） */
export interface DailyQuestion {
  questionId: number;
  seq: number;
  stem: string;
  questionType: QuestionType | string;
  difficulty: number;
  blankCount?: number | null;
  score?: number | null;
  knowledgePointId?: number | null;
  knowledgePointName?: string | null;
  chapterName?: string | null;
  options: Option[];
  answered: boolean;
  studentAnswer: string | null;
  isCorrect: boolean | null;
  /** 提交后由后端下发（未作答时为 undefined，遵循反作弊） */
  correctAnswer?: string | null;
  /** 提交后由后端下发（仅本会话内回显；重新进入页面不持久化） */
  explanation?: string | null;
}

/** 今日题集 */
export interface DailySet {
  date: string;
  total: number;
  answered: number;
  correct: number;
  finished: boolean;
  generatedBy: string;
  questions: DailyQuestion[];
}

/** 首页一次拉齐的总览数据 */
export interface LearningOverview {
  profile: LearningProfile;
  progress: LearningProgress;
  timeline: TimelineEvent[];
  daily: {
    date: string;
    total: number;
    answered: number;
    correct: number;
    finished: boolean;
  };
}

/** 每日题单题提交结果 */
export interface DailyAnswerResult extends AnswerResult {
  gainedPoints: number;
  setFinished: boolean;
  /**
   * 🔴 是否为当日首次作答（2026-08-08 幽灵作答防护）。
   * 重复提交 / 「再练一遍」重答为 false：后端不覆盖官方答案、不新增记录、不刷积分，
   * 前端据此不推进官方进度计数（本地练习进度仍按 +1 走）。
   */
  firstTime: boolean;
  growth: GrowthSnapshot;
}

/** 打卡结果 */
export interface CheckinResult {
  alreadyCheckedIn: boolean;
  streak: number;
  gained: number;
  growth: GrowthSnapshot;
  message: string;
}

/** 设置更新结果 */
export interface SettingsUpdateResult extends LearningProfile {
  /** 新题量是否已对今日生效；今日已开答时为 false，次日生效 */
  appliedToday: boolean;
  message: string;
}
