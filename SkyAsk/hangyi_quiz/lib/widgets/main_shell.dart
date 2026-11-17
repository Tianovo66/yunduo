import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

/// 当前激活的底部 Tab 索引（供各 Tab 页面在切换到自身时刷新数据）
final currentTabIndexProvider = StateProvider<int>((ref) => 0);

/// 底部 Tab 导航壳（方案2：常驻导航，StatefulShellRoute）。
/// 包裹 首页 / 刷题 / 问答 / 成长 / 我的 5 个分支，内容由 navigationShell 渲染。
/// 与 Web 端导航对齐：首页=云朵AI对话、刷题=每日题、问答=占位、成长=四阶云体系、我的=个人中心。
class MainShell extends ConsumerWidget {
  final StatefulNavigationShell navigationShell;

  const MainShell({super.key, required this.navigationShell});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      body: navigationShell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: navigationShell.currentIndex,
        onDestinationSelected: (i) {
          // 记录激活 Tab，供页面监听刷新；重复点当前 Tab 回到该分支初始位置
          ref.read(currentTabIndexProvider.notifier).state = i;
          navigationShell.goBranch(i, initialLocation: i == navigationShell.currentIndex);
        },
        destinations: const [
          NavigationDestination(icon: Icon(Icons.home_outlined), selectedIcon: Icon(Icons.home), label: '首页'),
          NavigationDestination(icon: Icon(Icons.edit_note_outlined), selectedIcon: Icon(Icons.edit_note), label: '刷题'),
          NavigationDestination(icon: Icon(Icons.chat_bubble_outline), selectedIcon: Icon(Icons.chat_bubble), label: '问答'),
          NavigationDestination(icon: Icon(Icons.auto_awesome_outlined), selectedIcon: Icon(Icons.auto_awesome), label: '成长'),
          NavigationDestination(icon: Icon(Icons.person_outline), selectedIcon: Icon(Icons.person), label: '我的'),
        ],
      ),
    );
  }
}
