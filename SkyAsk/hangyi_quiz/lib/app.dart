import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import 'providers/auth_provider.dart';
import 'screens/ai_chat_screen.dart';
import 'screens/chat_screen.dart';
import 'screens/exam_screen.dart';
import 'screens/favorites_screen.dart';
import 'screens/growth_screen.dart';
import 'screens/home_screen.dart';
import 'screens/login_screen.dart';
import 'screens/mistake_screen.dart';
import 'screens/profile_screen.dart';
import 'screens/question_detail_screen.dart';
import 'screens/question_list_screen.dart';
import 'screens/quiz_screen.dart';
import 'screens/settings_screen.dart';
import 'services/api_service.dart';
import 'widgets/main_shell.dart';

// ============================================================
// 深色模式 Provider
// ============================================================

final themeModeProvider = StateProvider<ThemeMode>((ref) => ThemeMode.system);

GoRouter createRouter(WidgetRef ref) {
  return GoRouter(
    initialLocation: '/',
    debugLogDiagnostics: false,
    redirect: (context, state) {
      final isLoginRoute = state.matchedLocation == '/login';
      final isAuthed = ref.read(authProvider).isAuthenticated;
      if (!isAuthed && !isLoginRoute) return '/login';
      if (isAuthed && isLoginRoute) return '/';
      return null;
    },
    routes: [
      GoRoute(
        path: '/login',
        pageBuilder: (context, state) => _buildPage(const LoginScreen(), state, 'login'),
      ),
      // 方案2：底部 Tab 导航壳（首页 / 刷题 / 问答 / 成长 / 我的）
      StatefulShellRoute.indexedStack(
        builder: (context, state, navigationShell) =>
            MainShell(navigationShell: navigationShell),
        branches: [
          StatefulShellBranch(routes: [
            GoRoute(path: '/', pageBuilder: (context, state) => _buildPage(const HomeScreen(), state, 'home')),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/quiz', pageBuilder: (context, state) => _buildPage(const QuizScreen(), state, 'quiz')),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/chat', pageBuilder: (context, state) => _buildPage(const ChatScreen(), state, 'chat')),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/growth', pageBuilder: (context, state) => _buildPage(const GrowthScreen(), state, 'growth')),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/profile', pageBuilder: (context, state) => _buildPage(const ProfileScreen(), state, 'profile')),
            GoRoute(path: '/profile/settings', pageBuilder: (context, state) => _buildPage(const SettingsScreen(), state, 'settings')),
          ]),
        ],
      ),
      GoRoute(
        path: '/questions',
        pageBuilder: (context, state) {
          final extra = state.extra as Map<String, dynamic>? ?? {};
          return _buildPage(
            QuestionListScreen(
              subjectId: extra['subject_id'] as int? ?? 0,
              subjectName: extra['subject_name'] as String? ?? '题目',
            ),
            state, 'questions',
          );
        },
      ),
      GoRoute(
        path: '/questions/:id',
        pageBuilder: (context, state) {
          final id = int.tryParse(state.pathParameters['id'] ?? '') ?? 0;
          return _buildPage(QuestionDetailScreen(questionId: id), state, 'detail');
        },
      ),
      GoRoute(
        path: '/exam',
        pageBuilder: (context, state) {
          final extra = state.extra as Map<String, dynamic>? ?? {};
          return _buildPage(
            ExamScreen(subjectId: extra['subject_id'] as int? ?? 0, subjectName: extra['subject_name'] as String? ?? '考试'),
            state, 'exam',
          );
        },
      ),
      GoRoute(
        path: '/ai/:id',
        pageBuilder: (context, state) {
          final id = int.tryParse(state.pathParameters['id'] ?? '') ?? 0;
          final extra = state.extra as Map<String, dynamic>?;
          return _buildPage(
            AIChatScreen(questionId: id, questionStem: extra?['stem'] as String?, questionType: extra?['type'] as String?),
            state, 'ai',
          );
        },
      ),
    ],
    errorBuilder: (context, state) => Scaffold(
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.flight_land, size: 80, color: Colors.grey),
              const SizedBox(height: 24),
              Text(
                '页面飞走了',
                style: Theme.of(context).textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 8),
              Text(
                state.matchedLocation,
                style: const TextStyle(color: Colors.grey, fontSize: 14, fontFamily: 'monospace'),
              ),
              const SizedBox(height: 8),
              const Text('您访问的页面不存在', style: TextStyle(color: Colors.grey)),
              const SizedBox(height: 32),
              FilledButton.icon(
                onPressed: () => GoRouter.of(context).go('/'),
                icon: const Icon(Icons.home),
                label: const Text('返回首页'),
              ),
            ],
          ),
        ),
      ),
    ),
  );
}

/// 自定义页面过渡动画
CustomTransitionPage _buildPage(Widget child, GoRouterState state, String key) {
  return CustomTransitionPage(
    key: ValueKey(key),
    child: child,
    transitionsBuilder: (context, animation, secondaryAnimation, child) {
      return FadeTransition(
        opacity: CurveTween(curve: Curves.easeInOut).animate(animation),
        child: child,
      );
    },
  );
}

class HangyiApp extends ConsumerWidget {
  const HangyiApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final themeMode = ref.watch(themeModeProvider);
    // 监听会话过期事件
    final sessionMsg = ref.watch(sessionExpiredProvider);
    if (sessionMsg != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(sessionMsg), backgroundColor: Colors.red, behavior: SnackBarBehavior.floating),
          );
          ref.read(sessionExpiredProvider.notifier).state = null;
        }
      });
    }

    return MaterialApp.router(
      title: '飞问SkyAsk',
      debugShowCheckedModeBanner: false,
      themeMode: themeMode,
      theme: ThemeData(
        colorSchemeSeed: Colors.blue,
        useMaterial3: true,
        brightness: Brightness.light,
        appBarTheme: const AppBarTheme(centerTitle: true, elevation: 1),
      ),
      darkTheme: ThemeData(
        colorSchemeSeed: Colors.blue,
        useMaterial3: true,
        brightness: Brightness.dark,
        appBarTheme: const AppBarTheme(centerTitle: true, elevation: 1),
      ),
      routerConfig: createRouter(ref),
    );
  }
}
