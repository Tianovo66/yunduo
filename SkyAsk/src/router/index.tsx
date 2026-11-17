import { lazy, Suspense, type ReactNode } from 'react';
import { createHashRouter, Navigate } from 'react-router-dom';
import { AuthGuard } from '@/lib/auth-context';
import MainLayout from '@/components/MainLayout';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import CloudIP from '@/components/CloudIP';

const LoginPage = lazy(() => import('@/pages/LoginPage'));
const HomePage = lazy(() => import('@/pages/HomePage'));
const QuestionListPage = lazy(() => import('@/pages/QuestionListPage'));
const QuestionDetailPage = lazy(() => import('@/pages/QuestionDetailPage'));
// 注：ExamPage（模拟考试）已随该功能整体下线删除（2026-10）；后端 /exam/* 保留。
const MistakesPage = lazy(() => import('@/pages/MistakesPage'));
const FavoritesPage = lazy(() => import('@/pages/FavoritesPage'));
const AIChatPage = lazy(() => import('@/pages/AIChatPage'));
const ProfilePage = lazy(() => import('@/pages/ProfilePage'));
const SettingsPage = lazy(() => import('@/pages/SettingsPage'));
const AccountPage = lazy(() => import('@/pages/profile/AccountPage'));
const PostsPage = lazy(() => import('@/pages/profile/PostsPage'));
const FeedbackPage = lazy(() => import('@/pages/profile/FeedbackPage'));
const AboutPage = lazy(() => import('@/pages/profile/AboutPage'));
const LegalPage = lazy(() => import('@/pages/legal/LegalPage'));
const DailyQuizPage = lazy(() => import('@/pages/DailyQuizPage'));
const CloudChatPage = lazy(() => import('@/pages/CloudChatPage'));
const SelfCheckPage = lazy(() => import('@/pages/SelfCheckPage'));
const CommunityPage = lazy(() => import('@/pages/CommunityPage'));
const GrowthPage = lazy(() => import('@/pages/GrowthPage'));
const NotFound = lazy(() => import('@/pages/NotFound'));

// 管理端：单独分包，普通用户永远不会下载这几个 chunk。
// 真正的鉴权闸门在 AdminLayout 内的 GET /api/admin/meta 探测 + 后端 requireAdmin，
// 这里只做路由挂载，不做任何权限判断。
const AdminLayout = lazy(() => import('@/pages/admin/AdminLayout'));
const AdminOverviewPage = lazy(() => import('@/pages/admin/AdminOverviewPage'));
const AdminQuestionsPage = lazy(() => import('@/pages/admin/AdminQuestionsPage'));
const AdminQuestionEditPage = lazy(() => import('@/pages/admin/AdminQuestionEditPage'));
const AdminImportPage = lazy(() => import('@/pages/admin/AdminImportPage'));
const AdminTaxonomyPage = lazy(() => import('@/pages/admin/AdminTaxonomyPage'));

function Loading() {
  return (
      <div className="min-h-screen bg-mist flex items-center justify-center">
        <CloudIP expression="thinking" size={56} float />
      </div>
  );
}

function SuspenseBoundary({ children }: { children: ReactNode }) {
  return (
    <ErrorBoundary>
      <Suspense fallback={<Loading />}>
        {children}
      </Suspense>
    </ErrorBoundary>
  );
}

export const router = createHashRouter([
  { path: '/', element: <Navigate to="/chat" replace /> },
  { path: '/agent', element: <Navigate to="/chat" replace /> },
  {
    path: '/login',
    element: <SuspenseBoundary><LoginPage /></SuspenseBoundary>,
  },
  {
    element: <AuthGuard><SuspenseBoundary><MainLayout /></SuspenseBoundary></AuthGuard>,
    children: [
      { path: 'quiz', element: <SuspenseBoundary><HomePage /></SuspenseBoundary> },
      { path: 'practice', element: <SuspenseBoundary><DailyQuizPage /></SuspenseBoundary> },
      { path: 'community', element: <SuspenseBoundary><CommunityPage /></SuspenseBoundary> },
      { path: 'chat', element: <SuspenseBoundary><CloudChatPage /></SuspenseBoundary> },
      { path: 'chat/self-checks', element: <SuspenseBoundary><SelfCheckPage /></SuspenseBoundary> },
      { path: 'mistakes', element: <SuspenseBoundary><MistakesPage /></SuspenseBoundary> },
      { path: 'favorites', element: <SuspenseBoundary><FavoritesPage /></SuspenseBoundary> },
      { path: 'growth', element: <SuspenseBoundary><GrowthPage /></SuspenseBoundary> },
      { path: 'profile', element: <SuspenseBoundary><ProfilePage /></SuspenseBoundary> },
      { path: 'profile/settings', element: <SuspenseBoundary><SettingsPage /></SuspenseBoundary> },
      { path: 'profile/account', element: <SuspenseBoundary><AccountPage /></SuspenseBoundary> },
      { path: 'profile/posts', element: <SuspenseBoundary><PostsPage /></SuspenseBoundary> },
      { path: 'profile/feedback', element: <SuspenseBoundary><FeedbackPage /></SuspenseBoundary> },
      { path: 'profile/about', element: <SuspenseBoundary><AboutPage /></SuspenseBoundary> },
    ],
  },
  {
    path: '/subject/:subjectId',
    element: <AuthGuard><SuspenseBoundary><QuestionListPage /></SuspenseBoundary></AuthGuard>,
  },
  {
    path: '/questions/:id',
    element: <AuthGuard><SuspenseBoundary><QuestionDetailPage /></SuspenseBoundary></AuthGuard>,
  },
  // ── 合规文档（公开）────────────────────────────────────────
  // 🔴 隐私政策/用户协议/收集清单等属于应用市场提审材料，必须未登录可访问：
  //    因此挂在 AuthGuard 之外、不套 MainLayout，页面自带返回键。
  {
    path: '/legal/:doc',
    element: <SuspenseBoundary><LegalPage /></SuspenseBoundary>,
  },
  {
    path: '/ai/:id',
    element: <AuthGuard><SuspenseBoundary><AIChatPage /></SuspenseBoundary></AuthGuard>,
  },
  // ── 管理端 ────────────────────────────────────────────────
  // 注意：'questions/new' / 'questions/import' 为静态段，
  // React Router v6 的路由排序会让静态段优先于 'questions/:id'，
  // 因此不会被动态段抢先匹配（无需依赖书写顺序，但仍按语义顺序排列）。
  {
    path: '/admin',
    element: <AuthGuard><SuspenseBoundary><AdminLayout /></SuspenseBoundary></AuthGuard>,
    children: [
      { index: true, element: <SuspenseBoundary><AdminOverviewPage /></SuspenseBoundary> },
      { path: 'questions', element: <SuspenseBoundary><AdminQuestionsPage /></SuspenseBoundary> },
      { path: 'questions/new', element: <SuspenseBoundary><AdminQuestionEditPage /></SuspenseBoundary> },
      { path: 'questions/import', element: <SuspenseBoundary><AdminImportPage /></SuspenseBoundary> },
      { path: 'questions/:id', element: <SuspenseBoundary><AdminQuestionEditPage /></SuspenseBoundary> },
      { path: 'taxonomy', element: <SuspenseBoundary><AdminTaxonomyPage /></SuspenseBoundary> },
    ],
  },
  {
    path: '*',
    element: <SuspenseBoundary><NotFound /></SuspenseBoundary>,
  },
]);
