import axios, {
  AxiosInstance,
  AxiosRequestConfig,
  AxiosResponse,
  AxiosError,
  InternalAxiosRequestConfig,
} from 'axios';

/**
 * 深层蛇形→驼峰键名转换（仅转换对象键，值原样保留）。
 * 后端返回 snake_case（如 correct_answer / question_type / knowledge_point_name），
 * 前端模型为 camelCase（correctAnswer / questionType / knowledgePointName），
 * 缺这层转换会导致 question.correctAnswer 恒为 undefined —— 详情页每道题都被判错。
 */
function camelizeKeys(value: any): any {
  if (Array.isArray(value)) return value.map(camelizeKeys);
  if (
    value &&
    typeof value === 'object' &&
    !(value instanceof Date) &&
    !(value instanceof Blob) &&
    !(value instanceof File) &&
    !(value instanceof FormData)
  ) {
    const out: Record<string, any> = {};
    for (const key of Object.keys(value)) {
      const ck = key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
      out[ck] = camelizeKeys(value[key]);
    }
    return out;
  }
  return value;
}

// 统一 API 版本前缀（2026-10 迁移）：后端同时等价支持 /api 与 /api/v1，
// Web 切换到 /api/v1；APP/小程序与女娲插件可继续用 /api（别名不设退役期限，按需再议）。
const API_BASE_URL = '/api/v1';
/**
 * @deprecated 🔴 安全加固后 access token 不再落盘。
 * 仅用于清理历史遗留的 localStorage 数据，不得再写入。
 */
const TOKEN_KEY = 'auth_token';
/**
 * @deprecated 🔴 refresh token 已改由后端 httpOnly Cookie 承载，JS 不可读。
 * 仅用于清理历史遗留数据，不得再写入。
 */
const REFRESH_TOKEN_KEY = 'auth_refresh_token';
const USER_KEY = 'auth_user';

class ApiClient {
  private instance: AxiosInstance;
  /** 单飞刷新：并发 401 共享同一个 refresh 请求 */
  private refreshPromise: Promise<string | null> | null = null;
  /**
   * 🔴 access token 仅内存持有（不写 localStorage）。
   * 任何 XSS 都无法通过 localStorage 直接窃取长期凭证；
   * refresh token 则由后端以 httpOnly + SameSite=Lax Cookie 下发，JS 完全读不到。
   * 代价是刷新页面会丢失内存 token，因此启动时须调用 bootstrapSession() 静默续期。
   */
  private accessToken: string | null = null;
  /** 启动静默续期只跑一次 */
  private bootstrapPromise: Promise<boolean> | null = null;

  constructor(baseURL: string = '') {
    this.instance = axios.create({
      baseURL,
      timeout: 60000,
      // 携带 httpOnly refresh Cookie（同源部署下必需，跨域时配合后端 CORS 白名单 + credentials）
      withCredentials: true,
      headers: {
        'Content-Type': 'application/json',
      },
    });
    this.setupInterceptors();
    // 清理历史版本遗留在 localStorage 中的令牌，避免旧凭证残留成为攻击面
    this.purgeLegacyTokens();
  }

  /** 清除旧版本写入 localStorage 的 token（一次性迁移） */
  private purgeLegacyTokens() {
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
    } catch { /* ignore */ }
  }

  /**
   * 通过 httpOnly Cookie 中的 refresh token 换取新 access token（单飞去重）。
   * 不再从 localStorage 读取 refresh_token —— 请求体留空，凭证完全由 Cookie 承载。
   */
  private async refreshAccessToken(): Promise<string | null> {
    if (!this.refreshPromise) {
      this.refreshPromise = axios
        .post(`${API_BASE_URL}/auth/refresh`, {}, { withCredentials: true })
        .then((resp) => {
          const token = resp.data?.data?.token;
          if (token) {
            this.setToken(token);
            return token as string;
          }
          return null;
        })
        .catch(() => null)
        .finally(() => {
          this.refreshPromise = null;
        });
    }
    return this.refreshPromise;
  }

  /**
   * 应用启动 / 刷新页面后恢复会话：
   * 内存里的 access token 已丢失，用 httpOnly Cookie 静默换一枚新的。
   * @returns 是否成功恢复登录态
   */
  /**
   * 强制刷新 access token 并返回新值。
   * 供绕过 axios 拦截器的场景使用（如 SSE 用原生 fetch 发起的流式请求）。
   */
  async forceRefreshToken(): Promise<string | null> {
    return this.refreshAccessToken();
  }

  async bootstrapSession(): Promise<boolean> {
    if (this.accessToken) return true;
    if (!this.bootstrapPromise) {
      this.bootstrapPromise = this.refreshAccessToken()
        .then((t) => !!t)
        .finally(() => {
          this.bootstrapPromise = null;
        });
    }
    return this.bootstrapPromise;
  }

  private setupInterceptors() {
    // Request interceptor — attach JWT token
    this.instance.interceptors.request.use(
      (config: InternalAxiosRequestConfig) => {
        const token = this.getToken();
        if (token && config.headers) {
          config.headers.Authorization = `Bearer ${token}`;
        }
        return config;
      },
      (error: AxiosError) => Promise.reject(error)
    );

    // Response interceptor — snake_case→camelCase 转换 + 401 刷新
    this.instance.interceptors.response.use(
      (response: AxiosResponse) => {
        const url = response.config?.url || '';
        // 鉴权接口（登录/注册/刷新）前端按蛇形字段读取（如 refresh_token），跳过转换
        if (!url.includes('/auth/')) {
          response.data = camelizeKeys(response.data);
        }
        return response;
      },
      async (error: AxiosError) => {
        const status = error.response?.status;
        const url = error.config?.url || '';
        // 认证接口自身的 401（如登录密码错误）不触发 refresh，直接放行交给调用方
        const isAuthEndpoint =
          url.includes('/auth/login') ||
          url.includes('/auth/register') ||
          url.includes('/auth/refresh') ||
          // logout 本身返回 401 时不应再尝试刷新，否则会与吊销逻辑打架
          url.includes('/auth/logout');

        if (status === 401 && !isAuthEndpoint && !(error.config as any)?.__retried) {
          const newToken = await this.refreshAccessToken();
          if (newToken && error.config) {
            (error.config as any).__retried = true;
            error.config.headers.Authorization = `Bearer ${newToken}`;
            return this.instance.request(error.config);
          }
          // 刷新失败或无 refresh token：清除会话并回到登录页
          this.clearAuth();
          if (!window.location.hash.includes('#/login')) {
            try { sessionStorage.setItem('session_expired', '1'); } catch { /* ignore */ }
            window.location.hash = '#/login';
          }
        }

        // ❌ 旧实现：直接 `return Promise.reject(error)`。
        //    axios 的 AxiosError.message 是英文模板串 "Request failed with status code 400"，
        //    而各页面清一色写的是 `err.message || 'xxx失败'`，
        //    结果后端精心返回的中文提示（"题干需在 1-2000 字" / "无权限执行此操作" /
        //    "登录尝试过于频繁，请稍后再试"）全被吞掉，用户只看到英文报错。
        //    这里统一把响应体的 message 提上来，并挂一个扁平的 status 便于分支判断。
        const body: any = error.response?.data;
        const serverMsg =
          typeof body === 'string'
            ? body
            : body?.message || body?.error || null;
        if (serverMsg) {
          error.message = String(serverMsg);
        } else if (!error.response) {
          // 请求根本没到服务端（断网 / 后端未启动 / CORS），给一句人话
          error.message =
            error.code === 'ECONNABORTED' ? '请求超时，请稍后重试' : '网络异常，请检查后端服务是否已启动';
        }
        // 扁平化 status，调用方无需层层 optional chaining
        (error as any).status = status;
        return Promise.reject(error);
      }
    );
  }

  // Token management
  /** access token 只从内存读取 */
  getToken(): string | null {
    return this.accessToken;
  }

  /**
   * refresh token 已移入 httpOnly Cookie，JS 读不到也不应读。
   * 保留该方法只为兼容既有调用点，恒返回 null。
   */
  getRefreshToken(): string | null {
    // return localStorage.getItem(REFRESH_TOKEN_KEY);
    return null;
  }

  setToken(token: string) {
    // localStorage.setItem(TOKEN_KEY, token);
    this.accessToken = token;
  }

  getUser(): Record<string, any> | null {
    const json = localStorage.getItem(USER_KEY);
    if (!json) return null;
    try {
      return JSON.parse(json);
    } catch {
      return null;
    }
  }

  saveAuth(data: Record<string, any>) {
    // 🔴 token / refresh_token 不再落盘：
    //    access token 进内存，refresh token 由后端 Set-Cookie（httpOnly）自动管理。
    // if (data.token) localStorage.setItem(TOKEN_KEY, data.token);
    // if (data.refresh_token) localStorage.setItem(REFRESH_TOKEN_KEY, data.refresh_token);
    if (data.token) this.accessToken = data.token;
    // user 仅为展示用的非敏感资料，保留在 localStorage 以避免刷新时头像/昵称闪烁
    if (data.user) localStorage.setItem(USER_KEY, JSON.stringify(data.user));
  }

  clearAuth() {
    this.accessToken = null;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  }

  /**
   * 服务端登出：吊销 refresh/access 的 jti 并清除 httpOnly Cookie。
   * 仅清本地状态是不够的 —— 未吊销的 token 在有效期内仍可被重放。
   */
  async logout(): Promise<void> {
    try {
      await this.instance.post('/auth/logout', {});
    } catch { /* 网络失败也要清本地，避免卡在已登录态 */ }
    this.clearAuth();
  }

  async get<T = any>(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.get<T>(url, config);
  }

  async post<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.post<T>(url, data, config);
  }

  async put<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.put<T>(url, data, config);
  }

  async delete<T = any>(url: string, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.delete<T>(url, config);
  }

  async patch<T = any>(url: string, data?: any, config?: AxiosRequestConfig): Promise<AxiosResponse<T>> {
    return this.instance.patch<T>(url, data, config);
  }
}

// Singleton instance
export const apiClient = new ApiClient(API_BASE_URL);

// Thin wrappers
export const api = {
  get: <T = any>(url: string, config?: AxiosRequestConfig) =>
    apiClient.get<T>(url, config),
  post: <T = any>(url: string, data?: any, config?: AxiosRequestConfig) =>
    apiClient.post<T>(url, data, config),
  put: <T = any>(url: string, data?: any, config?: AxiosRequestConfig) =>
    apiClient.put<T>(url, data, config),
  delete: <T = any>(url: string, config?: AxiosRequestConfig) =>
    apiClient.delete<T>(url, config),
  patch: <T = any>(url: string, data?: any, config?: AxiosRequestConfig) =>
    apiClient.patch<T>(url, data, config),
};

export default ApiClient;
