import { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuth } from '@/lib/auth-context';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Form,
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormMessage,
} from '@/components/ui/form';
import CloudIP from '@/components/CloudIP';

const loginSchema = z.object({
  username: z.string().min(2, '用户名至少 2 个字符'),
  password: z.string().min(1, '请输入密码').max(128, '密码过长'),
});

type LoginSchema = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const { login, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const requestedPath = (location.state as { from?: string } | null)?.from;
  const afterLogin = typeof requestedPath === 'string' && requestedPath.startsWith('/') &&
    !requestedPath.startsWith('//') && !requestedPath.startsWith('/login') ? requestedPath : '/quiz';

  const [isLoginMode, setIsLoginMode] = useState(true);
  const [loading, setLoading] = useState(false);
  const [obscurePassword, setObscurePassword] = useState(true);
  const [sessionExpired] = useState(() => {
    try { return sessionStorage.getItem('session_expired') === '1'; } catch { return false; }
  });

  const form = useForm<LoginSchema>({
    resolver: zodResolver(loginSchema),
    defaultValues: { username: '', password: '' },
  });

  useEffect(() => {
    if (sessionExpired) {
      try { sessionStorage.removeItem('session_expired'); } catch { /* ignore */ }
    }
  }, [sessionExpired]);

  const onSubmit = async (values: LoginSchema) => {
    setLoading(true);
    try {
      let err: string | null;
      if (isLoginMode) {
        err = await login(values.username.trim(), values.password);
      } else {
        if (values.password.length < 15 || values.password.length > 64 || new TextEncoder().encode(values.password).length > 72) {
          form.setError('password', { message: '新密码需15-64个字符且不超过72字节，可使用长口令' });
          setLoading(false); return;
        }
        err = await register(values.username.trim(), values.password);
        if (!err) {
          setIsLoginMode(true);
          form.setError('root', { message: '注册成功，请登录' });
          setLoading(false);
          return;
        }
      }
      if (err) {
        form.setError('root', { message: err });
      } else {
        navigate(afterLogin, { replace: true });
      }
    } catch {
      form.setError('root', { message: '网络错误，请稍后重试' });
    }
    setLoading(false);
  };

  const rootError = form.formState.errors.root?.message;
  const isRegisterSuccess = rootError === '注册成功，请登录';

  return (
    <div className="min-h-screen bg-gradient-to-br from-primary-300 via-primary-400 to-primary-600 flex items-center justify-center p-6">
      <Card className="w-full max-w-sm shadow-2xl rounded-2xl border-0">
        <CardContent className="p-8">
          <div className="flex flex-col items-center mb-6">
            <div className="mb-2">
              <CloudIP expression="default" size={72} />
            </div>
            <h1 className="text-2xl font-bold text-ink mb-1">飞问FlyAsk</h1>
          </div>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="username"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>用户名</FormLabel>
                    <FormControl>
                      <Input placeholder="请输入用户名" autoComplete="username" maxLength={50} disabled={loading} {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>密码</FormLabel>
                    <FormControl>
                      <div className="relative">
                        <Input
                          type={obscurePassword ? 'password' : 'text'}
                          placeholder="请输入密码"
                          autoComplete={isLoginMode ? 'current-password' : 'new-password'}
                          maxLength={isLoginMode ? 128 : 64}
                          disabled={loading}
                          {...field}
                        />
                        <button
                          type="button"
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-ink/40 hover:text-ink/60"
                          onClick={() => setObscurePassword(!obscurePassword)}
                          tabIndex={-1}
                        >
                          {obscurePassword ? (
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L3 3m6.878 6.878L21 21" />
                            </svg>
                          ) : (
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                            </svg>
                          )}
                        </button>
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {!isLoginMode && <p className="text-xs leading-relaxed text-ink/70">免费试用，云朵按每日tokens额度使用。密码需15-64个字符，建议使用独有的长口令；目前没有短信找回，请妥善保存。</p>}

              <Button
                type="submit"
                disabled={loading}
                className="w-full h-12 text-lg bg-primary-600 hover:bg-primary-700 text-white rounded-lg"
              >
                {loading ? (
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  isLoginMode ? '登 录' : '注 册'
                )}
              </Button>

              <button
                type="button"
                className="w-full text-center text-sm text-primary-600 hover:text-primary-700"
                onClick={() => { setIsLoginMode(!isLoginMode); form.clearErrors(); }}
                disabled={loading}
              >
                {isLoginMode ? '没有账号？点击注册' : '已有账号？点击登录'}
              </button>
            </form>
          </Form>

          {sessionExpired && (
            <p className="mt-3 text-sm text-amber-600 text-center">登录已过期，请重新登录</p>
          )}

          {rootError && (
            <p className={`mt-3 text-sm text-center ${isRegisterSuccess ? 'text-green-600' : 'text-red-500'}`}>
              {rootError}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
