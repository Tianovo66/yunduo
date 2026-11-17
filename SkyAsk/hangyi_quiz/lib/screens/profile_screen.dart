import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/learning.dart';
import '../providers/auth_provider.dart';
import '../providers/mistakes_provider.dart';
import '../providers/subjects_provider.dart';
import '../services/api_service.dart';
import '../widgets/common_widgets.dart';
import '../widgets/main_shell.dart';

class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});
  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  Map<String, dynamic>? _stats;
  List<Map<String, dynamic>>? _trend;
  LearningProfile? _lp;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(mistakesProvider.notifier).loadMistakes();
      _loadStats();
      _loadLearning();
    });
  }

  Future<void> _loadStats() async {
    try { final r = await ref.read(apiServiceProvider).fetchStats(); if (r.isSuccess) setState(() => _stats = r.data); } catch (_) {}
    try { final r = await ref.read(apiServiceProvider).fetchTrend(days: 7); if (r.isSuccess && r.data != null) setState(() => _trend = r.data); } catch (_) {}
  }

  Future<void> _loadLearning() async {
    try { final r = await ref.read(apiServiceProvider).fetchLearningProfile(); if (r.isSuccess && mounted) setState(() => _lp = r.data); } catch (_) {}
  }

  String _fmt(dynamic sec) { if (sec == null) return '0min'; final s = sec as int; final h = s ~/ 3600; final m = (s % 3600) ~/ 60; if (h > 0) return '${h}h${m}m'; return '${m}min'; }

  void _doWeakness() async {
    try {
      final r = await ref.read(apiServiceProvider).generateWeaknessExam();
      if (r.isSuccess && context.mounted) context.push('/exam', extra: {'subject_id': 0, 'subject_name': '弱点专练'});
    } catch (e) { if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('暂无薄弱知识点'))); }
  }

  @override
  Widget build(BuildContext context) {
    // 从其他 Tab 切回「我的」时刷新统计与错题（Shell 保持页面存活，需手动刷新）
    ref.listen<int>(currentTabIndexProvider, (prev, next) {
      if (next == 4 && prev != null && prev != 4) {
        ref.read(mistakesProvider.notifier).loadMistakes();
        _loadStats();
        _loadLearning();
      }
    });
    final auth = ref.watch(authProvider);
    final mistakesState = ref.watch(mistakesProvider);
    final user = auth.user;
    final isWide = MediaQuery.of(context).size.width > 600;

    return Scaffold(
      appBar: AppBar(title: const Text('个人中心'), actions: [
        IconButton(icon: const Icon(Icons.logout), tooltip: '退出登录', onPressed: () async {
          final c = await showConfirmDialog(context, title: '退出登录', content: '确定要退出登录吗？', confirmText: '退出', confirmColor: Colors.red);
          if (c && mounted) ref.read(authProvider.notifier).logout();
        }),
      ]),
      body: SingleChildScrollView(
        padding: EdgeInsets.all(isWide ? 32 : 16),
        child: Center(child: Container(
          constraints: const BoxConstraints(maxWidth: 600),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            _UserCard(username: user?.username ?? '用户'),
            const SizedBox(height: 16),
            // 成长卡：沿用四阶云成长体系（积分 / 等级 / 连击）
            if (_lp != null)
              Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Padding(padding: const EdgeInsets.all(16), child: Row(children: [
                Container(width: 52, height: 52, decoration: BoxDecoration(color: Colors.lightBlue[50], borderRadius: BorderRadius.circular(12)), child: const Icon(Icons.cloud, color: Colors.lightBlue, size: 30)),
                const SizedBox(width: 14),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [Text(_lp!.growth.name, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold)), const SizedBox(width: 6), Container(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1), decoration: BoxDecoration(color: Colors.lightBlue[50], borderRadius: BorderRadius.circular(8)), child: Text('Lv.${_lp!.growth.level}', style: const TextStyle(fontSize: 11, color: Colors.lightBlue, fontWeight: FontWeight.w500)))],
                  const SizedBox(height: 4),
                  Row(children: [Text('${_lp!.growth.points} 积分', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Colors.lightBlue)), const SizedBox(width: 12), Text('🔥 ${_lp!.growth.streak} 连击', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600))]),
                ])),
                FilledButton.tonal(onPressed: () => context.push('/growth'), child: const Text('我的成长')),
              ]))),
            const SizedBox(height: 20),
            // 学习时长统计
            Card(
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  const Row(children: [Icon(Icons.timer, color: Colors.blue, size: 20), SizedBox(width: 8), Text('学习时长', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold))]),
                  const SizedBox(height: 12),
                  Row(mainAxisAlignment: MainAxisAlignment.spaceAround, children: [
                    _TimeItem(label: '今日', value: _fmt(_stats?['today'])),
                    _TimeItem(label: '本周', value: _fmt(_stats?['week'])),
                    _TimeItem(label: '累计', value: _fmt(_stats?['total'])),
                  ]),
                ]),
              ),
            ),
            const SizedBox(height: 16),
            // 弱点专练按钮
            SizedBox(width: double.infinity, child: FilledButton.icon(
              onPressed: _doWeakness, icon: const Icon(Icons.psychology), label: const Text('开始弱点专练'),
            )),
            const SizedBox(height: 24),
            _StatsOverview(mistakesCount: mistakesState.total),
            const SizedBox(height: 24),
            _AccuracyChart(trend: _trend),
            const SizedBox(height: 24),
            _WeakPointsSection(mistakes: mistakesState.mistakes),
            const SizedBox(height: 24),
            _ShuffleToggle(),
            const SizedBox(height: 24),
            _MenuSection(dailyQuizCount: _lp?.dailyQuizCount),
            const SizedBox(height: 32),
          ]),
        )),
      ),
    );
  }
}

class _TimeItem extends StatelessWidget {
  final String label; final String value;
  const _TimeItem({required this.label, required this.value});
  @override Widget build(BuildContext context) => Column(children: [Text(value, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: Colors.blue)), Text(label, style: const TextStyle(fontSize: 12, color: Colors.grey))]);
}

// ============================================================
// 用户信息卡片
// ============================================================

class _UserCard extends StatelessWidget {
  final String username; const _UserCard({required this.username});
  @override
  Widget build(BuildContext context) {
    return Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Padding(padding: const EdgeInsets.all(20), child: Row(children: [
      CircleAvatar(radius: 32, backgroundColor: Colors.blue[100], child: Text(username.isNotEmpty ? username[0].toUpperCase() : 'U', style: TextStyle(fontSize: 28, fontWeight: FontWeight.bold, color: Colors.blue[800]))),
      const SizedBox(width: 16), Column(crossAxisAlignment: CrossAxisAlignment.start, children: [Text(username, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold)), const SizedBox(height: 4), const Text('民航专业学生', style: TextStyle(color: Colors.grey))]),
    ])));
  }
}

class _StatsOverview extends StatelessWidget {
  final int mistakesCount; const _StatsOverview({required this.mistakesCount});
  @override Widget build(BuildContext context) {
    return Row(children: [
      _StatCard(icon: Icons.book, label: '总错题', value: '$mistakesCount', color: Colors.orange),
      const SizedBox(width: 12),
      _StatCard(icon: Icons.favorite, label: '收藏夹', value: '查看', color: Colors.red, onTap: () => GoRouter.of(context).push('/favorites')),
      const SizedBox(width: 12),
      _StatCard(icon: Icons.auto_awesome, label: 'AI', value: '咨询', color: Colors.deepPurple, onTap: () => GoRouter.of(context).push('/ai/0')),
    ]);
  }
}

class _StatCard extends StatelessWidget {
  final IconData icon; final String label; final String value; final Color color; final VoidCallback? onTap;
  const _StatCard({required this.icon, required this.label, required this.value, required this.color, this.onTap});
  @override Widget build(BuildContext context) {
    return Expanded(child: GestureDetector(onTap: onTap, child: Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)), child: Padding(padding: const EdgeInsets.symmetric(vertical: 16), child: Column(children: [Icon(icon, color: color, size: 28), const SizedBox(height: 8), Text(value, style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: color)), Text(label, style: const TextStyle(fontSize: 12, color: Colors.grey))])))));
  }
}

class _AccuracyChart extends StatelessWidget {
  final List<Map<String, dynamic>>? trend;
  const _AccuracyChart({this.trend});

  @override
  Widget build(BuildContext context) {
    final data = trend ?? [];
    final hasData = data.any((e) => (e['total'] as num? ?? 0) > 0);
    final spots = <FlSpot>[];
    for (var i = 0; i < data.length; i++) {
      spots.add(FlSpot((i + 1).toDouble(), ((data[i]['rate'] as num?) ?? 0).toDouble()));
    }
    return Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Padding(padding: const EdgeInsets.fromLTRB(16, 20, 16, 12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const Row(children: [Icon(Icons.trending_up, color: Colors.blue, size: 20), SizedBox(width: 8), Text('正确率趋势', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold))]),
      const SizedBox(height: 8),
      if (hasData)
        SizedBox(height: 200, child: LineChart(LineChartData(
          minX: 1, maxX: data.length > 1 ? data.length.toDouble() : 2, minY: 0, maxY: 100,
          gridData: FlGridData(show: true, horizontalInterval: 25, getDrawingHorizontalLine: (v) => FlLine(color: Colors.grey[200]!, strokeWidth: 1), getDrawingVerticalLine: (_) => FlLine(color: Colors.grey[200]!, strokeWidth: 1)),
          titlesData: FlTitlesData(leftTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 32, getTitlesWidget: (v, _) => v % 25 == 0 ? Text('${v.toInt()}%', style: const TextStyle(fontSize: 11, color: Colors.grey)) : const SizedBox())), bottomTitles: AxisTitles(sideTitles: SideTitles(showTitles: true, reservedSize: 24, getTitlesWidget: (v, _) {
            final i = v.toInt() - 1;
            if (i < 0 || i >= data.length) return const SizedBox();
            final d = data[i]['date'] as String? ?? '';
            return Text(d.length >= 5 ? d.substring(5) : d, style: const TextStyle(fontSize: 10, color: Colors.grey));
          }))),
          borderData: FlBorderData(show: false),
          lineBarsData: [LineChartBarData(spots: spots, isCurved: true, color: Colors.blue, barWidth: 3, dotData: FlDotData(show: true, getDotPainter: (_, __, ___, ____) => FlDotCirclePainter(radius: 4, color: Colors.blue, strokeWidth: 2, strokeColor: Colors.white)), belowBarData: BarAreaData(show: true, color: Colors.blue.withOpacity(0.1)))],
        )))
      else
        const Padding(
          padding: EdgeInsets.symmetric(vertical: 40),
          child: Center(child: Text('暂无答题数据，开始刷题后展示正确率趋势', style: TextStyle(color: Colors.grey, fontSize: 13))),
        ),
    ])));
  }
}

class _WeakPointsSection extends ConsumerWidget {
  final List<dynamic> mistakes; const _WeakPointsSection({required this.mistakes});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final kpCount = <String, int>{};
    for (final m in mistakes) { final n = m.question.knowledgePointName ?? '未知'; kpCount[n] = (kpCount[n] ?? 0) + (m.wrongCount ?? 1); }
    final sorted = kpCount.entries.toList()..sort((a,b) => b.value.compareTo(a.value));
    final top = sorted.take(5).toList();
    final maxC = top.isNotEmpty ? top.first.value : 1;
    if (top.isEmpty) return Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: const Padding(padding: EdgeInsets.all(20), child: Row(children: [Icon(Icons.check_circle, color: Colors.green), SizedBox(width: 8), Text('暂无薄弱知识点，继续保持！')])));
    return Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      const Row(children: [Icon(Icons.warning_amber, color: Colors.orange, size: 20), SizedBox(width: 8), Text('薄弱知识点', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold))]),
      const SizedBox(height: 12),
      ...top.map((e) => Padding(padding: const EdgeInsets.only(bottom: 10), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Expanded(child: Text(e.key, style: const TextStyle(fontSize: 13), overflow: TextOverflow.ellipsis)), Text('${e.value}次', style: const TextStyle(fontSize: 12, color: Colors.red))]),
        const SizedBox(height: 4),
        ClipRRect(borderRadius: BorderRadius.circular(4), child: LinearProgressIndicator(value: e.value/maxC, minHeight: 8, backgroundColor: Colors.grey[200], valueColor: AlwaysStoppedAnimation<Color>(e.value/maxC>0.7?Colors.red:e.value/maxC>0.4?Colors.orange:Colors.amber))),
      ]))),
    ])));
  }
}

class _ShuffleToggle extends ConsumerWidget {
  const _ShuffleToggle();
  @override Widget build(BuildContext context, WidgetRef ref) {
    final enabled = ref.watch(shuffleOptionsProvider);
    return Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: SwitchListTile(title: const Text('打乱题目选项'), subtitle: const Text('开启后题目选项随机排序', style: TextStyle(fontSize: 12)), secondary: const Icon(Icons.shuffle, color: Colors.blue), value: enabled, onChanged: (_) => ref.read(shuffleOptionsProvider.notifier).toggle()));
  }
}

class _SoundVibToggle extends ConsumerWidget {
  const _SoundVibToggle();
  @override Widget build(BuildContext context, WidgetRef ref) {
    final sound = ref.watch(soundEnabledProvider);
    final vib = ref.watch(vibrationEnabledProvider);
    return Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Column(children: [
      SwitchListTile(title: const Text("答题音效"), secondary: const Icon(Icons.volume_up, color: Colors.blue), value: sound, onChanged: (_) => ref.read(soundEnabledProvider.notifier).toggle()),
      SwitchListTile(title: const Text("振动反馈"), secondary: const Icon(Icons.vibration, color: Colors.orange), value: vib, onChanged: (_) => ref.read(vibrationEnabledProvider.notifier).toggle()),
    ]));
  }
}

class _MenuSection extends StatelessWidget {
  final int? dailyQuizCount;
  const _MenuSection({this.dailyQuizCount});
  @override Widget build(BuildContext context) {
    return Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Column(children: [
      SoundVibToggle(),
      // 我的中心 → 设置：每日题量等学习偏好入口
      ListTile(
        leading: const Icon(Icons.settings, color: Colors.blue),
        title: const Text('设置'),
        subtitle: dailyQuizCount != null ? Text('每日题量：$dailyQuizCount 题') : const Text('题量可选择'),
        trailing: const Icon(Icons.chevron_right),
        onTap: () => GoRouter.of(context).push('/profile/settings'),
      ),
      ListTile(leading: const Icon(Icons.favorite, color: Colors.red), title: const Text('我的收藏'), trailing: const Icon(Icons.chevron_right), onTap: () => GoRouter.of(context).push('/favorites')),
      ListTile(leading: const Icon(Icons.refresh, color: Colors.blue), title: const Text('继续刷题'), trailing: const Icon(Icons.chevron_right), onTap: () => GoRouter.of(context).push('/quiz')),
      ListTile(leading: const Icon(Icons.auto_awesome, color: Colors.deepPurple), title: const Text('AI 答疑'), trailing: const Icon(Icons.chevron_right), onTap: () => GoRouter.of(context).push('/ai/0')),
    ]));
  }
}
