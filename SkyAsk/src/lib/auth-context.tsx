// Auth Context — 认证状态管理与会话恢复
import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { authService } from './services';
import { apiClient } from './api';
import type { User } from './types';

interface AuthState {
  user: User | null;
  token: string | null;
  loading: boolean;
}

interface AuthContextType extends AuthState {
  login: (username: string, password: string) => Promise<string | null>;
  register: (username: string, password: string) => Promise<string | null>;
  logout: () => void;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    user: null,
    token: null,
    loading: true,
  });

  // 初始化恢复会话。
  // access token 现在只存在于内存中，刷新页面必然丢失，
  // 因此不能再从 localStorage 读取，而要用 httpOnly refresh Cookie 静默换发新 token。
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const userData = apiClient.getUser();
      const restored = await apiClient.bootstrapSession();
      if (cancelled) return;
      if (restored) {
        setState({
          token: apiClient.getToken(),
          // Cookie 有效但本地缺少 user 资料时，给一个占位对象以维持登录态，
          // 具体资料由后续接口刷新填充
          user: (userData as unknown as User) ?? ({} as User),
          loading: false,
        });
      } else {
        // Cookie 失效或不存在：清掉可能残留的 user 缓存，回到未登录态
        apiClient.clearAuth();
        setState({ user: null, token: null, loading: false });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const login = useCallback(async (username: string, password: string): Promise<string | null> => {
    try {
      const data = await authService.login(username, password);
      apiClient.saveAuth(data);
      setState({
        user: data.user as unknown as User,
        token: data.token as string,
        loading: false,
      });
      return null;
    } catch (err: any) {
      return err.message || '登录失败';
    }
  }, []);

  const register = useCallback(async (username: string, password: string): Promise<string | null> => {
    try {
      await authService.register(username, password);
      return null;
    } catch (err: any) {
      return err.message || '注册失败';
    }
  }, []);

  const logout = useCallback(() => {
    // 先本地置为未登录，保证 UI 立即响应；
    // 同时向后端发起吊销（写 jti 黑名单 + 清 Cookie），避免 token 在有效期内被重放。
    setState({ user: null, token: null, loading: false });
    // apiClient.clearAuth();
    void apiClient.logout();
  }, []);

  return (
    <AuthContext.Provider
      value={{
        ...state,
        login,
        register,
        logout,
        isAuthenticated: !!(state.token && state.user),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

/** 路由守卫 — 未登录重定向到 /login */
export function AuthGuard({ children }: { children: ReactNode }) {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-mist">
        <div className="w-8 h-8 border-2 border-primary-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }
  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  return <>{children}</>;
}
