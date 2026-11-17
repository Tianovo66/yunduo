import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/learning.dart';
import '../services/api_service.dart';
import '../widgets/main_shell.dart';

class HomeScreen extends ConsumerStatefulWidget {
  const HomeScreen({super.key});
  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen> {
  LearningOverview? _overview;
  bool _loading = true;
  String? _error;
  String? _toast;
  bool _checkinLoading = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    setState(() { _loading = true; _error = null; });
    try {
      final r = await ref.read(apiServiceProvider).fetchLearningOverview();
      if (r.isSuccess && mounted) setState(() => _overview = r.data);
      else if (mounted) setState(() => _error = r.message);
    } catch (e) {
      if (mounted) setState(() => _error = '加载失败，请检查网络');
    }
    if (mounted) setState(() => _loading = false);
  }

  void _showToast(String msg) {
    setState(() => _toast = msg);
    Future.delayed(const Duration(seconds: 2), () { if (mounted) setState(() => _toast = null); });
  }

  Future<void> _doCheckin() async {
    if (_checkinLoading) return;
    setState(() => _checkinLoading = true);
    try {
      final r = await ref.read(apiServiceProvider).checkin();
      if (r.isSuccess && mounted) { _showToast(r.data!.message); await _load(); }
      else if (mounted) _showToast(r.message);
    } catch (_) { if (mounted) _showToast('打卡失败'); }
    if (mounted) setState(() => _checkinLoading = false);
  }

  @override
  Widget build(BuildContext context) {
    // 从其他 Tab 切回首页时刷新（Shell 保持页面存活，需手动刷新）
    ref.listen<int>(currentTabIndexProvider, (prev, next) {
      if (next == 0 && prev != null && prev != 0) _load();
    });

    final growth = _overview?.profile.growth;
    final daily = _overview?.daily;

    return Scaffold(
      appBar: AppBar(
        title: Row(children: [
          const CircleAvatar(radius: 16, backgroundColor: Colors.lightBlue, child: Icon(Icons.cloud, color: Colors.white, size: 18)),
          const SizedBox(width: 8),
          Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('云朵', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            if (growth != null)
              Text('${growth.name} Lv.${growth.level} · ${growth.points} 积分', style: const TextStyle(fontSize: 10, color: Colors.grey)),
          ]),
        ]),
        actions: [
          if (growth != null && !growth.checkedInToday)
            TextButton.icon(
              onPressed: _doCheckin,
              icon: _checkinLoading
                  ? const SizedBox(width: 14, height: 14, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.add_task, size: 16),
              label: const Text('打卡 +10', style: TextStyle(fontSize: 12)),
            ),
          IconButton(icon: const Icon(Icons.settings_outlined), tooltip: '设置', onPressed: () => context.push('/profile/settings')),
        ],
      ),
      body: Stack(children: [
        Column(children: [
          // 今日概览条
          if (daily != null)
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 12, 12, 0),
              child: Card(
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
                child: InkWell(
                  borderRadius: BorderRadius.circular(16),
                  onTap: () => context.push('/quiz'),
                  child: Padding(
                    padding: const EdgeInsets.all(14),
                    child: Row(children: [
                      Container(
                        width: 44, height: 44, decoration: BoxDecoration(color: Colors.lightBlue[50], borderRadius: BorderRadius.circular(12)),
                        child: Center(child: Text('${daily.answered}/${daily.total}', style: const TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: Colors.lightBlue))),
                      ),
                      const SizedBox(width: 12),
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(daily.finished ? '今日题已完成 🎉' : '今日题目', style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
                        const SizedBox(height: 6),
                        LinearProgressIndicator(value: daily.total > 0 ? daily.answered / daily.total : 0, minHeight: 6, backgroundColor: Colors.grey[200], valueColor: const AlwaysStoppedAnimation<Color>(Colors.lightBlue)),
                      ])),
                      const SizedBox(width: 8),
                      Text(daily.finished ? '回顾' : '继续', style: const TextStyle(fontSize: 13, color: Colors.lightBlue, fontWeight: FontWeight.w500)),
                    ]),
                  ),
                ),
              ),
            ),
          // 对话区
          Expanded(child: _buildBody()),
        ]),
        // 底部快捷指令 + 输入占位（答疑 agent 暂未接入）
        _BottomInputBar(onQuick: (route) => context.push(route)),
        if (_toast != null)
          Positioned(
            bottom: 96, left: 0, right: 0,
            child: Center(child: Container(padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8), decoration: BoxDecoration(color: Colors.black87, borderRadius: BorderRadius.circular(20)), child: Text(_toast!, style: const TextStyle(color: Colors.white, fontSize: 12)))),
          ),
      ]),
    );
  }

  Widget _buildBody() {
    if (_loading && _overview == null) {
      return ListView(children: List.generate(3, (i) => Padding(padding: const EdgeInsets.all(12), child: Container(height: 64, decoration: BoxDecoration(color: Colors.grey[200], borderRadius: BorderRadius.circular(16))))));
    }
    if (_error != null) {
      return Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
        const Icon(Icons.cloud_off, size: 64, color: Colors.grey),
        const SizedBox(height: 16),
        Text(_error!, style: const TextStyle(color: Colors.red)),
        const SizedBox(height: 12),
        FilledButton(onPressed: _load, child: const Text('重试')),
      ]));
    }
    final ov = _overview!;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(12, 12, 12, 90),
        children: [
          ..._groupedBubbles(ov.timeline),
          if (ov.progress.signals.isNotEmpty)
            _ProgressCard(progress: ov.progress, onGoQuiz: () => context.push('/quiz')),
          const SizedBox(height: 16),
        ],
      ),
    );
  }

  List<Widget> _groupedBubbles(List<TimelineEvent> timeline) {
    final groups = <String, List<TimelineEvent>>{};
    for (final e in timeline) {
      final date = e.at.split(' ')[0];
      (groups[date] ??= []).add(e);
    }
    final widgets = <Widget>[];
    groups.forEach((date, items) {
      widgets.add(Center(child: Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(_friendlyDate(date), style: const TextStyle(fontSize: 10, color: Colors.grey)))));
      for (final e in items) widgets.add(_CloudBubble(event: e));
    });
    return widgets;
  }

  String _friendlyDate(String date) {
    final now = DateTime.now();
    final today = '${now.year}-${_pad(now.month)}-${_pad(now.day)}';
    final y = now.subtract(const Duration(days: 1));
    final yest = '${y.year}-${_pad(y.month)}-${_pad(y.day)}';
    if (date == today) return '今天';
    if (date == yest) return '昨天';
    final parts = date.split('-');
    return parts.length == 3 ? '${int.parse(parts[1])}月${int.parse(parts[2])}日' : date;
  }

  String _pad(int n) => n.toString().padLeft(2, '0');
}

class _CloudBubble extends StatelessWidget {
  final TimelineEvent event;
  const _CloudBubble({required this.event});

  @override
  Widget build(BuildContext context) {
    final me = event.role == 'user';
    final time = event.at.split(' ').length > 1 ? event.at.split(' ')[1].substring(0, 5) : '';
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
        if (!me) const CircleAvatar(radius: 14, backgroundColor: Colors.lightBlue, child: Icon(Icons.cloud, color: Colors.white, size: 16)),
        const SizedBox(width: 6),
        Expanded(child: Column(crossAxisAlignment: me ? CrossAxisAlignment.end : CrossAxisAlignment.start, children: [
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: BoxDecoration(
              color: me ? Colors.lightBlue : Colors.white,
              borderRadius: BorderRadius.only(
                topLeft: const Radius.circular(16),
                topRight: const Radius.circular(16),
                bottomLeft: Radius.circular(me ? 4 : 16),
                bottomRight: Radius.circular(me ? 16 : 4),
              ),
              border: me ? null : Border.all(color: Colors.grey[200]!),
            ),
            child: Text(event.content, style: TextStyle(fontSize: 14, color: me ? Colors.white : Colors.black87)),
          ),
          Padding(padding: const EdgeInsets.only(top: 2, left: 4, right: 4), child: Text(time, style: const TextStyle(fontSize: 10, color: Colors.grey))),
        ])),
        const SizedBox(width: 6),
      ]),
    );
  }
}

class _ProgressCard extends StatelessWidget {
  final LearningProgress progress; final VoidCallback onGoQuiz;
  const _ProgressCard({required this.progress, required this.onGoQuiz});

  @override
  Widget build(BuildContext context) {
    return Card(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          const CircleAvatar(radius: 14, backgroundColor: Colors.lightBlue, child: Icon(Icons.psychology, color: Colors.white, size: 16)),
          const SizedBox(width: 6),
          const Text('我推测的学习进度', style: TextStyle(fontSize: 14, fontWeight: FontWeight.bold)),
          const Spacer(),
          Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2), decoration: BoxDecoration(color: Colors.lightBlue[50], borderRadius: BorderRadius.circular(10)), child: Text(progress.stage, style: const TextStyle(fontSize: 11, color: Colors.lightBlue, fontWeight: FontWeight.w500))),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          Text('${progress.overall}%', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.bold, color: Colors.lightBlue)),
          const SizedBox(width: 10),
          Expanded(child: LinearProgressIndicator(value: progress.overall / 100, minHeight: 8, backgroundColor: Colors.lightBlue[50], valueColor: const AlwaysStoppedAnimation<Color>(Colors.lightBlue))),
        ]),
        const SizedBox(height: 8),
        if (progress.currentChapter != null)
          Text('当前章节：${progress.currentChapter!.name}', style: const TextStyle(fontSize: 12, color: Colors.grey)),
        const SizedBox(height: 8),
        GridView.count(
          crossAxisCount: 2, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(),
          childAspectRatio: 3.2, crossAxisSpacing: 8, mainAxisSpacing: 8,
          children: progress.signals.map((s) => Container(padding: const EdgeInsets.all(8), decoration: BoxDecoration(color: Colors.lightBlue[50], borderRadius: BorderRadius.circular(10)), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Text(s.label, style: const TextStyle(fontSize: 11, color: Colors.grey)), Text('${s.value}%', style: const TextStyle(fontSize: 11, fontWeight: FontWeight.bold))]),
            const SizedBox(height: 4),
            LinearProgressIndicator(value: s.value / 100, minHeight: 4, backgroundColor: Colors.white, valueColor: const AlwaysStoppedAnimation<Color>(Colors.lightBlue)),
          ]))).toList(),
        ),
        const SizedBox(height: 8),
        Text(progress.suggestion, style: const TextStyle(fontSize: 12, color: Colors.black54)),
        const SizedBox(height: 10),
        SizedBox(width: double.infinity, child: FilledButton(onPressed: onGoQuiz, child: const Text('去做今日题'))),
      ])),
    );
  }
}

class _BottomInputBar extends StatelessWidget {
  final void Function(String route) onQuick;
  const _BottomInputBar({required this.onQuick});

  @override
  Widget build(BuildContext context) {
    return Positioned(
      left: 0, right: 0, bottom: 0,
      child: Container(
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 10),
        decoration: BoxDecoration(color: Colors.white, border: Border(top: BorderSide(color: Colors.grey[200]!))),
        child: Column(children: [
          SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [
            _Chip(label: '今日题目', onTap: () => onQuick('/quiz')),
            _Chip(label: '错题本', onTap: () => onQuick('/mistakes')),
            _Chip(label: '我的成长', onTap: () => onQuick('/growth')),
            _Chip(label: '题量设置', onTap: () => onQuick('/profile/settings')),
          ])),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(child: TextField(
              enabled: false,
              decoration: InputDecoration(
                hintText: '云朵答疑即将上线，敬请期待…',
                hintStyle: const TextStyle(fontSize: 13, color: Colors.grey),
                filled: true, fillColor: Colors.grey[100],
                contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                border: OutlineInputBorder(borderRadius: BorderRadius.circular(20), borderSide: BorderSide.none),
              ),
            )),
            const SizedBox(width: 8),
            Container(width: 40, height: 40, decoration: BoxDecoration(color: Colors.grey[300], borderRadius: BorderRadius.circular(20)), child: const Icon(Icons.send, color: Colors.white, size: 18)),
          ]),
        ]),
      ),
    );
  }
}

class _Chip extends StatelessWidget {
  final String label; final VoidCallback onTap;
  const _Chip({required this.label, required this.onTap});
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.only(right: 8), child: InkWell(onTap: onTap, child: Container(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6), decoration: BoxDecoration(color: Colors.lightBlue[50], borderRadius: BorderRadius.circular(14)), child: Text(label, style: const TextStyle(fontSize: 12, color: Colors.lightBlue)))));
}
