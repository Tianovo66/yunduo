// API 服务层 — 封装所有后端接口调用
import { api, apiClient } from './api';
import { readChatStream } from './chat-stream';
import type {
  Subject,
  Question,
  MistakeItem,
  SseEvent,
  AnswerResult,
  AdminOverview,
  AdminQuestionPayload,
  PreviewGradeResult,
  Chapter,
  KnowledgePoint,
  DeleteImpact,
  LearningOverview,
  LearningProfile,
  LearningProgress,
  TimelineEvent,
  DailySet,
  DailyAnswerResult,
  CheckinResult,
  SettingsUpdateResult,
  WeatherData,
  WeatherCity,
  CheckinWindow,
} from './types';

interface ApiEnvelope<T = any> {
  code: number;
  message: string;
  data?: T;
}

/**
 * 生成幂等流水号（client_uuid）。
 * 🔴 方案 A（2026-08-08 拍板）：每次作答都要带唯一流水号，
 *    后端靠 UNIQUE(user_id, question_id, client_uuid) 幂等去重。
 *    优先 crypto.randomUUID()（安全随机），降级为时间戳+随机串（兼容旧浏览器）。
 */
function genClientUuid(): string {
  const c = (globalThis as any)?.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface PaginatedPayload<T> {
  list: T[];
  total: number;
  page: number;
  size: number;
}

export interface PaginatedData<T> {
  list: T[];
  total: number;
  page: number;
  size: number;
  hasMore: boolean;
}

/** 解包 API 响应 */
async function unwrap<T>(promise: Promise<{ data: ApiEnvelope<T> }>): Promise<T> {
  const resp = await promise;
  const body = resp.data;
  if (body.code === 0 && body.data !== undefined) {
    return body.data;
  }
  throw new Error(body.message || '请求失败');
}

/** 分页查询辅助 */
async function paginatedQuery<T>(
  url: string,
  params: Record<string, any>
): Promise<PaginatedData<T>> {
  const raw = await unwrap<PaginatedPayload<T>>(api.get(url, { params }));
  return {
    list: raw.list,
    total: raw.total,
    page: raw.page,
    size: raw.size,
    hasMore: raw.page * raw.size < raw.total,
  };
}

// ============================================================
// Auth
// ============================================================

export const authService = {
  login(username: string, password: string) {
    return unwrap<Record<string, any>>(api.post('/auth/login', { username, password }));
  },
  register(username: string, password: string) {
    return unwrap<Record<string, any>>(api.post('/auth/register', { username, password }));
  },
  /**
   * 修改密码。成功后后端会：全量吊销旧会话（哨兵）+ 为当前设备换发新 token。
   * ⚠️ 调用方必须把返回的新 token 写回 apiClient（apiClient.saveAuth({ token })），
   *    否则本机下一次请求会 401。
   */
  changePassword(oldPassword: string, newPassword: string) {
    return unwrap<{ token: string; refresh_token: string }>(
      api.put('/auth/password', { old_password: oldPassword, new_password: newPassword })
    );
  },
  /** 注销账户（密码二次确认；级联清空全部数据，不可逆）。成功后调用方需 clearAuth 并跳登录页 */
  deleteAccount(password: string) {
    return unwrap<null>(api.delete('/auth/account', { data: { password } }));
  },
};

// ============================================================
// Subjects
// ============================================================

export const subjectService = {
  list() {
    return unwrap<Subject[]>(api.get('/subjects'));
  },
};

// ============================================================
// Learning —— 首页对话总览 / 每日题 / 成长体系 / 每日题量设置
// 每日题由后端从预设知识库采样生成，不调用 AI 出题模型
// ============================================================

export const learningService = {
  /** 首页一次拉齐：画像成长 + 进度推测 + 学习对话记录 + 今日题概览 */
  overview() {
    return unwrap<LearningOverview>(api.get('/learning/overview'));
  },
  /** 画像 + 成长 + 每日题量可选档位 */
  profile() {
    return unwrap<LearningProfile>(api.get('/learning/profile'));
  },
  /** 设置每日题量（今日未开答则立即生效，否则次日生效） */
  setDailyQuizCount(count: number) {
    return unwrap<SettingsUpdateResult>(
      api.patch('/learning/settings', { daily_quiz_count: count })
    );
  },
  /** 每日打卡（同日重复调用不重复加分） */
  checkin() {
    return unwrap<CheckinResult>(api.post('/learning/checkin'));
  },
  /**
   * 打卡日历窗口数据（含真实打卡 actual + 连续段推演 inferred）。
   * 日历为 6×7 网格会跨月，故用 from/to 区间（≤62 天）；缺省返回当月。
   */
  checkins(from?: string, to?: string) {
    return unwrap<CheckinWindow>(
      api.get('/learning/checkins', { params: { ...(from ? { from } : {}), ...(to ? { to } : {}) } })
    );
  },
  /** 今日题集（后端幂等生成） */
  daily() {
    return unwrap<DailySet>(api.get('/learning/daily'));
  },
  /** 每日题单题提交，判分由后端权威给出 */
  answerDaily(payload: {
    questionId: number;
    userAnswer: string;
    usedTime?: number;
    clientUuid?: string;
  }) {
    return unwrap<DailyAnswerResult>(
      api.post('/learning/daily/answer', {
        question_id: payload.questionId,
        user_answer: payload.userAnswer,
        ...(payload.usedTime !== undefined ? { used_time: payload.usedTime } : {}),
        // 🔴 方案 A：调用方未显式传流水号时自动生成，保证每次作答必带幂等键
        ...(payload.clientUuid
          ? { client_uuid: payload.clientUuid }
          : { client_uuid: genClientUuid() }),
      })
    );
  },
  /** 学习对话记录 */
  timeline(days: number = 7, limit: number = 30) {
    return unwrap<TimelineEvent[]>(api.get('/learning/timeline', { params: { days, limit } }));
  },
  /** 学习进度推测 */
  progress() {
    return unwrap<LearningProgress>(api.get('/learning/progress'));
  },
};

// ============================================================
// Questions
// ============================================================

export const questionService = {
  list(params: {
    subjectId?: number;
    chapterId?: number;
    kpId?: number;
    difficulty?: number;
    type?: string;
    keyword?: string;
    page?: number;
    size?: number;
  }) {
    const query: Record<string, any> = {
      page: params.page || 1,
      size: params.size || 20,
    };
    if (params.subjectId) query.subject_id = params.subjectId;
    if (params.chapterId) query.chapter_id = params.chapterId;
    if (params.kpId) query.kp_id = params.kpId;
    if (params.difficulty) query.difficulty = params.difficulty;
    if (params.type) query.type = params.type;
    if (params.keyword && params.keyword.trim()) query.keyword = params.keyword.trim();
    return paginatedQuery<Question>('/questions', query);
  },

  detail(id: number) {
    return unwrap<Question>(api.get(`/questions/${id}`));
  },

  /**
   * 单题作答 —— 提交给后端判分。
   * 🔴 W1-3：客户端不再持有正确答案，也不再自行比对。
   *    isCorrect / correctAnswer / explanation 全部以本接口返回为准。
   * @param clientUuid 幂等键，离线队列重发时传同一个值可避免重复计数
   */
  answer(id: number, userAnswer: string, usedTime?: number, clientUuid?: string) {
    return unwrap<AnswerResult>(api.post(`/questions/${id}/answer`, {
      user_answer: userAnswer,
      used_time: usedTime ?? 0,
      ...(clientUuid ? { client_uuid: clientUuid } : {}),
    }));
  },
};

// 注：examService 已随「模拟考试」前端功能下线删除（2026-10）。
// 后端 /exam/* 保留（测试套件与云朵 agent 依赖整卷判分链路），前端不再调用。

// ============================================================
// Weather —— 真实天气（后端代理 Open-Meteo；失败时后端降级返回 null/lastGood）
// ============================================================

export const weatherService = {
  current(lat: number, lon: number) {
    return unwrap<WeatherData | null>(
      api.get('/weather', {
        // 坐标先 round 到 2 位（≈1km）：既满足展示精度，也避免原始坐标进访问日志
        params: { lat: Number(lat.toFixed(2)), lon: Number(lon.toFixed(2)) },
      })
    );
  },
  /** 城市搜索（中文）；后端失败时返回空列表而不是报错 */
  searchCity(q: string) {
    return unwrap<{ list: WeatherCity[] }>(api.get('/weather/city', { params: { q } }));
  },
};

// ============================================================
// Feedback —— 留言反馈
// ============================================================

export const feedbackService = {
  submit(content: string, contact?: string) {
    return unwrap<{ id: number }>(
      api.post('/feedback', { content, ...(contact ? { contact } : {}) })
    );
  },
};

// ============================================================
// Mistakes
// ============================================================

export const mistakeService = {
  list(params: { kpId?: number; page?: number; size?: number }) {
    const query: Record<string, any> = {
      page: params.page || 1,
      size: params.size || 20,
    };
    if (params.kpId) query.kp_id = params.kpId;
    return paginatedQuery<MistakeItem>('/mistakes', query);
  },

  markMastered(questionId: number) {
    return unwrap<void>(api.post(`/mistakes/${questionId}/master`));
  },
};

// ============================================================
// Favorites
// ============================================================

export const favoriteService = {
  list(params: { page?: number; size?: number }) {
    return paginatedQuery<Question>('/favorites', { page: params.page || 1, size: params.size || 20 });
  },

  toggle(questionId: number) {
    return unwrap<{ favorited: boolean }>(api.post(`/favorites/${questionId}`));
  },
};

// ============================================================
// AI Chat (SSE)
// ============================================================

export interface LearningRecordsGrant {
  learningCode: string;
  expiresAt: string;
  scope: string[];
  usageLimit: number;
}
export const learningRecordsService = {
  authorize() {
    return unwrap<LearningRecordsGrant>(api.post('/ai/learning-records/grant', { consent: true }));
  },
  revoke(learningCode: string) {
    return unwrap<{ revoked: boolean }>(api.post('/ai/learning-records/revoke', { learning_code: learningCode }));
  },
};
export const personalLearningService = {
  authorize() {
    return unwrap<LearningRecordsGrant>(api.post('/ai/nuwa-learning/grant', { consent: true }));
  },
  revoke(learningCode: string) {
    return unwrap<{ revoked: boolean }>(api.post('/ai/nuwa-learning/revoke', { learning_code: learningCode }));
  },
};

export const aiService = {
  runtime() {
    return unwrap<{ provider: string; personalLearningAvailable: boolean; serviceStatus?: string; guideConfigured?: boolean; speedConfigured?: boolean }>(api.get('/ai/runtime'));
  },
  async readAttachment(file: File, signal?: AbortSignal) {
    const form = new FormData();
    form.append('file', file);
    try {
      return await unwrap<{ name: string; text: string; warning?: string; pages?: number }>(api.post('/ai/attachments', form, { signal, timeout: 180000, headers: { 'Content-Type': undefined } }));
    } catch (error) {
      const failure = error as { response?: { data?: { message?: string } }; message?: string };
      throw new Error(failure.response?.data?.message || failure.message || '附件识别失败，请重试');
    }
  },
  getUsage() {
    return unwrap<{ plan: 'free'; unit: 'tokens'; limit: number; used: number; remaining: number; resetAt: string }>(api.get('/ai/usage'));
  },
  async getHistory(questionId: number): Promise<Array<{ role: string; content: string }>> {
    try {
      const resp = await api.get('/ai/history', { params: { question_id: questionId || undefined, limit: 50 } });
      const body = resp.data;
      if (body.code === 0) return body.data?.messages || [];
      return [];
    } catch {
      return [];
    }
  },

  sendChat(questionId: number, message: string, onEvent: (event: SseEvent) => void, mode: 'speed' | 'guide' = 'speed', options: { threadId?: string; selfCheckId?: string; signal?: AbortSignal; learningConsent?: boolean; attachments?: Array<{ name: string; text: string }> } = {}): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      // SSE 用原生 fetch，绕过了 axios 的 401 自动续期拦截器。
      // access token 仅内存持有且有效期 15 分钟，长会话必然过期，因此这里自行做一次刷新重试。
      const doFetch = (token: string | null) =>
        fetch('/api/v1/ai/chat', {
          method: 'POST',
          credentials: 'include', // 携带 httpOnly refresh Cookie
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
          },
          signal: options.signal,
          body: JSON.stringify({ question_id: questionId, message, mode, thread_id: options.threadId, self_check_id: options.selfCheckId, attachments: options.attachments, learning_consent: options.learningConsent === true, reduce_motion: window.matchMedia('(prefers-reduced-motion: reduce)').matches }),
        });

      doFetch(apiClient.getToken()).then(async (resp) => {
        if (resp.status !== 401) return resp;
        // token 过期：静默换发后重试一次
        const fresh = await apiClient.forceRefreshToken();
        if (!fresh) return resp;
        return doFetch(fresh);
      }).then(async (response) => {
        if (!response.ok) {
          const errText = await response.text();
          let message = 'AI 请求失败';
          try { message = JSON.parse(errText).message || message; } catch { /* hide unstructured upstream responses */ }
          throw new Error(message);
        }

        await readChatStream(response, event => {
          if (event.type === 'usage') window.dispatchEvent(new CustomEvent('flyask-ai-usage', { detail: event }));
          onEvent(event);
        });
        resolve();
      }).catch(reject);
    }).finally(() => window.dispatchEvent(new Event('flyask-ai-finished')));
  },
};

// ============================================================
// Admin（/api/admin/*）—— 仅 role='admin' 可访问，非管理员一律 403
//
// ⚠️ 方向性约定（很容易踩）：
//    - 请求体必须是 snake_case（后端 express-validator 按蛇形字段名校验）
//    - 响应体会被 api.ts 拦截器转成 camelCase
//    因此这里统一做一次「驼峰入参 → 蛇形请求体」的下沉转换，
//    调用方全程只跟驼峰打交道。
// ============================================================

/** 把管理端题目载荷从驼峰转成后端要求的蛇形 */
function toSnakeQuestion(p: Partial<AdminQuestionPayload>): Record<string, any> {
  const out: Record<string, any> = {};
  if (p.stem !== undefined) out.stem = p.stem;
  if (p.questionType !== undefined) out.question_type = p.questionType;
  if (p.difficulty !== undefined) out.difficulty = p.difficulty;
  if (p.correctAnswer !== undefined) out.correct_answer = p.correctAnswer;
  if (p.explanation !== undefined) out.explanation = p.explanation;
  if (p.knowledgePointId !== undefined) out.knowledge_point_id = p.knowledgePointId;
  if (p.score !== undefined) out.score = p.score;
  if (p.blankCount !== undefined) out.blank_count = p.blankCount;
  if (p.scoringRubric !== undefined) out.scoring_rubric = p.scoringRubric;
  // options 的键名后端要求就是 label / content，无需转换
  if (p.options !== undefined) out.options = p.options;
  return out;
}

export const adminService = {
  /** 题型 / 难度枚举，供表单下拉渲染（与后端 constants/questionTypes.js 同源） */
  meta() {
    return unwrap<Record<string, any>>(api.get('/admin/meta'));
  },

  overview() {
    return unwrap<AdminOverview>(api.get('/admin/overview'));
  },

  listQuestions(params: {
    page?: number;
    size?: number;
    type?: string;
    difficulty?: number;
    subjectId?: number;
    chapterId?: number;
    kpId?: number;
    keyword?: string;
  }) {
    const query: Record<string, any> = { page: params.page || 1, size: params.size || 20 };
    if (params.type) query.type = params.type;
    if (params.difficulty) query.difficulty = params.difficulty;
    if (params.subjectId) query.subject_id = params.subjectId;
    if (params.chapterId) query.chapter_id = params.chapterId;
    if (params.kpId) query.kp_id = params.kpId;
    if (params.keyword && params.keyword.trim()) query.keyword = params.keyword.trim();
    return paginatedQuery<Question>('/admin/questions', query);
  },

  /** 管理端详情：带 correctAnswer / explanation / scoringRubric（未脱敏） */
  getQuestion(id: number) {
    return unwrap<Question>(api.get(`/admin/questions/${id}`));
  },

  createQuestion(payload: AdminQuestionPayload) {
    return unwrap<Question>(api.post('/admin/questions', toSnakeQuestion(payload)));
  },

  updateQuestion(id: number, payload: Partial<AdminQuestionPayload>) {
    return unwrap<Question>(api.put(`/admin/questions/${id}`, toSnakeQuestion(payload)));
  },

  /**
   * 删除题目。
   * @param confirm 不传/false 时后端返回 409 + 影响面统计（options/作答记录/错题本/收藏数），
   *                需要把影响面展示给用户二次确认后再带 confirm=true 调一次。
   *
   * 🔴 409 不是错误而是流程的一部分，因此这里必须走原始响应而非 unwrap ——
   *    axios 默认把 4xx 当异常抛出，unwrap 拿不到 body 里的影响面数据。
   */
  async deleteQuestion(id: number, confirm = false) {
    try {
      const resp = await api.delete(`/admin/questions/${id}`, {
        params: confirm ? { confirm: 'true' } : {},
        // 让 409 走正常返回路径，把影响面数据交给调用方决策
        validateStatus: (s: number) => (s >= 200 && s < 300) || s === 409,
      });
      const body: any = resp.data;
      if (resp.status === 409) {
        // 🔴 命名统一（2026-08-08）：后端影响面字段已改为
        //    { question_id, options, user_records, mistake_book, favorites }
        //    （经 camelizeKeys → questionId/options/userRecords/mistakeBook/favorites），
        //    与 DeleteImpact 完全对齐，适配层删除，直接消费。
        // ❌ 旧实现：后端曾用 records/mistakes，与前端 userRecords/mistakeBook 对不上，
        //    需要在此做键名适配（userRecords: raw.userRecords ?? raw.records ?? 0）。
        // const raw: any = body?.data ?? null;
        // const impact: DeleteImpact | null = raw
        //   ? {
        //       questionId: Number(raw.questionId ?? raw.question_id ?? id),
        //       options: Number(raw.options ?? 0),
        //       userRecords: Number(raw.userRecords ?? raw.records ?? 0),
        //       mistakeBook: Number(raw.mistakeBook ?? raw.mistakes ?? 0),
        //       favorites: Number(raw.favorites ?? 0),
        //     }
        //   : null;
        const impact: DeleteImpact | null = body?.data
          ? {
              questionId: Number(body.data.questionId ?? id),
              options: Number(body.data.options ?? 0),
              userRecords: Number(body.data.userRecords ?? 0),
              mistakeBook: Number(body.data.mistakeBook ?? 0),
              favorites: Number(body.data.favorites ?? 0),
            }
          : null;
        return { deleted: false, impact, message: body?.message || '存在关联数据，需确认后删除' };
      }
      return { deleted: true, impact: null, message: body?.message || '已删除' };
    } catch (err: any) {
      throw new Error(err?.response?.data?.message || err?.message || '删除失败');
    }
  },

  /** 批量导入，后端事务化：全成功或全回滚 */
  bulkImport(items: AdminQuestionPayload[]) {
    return unwrap<{ inserted: number; [k: string]: any }>(
      api.post('/admin/questions/bulk', { items: items.map(toSnakeQuestion) })
    );
  },

  /** 草稿判分预演（题目尚未入库） */
  previewGradeDraft(draft: Partial<AdminQuestionPayload> & { userAnswer: string }) {
    const { userAnswer, ...rest } = draft;
    return unwrap<PreviewGradeResult>(
      api.post('/admin/questions/preview-grade', { ...toSnakeQuestion(rest), user_answer: userAnswer })
    );
  },

  /** 已入库题目的判分预演 */
  previewGradeById(id: number, userAnswer: string) {
    return unwrap<PreviewGradeResult>(
      api.post(`/admin/questions/${id}/preview-grade`, { user_answer: userAnswer })
    );
  },

  // ── 分类树 CRUD ──
  createSubject(payload: { name: string; icon?: string }) {
    return unwrap<Subject>(api.post('/admin/subjects', payload));
  },
  updateSubject(id: number, payload: { name?: string; icon?: string }) {
    return unwrap<Subject>(api.put(`/admin/subjects/${id}`, payload));
  },
  deleteSubject(id: number) {
    return unwrap<any>(api.delete(`/admin/subjects/${id}`));
  },
  createChapter(payload: { subjectId: number; name: string; parentId?: number | null }) {
    return unwrap<Chapter>(api.post('/admin/chapters', {
      subject_id: payload.subjectId,
      name: payload.name,
      ...(payload.parentId != null ? { parent_id: payload.parentId } : {}),
    }));
  },
  updateChapter(id: number, payload: { name?: string; parentId?: number | null }) {
    return unwrap<Chapter>(api.put(`/admin/chapters/${id}`, {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.parentId !== undefined ? { parent_id: payload.parentId } : {}),
    }));
  },
  deleteChapter(id: number) {
    return unwrap<any>(api.delete(`/admin/chapters/${id}`));
  },
  createKnowledgePoint(payload: { chapterId: number; name: string }) {
    return unwrap<KnowledgePoint>(api.post('/admin/knowledge-points', {
      chapter_id: payload.chapterId,
      name: payload.name,
    }));
  },
  updateKnowledgePoint(id: number, payload: { name?: string; chapterId?: number }) {
    return unwrap<KnowledgePoint>(api.put(`/admin/knowledge-points/${id}`, {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.chapterId !== undefined ? { chapter_id: payload.chapterId } : {}),
    }));
  },
  deleteKnowledgePoint(id: number) {
    return unwrap<any>(api.delete(`/admin/knowledge-points/${id}`));
  },
};

// ============================================================
// Stats
// ============================================================

export const statsService = {
  mine() {
    return unwrap<Record<string, any>>(api.get('/stats/mine'));
  },
  trend(days: number = 7) {
    return unwrap<Array<{ date: string; correct: number; total: number; rate: number }>>(
      api.get('/stats/trend', { params: { days } })
    );
  },
};

// ============================================================
// Community —— 社区（学习经验 / 求助 / 笔记，发帖/被赞得积分）
// ============================================================

export interface CommunityPost {
  id: number;
  title: string;
  content: string;
  tag: string;
  likes: number;
  commentsCount: number;
  createdAt: string;
  author: string;
  likedByMe: boolean;
}

export interface CommunityComment {
  id: number;
  content: string;
  createdAt: string;
  author: string;
}

export const communityService = {
  listPosts(tag?: string, page = 1, size = 20, sort: 'new' | 'hot' = 'new') {
    return unwrap<{ list: CommunityPost[]; total: number; page: number; size: number }>(
      api.get('/community/posts', { params: { tag, page, size, sort } })
    );
  },
  createPost(payload: { title: string; content: string; tag: string }) {
    return unwrap<{ id: number; gainedPoints: number }>(
      api.post('/community/posts', { title: payload.title, content: payload.content, tag: payload.tag })
    );
  },
  getPost(id: number) {
    return unwrap<CommunityPost & { comments: CommunityComment[] }>(
      api.get(`/community/posts/${id}`)
    );
  },
  /** 删除自己的帖子（仅作者本人；级联清评论/点赞） */
  remove(id: number) {
    return unwrap<null>(api.delete(`/community/posts/${id}`));
  },
  toggleLike(id: number) {
    return unwrap<{ liked: boolean; likes: number }>(api.post(`/community/posts/${id}/like`));
  },
  addComment(id: number, content: string) {
    return unwrap<{ id: number }>(api.post(`/community/posts/${id}/comments`, { content }));
  },
};
