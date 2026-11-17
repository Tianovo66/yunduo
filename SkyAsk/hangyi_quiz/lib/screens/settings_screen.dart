import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/learning.dart';
import '../services/api_service.dart';

/// 设置 - 我的中心 - 设置。
/// 每日题量由学生自选；今日已开答则新题量次日生效，否则立即生效。
/// 提供"题量可选择"提示文案。
class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key});
  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  LearningProfile? _profile;
  int? _selected;
  bool _loading = true;
  bool _saving = false;
  String? _toast;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    try {
      final r = await ref.read(apiServiceProvider).fetchLearningProfile();
      if (r.isSuccess && mounted) { setState(() { _profile = r.data; _selected = r.data!.dailyQuizCount; }); }
    } catch (_) {}
    if (mounted) setState(() => _loading = false);
  }

  void _showToast(String msg, {bool ok = true}) {
    setState(() => _toast = msg);
    Future.delayed(const Duration(seconds: 2), () { if (mounted) setState(() => _toast = null); });
  }

  Future<void> _save() async {
    if (_profile == null || _selected == null || _selected == _profile!.dailyQuizCount) return;
    setState(() => _saving = true);
    try {
      final r = await ref.read(apiServiceProvider).updateDailyQuizCount(_selected!);
      if (r.isSuccess && r.data != null && mounted) {
        setState(() { _profile = LearningProfile(userId: r.data!.userId, dailyQuizCount: r.data!.dailyQuizCount, growth: r.data!.growth, dailyQuizMin: _profile!.dailyQuizMin, dailyQuizMax: _profile!.dailyQuizMax, dailyQuizOptions: _profile!.dailyQuizOptions); _selected = r.data!.dailyQuizCount; });
        _showToast(r.data!.appliedToday ? '已保存，今日生效 🎉' : '已保存，明日生效（今日题已生成）');
      } else if (mounted) {
        _showToast(r.message, ok: false);
      }
    } catch (_) { if (mounted) _showToast('保存失败', ok: false); }
    if (mounted) setState(() => _saving = false);
  }

  @override
  Widget build(BuildContext context) {
    final options = _profile?.dailyQuizOptions ?? const [5, 10, 15, 20, 30, 50];
    final dirty = _profile != null && _selected != null && _selected != _profile!.dailyQuizCount;
    return Scaffold(
      appBar: AppBar(title: const Text('设置')),
      body: Stack(children: [
        ListView(padding: const EdgeInsets.all(16), children: [
          // 我的中心 概览
          Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Padding(padding: const EdgeInsets.all(20), child: Row(children: [
            Container(width: 52, height: 52, decoration: BoxDecoration(color: Colors.lightBlue[50], borderRadius: BorderRadius.circular(12)), child: const Icon(Icons.cloud, color: Colors.lightBlue, size: 30)),
            const SizedBox(width: 14),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [const Text('我的中心', style: TextStyle(fontSize: 12, color: Colors.grey)), const Text('学习偏好设置', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)), if (_profile != null) Text('当前等级：${_profile!.growth.name} Lv.${_profile!.growth.level}', style: const TextStyle(fontSize: 12, color: Colors.grey))])],
          ))),
          const SizedBox(height: 16),
          // 每日题量 自选
          Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)), child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Row(children: [Icon(Icons.edit_note, color: Colors.lightBlue, size: 20), SizedBox(width: 8), Text('每日题量', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold))]),
            const SizedBox(height: 10),
            Container(padding: const EdgeInsets.all(10), decoration: BoxDecoration(color: Colors.lightBlue[50], borderRadius: BorderRadius.circular(12)), child: const Row(children: [Icon(Icons.info_outline, size: 16, color: Colors.lightBlue), SizedBox(width: 8), Expanded(child: Text('题量可选择：每天刷多少题由你自己决定。选好后保存即可——今天还没开始做题会立即生效，已经开始则明天生效。', style: TextStyle(fontSize: 12, color: Colors.lightBlue)))])),
            const SizedBox(height: 12),
            GridView.count(crossAxisCount: 3, shrinkWrap: true, physics: const NeverScrollableScrollPhysics(), childAspectRatio: 2.2, crossAxisSpacing: 8, mainAxisSpacing: 8, children: options.map((opt) {
              final active = _selected == opt;
              return InkWell(onTap: () => setState(() => _selected = opt), child: Container(decoration: BoxDecoration(color: active ? Colors.lightBlue : Colors.white, border: Border.all(color: active ? Colors.lightBlue : Colors.grey[300]!), borderRadius: BorderRadius.circular(10)), child: Center(child: Text('$opt 题', style: TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: active ? Colors.white : Colors.black87)))));
            }).toList()),
            const SizedBox(height: 12),
            if (!dirty)
              const Center(child: Padding(padding: EdgeInsets.only(top: 4), child: Text('已是最新选择', style: TextStyle(fontSize: 12, color: Colors.grey))))
            else
              Row(children: [
                Expanded(child: OutlinedButton(onPressed: _saving ? null : () => setState(() => _selected = _profile!.dailyQuizCount), child: const Text('取消'))),
                const SizedBox(width: 12),
                Expanded(child: FilledButton(onPressed: _saving ? null : _save, child: _saving ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Text('保存'))),
              ]),
          ]))),
          if (_loading) const SizedBox(height: 120, child: Center(child: CircularProgressIndicator())),
        ]),
        if (_toast != null)
          Positioned(bottom: 24, left: 0, right: 0, child: Center(child: Container(padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8), decoration: BoxDecoration(color: Colors.black87, borderRadius: BorderRadius.circular(20)), child: Text(_toast!, style: const TextStyle(color: Colors.white, fontSize: 12))))),
      ]),
    );
  }
}
