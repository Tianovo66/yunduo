import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/learning.dart';
import '../services/api_service.dart';

/// 四阶云成长体系：小云 → 积云 → 卷云 → 彩虹云。
/// 与 Web 端 growthLevels / 后端 growth.js 阈值对齐（0/200/600/1200）。
const _LADDER = [
  {'key': 'xiaoyun', 'name': '小云', 'level': 1, 'desc': '入门', 'min': 0},
  {'key': 'jiyun', 'name': '积云', 'level': 2, 'desc': '在阶', 'min': 200},
  {'key': 'juanyun', 'name': '卷云', 'level': 3, 'desc': '进阶', 'min': 600},
  {'key': 'caihongyun', 'name': '彩虹云', 'level': 4, 'desc': '巅峰', 'min': 1200},
];

class GrowthScreen extends ConsumerStatefulWidget {
  const GrowthScreen({super.key});
  @override
  ConsumerState<GrowthScreen> createState() => _GrowthScreenState();
}

class _GrowthScreenState extends ConsumerState<GrowthScreen> {
  LearningProfile? _profile;
  bool _loading = true;
  String? _toast;
  bool _checkinLoading = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final r = await ref.read(apiServiceProvider).fetchLearningProfile();
      if (r.isSuccess && mounted) setState(() => _profile = r.data);
    } catch (_) {}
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
    final g = _profile?.growth;
    return Scaffold(
      appBar: AppBar(title: const Text('我的成长')),
      body: Stack(children: [
        ListView(padding: const EdgeInsets.all(16), children: [
          if (g != null) Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Padding(padding: const EdgeInsets.all(20), child: Row(children: [
            Container(width: 72, height: 72, decoration: BoxDecoration(color: Colors.lightBlue[50], borderRadius: BorderRadius.circular(16)), child: const Icon(Icons.cloud, size: 44, color: Colors.lightBlue)),
            const SizedBox(width: 16),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [Text(g.name, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold)), const SizedBox(width: 8), Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2), decoration: BoxDecoration(color: Colors.lightBlue[50], borderRadius: BorderRadius.circular(10)), child: Text('Lv.${g.level}', style: const TextStyle(fontSize: 11, color: Colors.lightBlue, fontWeight: FontWeight.w500)))],
              const SizedBox(height: 4),
              Text(g.desc, style: const TextStyle(fontSize: 12, color: Colors.grey)),
              const SizedBox(height: 8),
              Row(children: [Text('${g.points} 积分', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.bold, color: Colors.lightBlue)), const SizedBox(width: 16), Text('🔥 ${g.streak} 连击', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.bold))]),
            ])),
          ]))),
          const SizedBox(height: 16),
          if (g != null) Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Padding(padding: const EdgeInsets.all(16), child: Row(children: [
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Text('每日打卡', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)), const SizedBox(height: 4), const Text('连续打卡攒连击，积分涨更快', style: TextStyle(fontSize: 12, color: Colors.grey))])),
            _checkinLoading
                ? const SizedBox(width: 80, height: 36, child: Center(child: CircularProgressIndicator(strokeWidth: 2)))
                : FilledButton(onPressed: g.checkedInToday ? null : _doCheckin, child: Text(g.checkedInToday ? '今日已打卡' : '打卡 +10')),
          ]))),
          const SizedBox(height: 16),
          Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Text('成长阶梯', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
            const SizedBox(height: 12),
            ..._LADDER.asMap().entries.map((e) => _LadderRow(curKey: g?.key, idx: e.key, row: e.value)),
          ]))),
          const SizedBox(height: 16),
          if (g != null && !g.isMax) Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Text('距离「${_nextName(g.key)}」', style: const TextStyle(fontSize: 14, fontWeight: FontWeight.bold)), Text('还差 ${g.toNext} 积分', style: const TextStyle(fontSize: 12, color: Colors.grey))]),
            const SizedBox(height: 8),
            LinearProgressIndicator(value: g.progress / 100, minHeight: 8, backgroundColor: Colors.lightBlue[50], valueColor: const AlwaysStoppedAnimation<Color>(Colors.lightBlue)),
            const SizedBox(height: 6),
            Text('当前阶段进度 ${g.progress}%（${g.points - g.currentMin}/${g.nextMin! - g.currentMin}）', style: const TextStyle(fontSize: 11, color: Colors.grey)),
          ]))),
          if (g != null && g.isMax) Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: const Padding(padding: EdgeInsets.all(20), child: Column(children: [Icon(Icons.celebration, size: 48, color: Colors.lightBlue), SizedBox(height: 8), Text('已抵达彩虹云 · 巅峰成长！', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Colors.lightBlue)), Text('你已是民航知识小专家，继续保持 🌈', style: TextStyle(fontSize: 12, color: Colors.grey))])))
        ]),
        if (_toast != null)
          Positioned(bottom: 24, left: 0, right: 0, child: Center(child: Container(padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8), decoration: BoxDecoration(color: Colors.black87, borderRadius: BorderRadius.circular(20)), child: Text(_toast!, style: const TextStyle(color: Colors.white, fontSize: 12))))),
        if (_loading && _profile == null)
          const Center(child: CircularProgressIndicator()),
      ]),
    );
  }

  Widget _LadderRow({required String? curKey, required int idx, required Map<String, dynamic> row}) {
    final done = (_profile?.growth.level ?? 1) > (row['level'] as int);
    final isCurrent = curKey == row['key'];
    return Container(margin: const EdgeInsets.only(bottom: 10), padding: const EdgeInsets.all(10), decoration: BoxDecoration(color: isCurrent ? Colors.lightBlue[50] : Colors.white, border: Border.all(color: isCurrent ? Colors.lightBlue : Colors.grey[200]!), borderRadius: BorderRadius.circular(12)), child: Row(children: [
      Container(width: 44, height: 44, decoration: BoxDecoration(color: (done || isCurrent) ? Colors.lightBlue[50] : Colors.grey[100], borderRadius: BorderRadius.circular(10)), child: const Icon(Icons.cloud, color: Colors.lightBlue, size: 24)),
      const SizedBox(width: 12),
      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [Text(row['name'] as String, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.bold)), const SizedBox(width: 6), Text('Lv.${row['level']}', style: const TextStyle(fontSize: 10, color: Colors.grey)), if (isCurrent) Container(margin: const EdgeInsets.only(left: 6), padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1), decoration: BoxDecoration(color: Colors.lightBlue, borderRadius: BorderRadius.circular(8)), child: const Text('当前', style: TextStyle(fontSize: 10, color: Colors.white))), if (done && !isCurrent) const Text('已达成', style: TextStyle(fontSize: 10, color: Colors.green))],
        const SizedBox(height: 2), Text(row['desc'] as String, style: const TextStyle(fontSize: 11, color: Colors.grey)),
      ])),
      if (!isCurrent && !done) Text('${row['min']}分', style: const TextStyle(fontSize: 11, color: Colors.grey)),
    ]));
  }

  String _nextName(String curKey) {
    final idx = _LADDER.indexWhere((l) => l['key'] == curKey);
    return idx >= 0 && idx < _LADDER.length - 1 ? _LADDER[idx + 1]['name'] as String : '满级';
  }
}
