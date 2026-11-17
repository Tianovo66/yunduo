import 'dart:convert';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shimmer/shimmer.dart';

import '../models/option.dart';

/// 加载指示器
class LoadingWidget extends StatelessWidget {
  final String? message;
  const LoadingWidget({super.key, this.message});
  @override
  Widget build(BuildContext context) => Center(child: Column(mainAxisSize: MainAxisSize.min, children: [const CircularProgressIndicator(), if (message != null) ...[const SizedBox(height: 16), Text(message!, style: const TextStyle(color: Colors.grey))]]));
}

/// 错误提示（可重试）
class ErrorRetryWidget extends StatelessWidget {
  final String message; final VoidCallback? onRetry;
  const ErrorRetryWidget({super.key, required this.message, this.onRetry});
  @override
  Widget build(BuildContext context) => Center(child: Padding(padding: const EdgeInsets.all(24), child: Column(mainAxisSize: MainAxisSize.min, children: [
    const Icon(Icons.wifi_off, size: 48, color: Colors.red), const SizedBox(height: 16),
    Text(message, textAlign: TextAlign.center, style: const TextStyle(color: Colors.red)),
    if (onRetry != null) ...[const SizedBox(height: 16), FilledButton.tonalIcon(onPressed: onRetry, icon: const Icon(Icons.refresh), label: const Text('重试'))],
  ])));
}

// ============================================================
// 骨架屏组件
// ============================================================

/// 单个 Shimmer 卡片（用于列表项等）
class ShimmerCard extends StatelessWidget {
  final double height; final double? width; final double borderRadius;
  const ShimmerCard({super.key, this.height = 80, this.width, this.borderRadius = 12});
  @override
  Widget build(BuildContext context) => Shimmer.fromColors(baseColor: Colors.grey[300]!, highlightColor: Colors.grey[100]!, child: Container(height: height, width: width, decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(borderRadius))));
}

/// Shimmer 列表（count 个骨架卡片）
class ShimmerList extends StatelessWidget {
  final int count; final double itemHeight;
  const ShimmerList({super.key, this.count = 6, this.itemHeight = 80});
  @override
  Widget build(BuildContext context) => Shimmer.fromColors(
    baseColor: Colors.grey[300]!, highlightColor: Colors.grey[100]!,
    child: ListView.builder(
      physics: const NeverScrollableScrollPhysics(), shrinkWrap: true,
      padding: const EdgeInsets.all(12),
      itemCount: count,
      itemBuilder: (_, i) => Padding(padding: const EdgeInsets.only(bottom: 8), child: Container(height: itemHeight, decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(12)))),
    ),
  );
}

/// Shimmer 科目网格
class ShimmerGrid extends StatelessWidget {
  final int count;
  const ShimmerGrid({super.key, this.count = 6});
  @override
  Widget build(BuildContext context) => Shimmer.fromColors(
    baseColor: Colors.grey[300]!, highlightColor: Colors.grey[100]!,
    child: GridView.builder(
      physics: const NeverScrollableScrollPhysics(), shrinkWrap: true,
      padding: const EdgeInsets.all(16),
      gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(crossAxisCount: 2, mainAxisSpacing: 16, crossAxisSpacing: 16, childAspectRatio: 1.1),
      itemCount: count,
      itemBuilder: (_, i) => Container(decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(16))),
    ),
  );
}

// ============================================================
// 空状态场景
// ============================================================

enum EmptyScene { questions, mistakes, favorites, subjects, search }

class SceneEmptyWidget extends StatelessWidget {
  final EmptyScene scene; final String? message; final String? actionLabel; final VoidCallback? onAction;
  const SceneEmptyWidget({super.key, required this.scene, this.message, this.actionLabel, this.onAction});

  static const _data = {
    EmptyScene.questions: <String, dynamic>{'icon': Icons.inbox_outlined, 'msg': '该科目暂无题目'},
    EmptyScene.mistakes: <String, dynamic>{'icon': Icons.celebration_outlined, 'msg': '全部掌握，暂无错题'},
    EmptyScene.favorites: <String, dynamic>{'icon': Icons.star_outline, 'msg': '快去收藏心仪的题目吧'},
    EmptyScene.subjects: <String, dynamic>{'icon': Icons.book_outlined, 'msg': '暂无科目'},
    EmptyScene.search: <String, dynamic>{'icon': Icons.search_off, 'msg': '未找到相关内容'},
  };

  @override
  Widget build(BuildContext context) {
    final d = _data[scene]!;
    return Center(child: Padding(padding: const EdgeInsets.all(24), child: Column(mainAxisSize: MainAxisSize.min, children: [
      Icon(d['icon'] as IconData, size: 64, color: Colors.grey[400]),
      const SizedBox(height: 16),
      Text(message ?? d['msg'] as String, style: const TextStyle(color: Colors.grey, fontSize: 16)),
      if (actionLabel != null && onAction != null) ...[const SizedBox(height: 16), FilledButton.tonal(onPressed: onAction, child: Text(actionLabel!))],
    ])));
  }
}

// ============================================================
// 动画工具
// ============================================================

/// 收藏动画（弹出缩放）
class FavoriteButton extends StatefulWidget {
  final bool isFavorited; final VoidCallback onTap; final double size;
  const FavoriteButton({super.key, required this.isFavorited, required this.onTap, this.size = 24});
  @override State<FavoriteButton> createState() => _FavoriteButtonState();
}
class _FavoriteButtonState extends State<FavoriteButton> with SingleTickerProviderStateMixin {
  late AnimationController _ctrl; late Animation<double> _anim;
  @override void initState() { super.initState(); _ctrl = AnimationController(vsync: this, duration: const Duration(milliseconds: 300)); _anim = CurvedAnimation(parent: _ctrl, curve: Curves.elasticOut); }
  @override void dispose() { _ctrl.dispose(); super.dispose(); }
  void _tap() { _ctrl.forward().then((_) => _ctrl.reverse()); widget.onTap(); }
  @override Widget build(BuildContext context) => GestureDetector(onTap: _tap, child: ScaleTransition(scale: _anim, child: Icon(widget.isFavorited ? Icons.favorite : Icons.favorite_border, color: widget.isFavorited ? Colors.red : null, size: widget.size)));
}

// ============================================================
// 音效与振动设置 Provider
// ============================================================

final soundEnabledProvider = StateNotifierProvider<SoundNotifier, bool>((ref) => SoundNotifier());
final vibrationEnabledProvider = StateNotifierProvider<VibrationNotifier, bool>((ref) => VibrationNotifier());

class SoundNotifier extends StateNotifier<bool> {
  SoundNotifier() : super(true) { _load(); }
  Future<void> _load() async { state = (await SharedPreferences.getInstance()).getBool('sound_enabled') ?? true; }
  Future<void> toggle() async { state = !state; await (await SharedPreferences.getInstance()).setBool('sound_enabled', state); }
}

class VibrationNotifier extends StateNotifier<bool> {
  VibrationNotifier() : super(true) { _load(); }
  Future<void> _load() async { state = (await SharedPreferences.getInstance()).getBool('vibration_enabled') ?? true; }
  Future<void> toggle() async { state = !state; await (await SharedPreferences.getInstance()).setBool('vibration_enabled', state); }
}

/// 触觉反馈工具（受开关控制）
void hapticIf(bool enabled, SystemSoundType type) {
  if (!enabled) return;
  switch (type) {
    case SystemSoundType.click: HapticFeedback.lightImpact();
    case SystemSoundType.alert: HapticFeedback.heavyImpact();
    default: HapticFeedback.mediumImpact();
  }
}

// ============================================================
// 选项卡片
// ============================================================

class OptionTile extends StatelessWidget {
  final String label; final String content; final bool isSelected; final bool? isCorrect; final bool? isWrong; final VoidCallback? onTap;
  const OptionTile({super.key, required this.label, required this.content, this.isSelected = false, this.isCorrect, this.isWrong, this.onTap});

  @override
  Widget build(BuildContext context) {
    final submitted = isCorrect != null || isWrong != null;
    Color? bg; Color? bc; String? suffix;
    if (submitted) { if (isCorrect == true) { bg = Colors.green[50]; bc = Colors.green; suffix = '✓'; } else if (isWrong == true) { bg = Colors.red[50]; bc = Colors.red; suffix = '✗'; } }
    else if (isSelected) { bg = Colors.blue[50]; bc = Colors.blue; }
    return GestureDetector(onTap: onTap, child: Container(
      width: double.infinity, margin: const EdgeInsets.only(bottom: 8), padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8), border: Border.all(color: bc ?? Colors.grey[300]!, width: isSelected ? 2 : 1)),
      child: Row(children: [
        Container(width: 28, height: 28, alignment: Alignment.center, decoration: BoxDecoration(shape: BoxShape.circle, color: isSelected || (submitted && isCorrect == true) ? (bc ?? Colors.blue) : Colors.transparent, border: Border.all(color: bc ?? Colors.grey[400]!)),
          child: Text(suffix ?? label, style: TextStyle(fontWeight: FontWeight.bold, color: isSelected || (submitted && isCorrect == true) ? Colors.white : Colors.grey[700], fontSize: 13))),
        const SizedBox(width: 12), Expanded(child: Text(content, style: const TextStyle(fontSize: 15))),
      ]),
    ));
  }
}

// ============================================================
// 题型标签 & 难度
// ============================================================

class QuestionTag extends StatelessWidget {
  final String type; const QuestionTag({super.key, required this.type});
  static const _l = {'single': '单选', 'multiple': '多选', 'judge': '判断', 'fill': '填空'};
  @override Widget build(BuildContext context) => Container(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2), decoration: BoxDecoration(color: Colors.blue[50], borderRadius: BorderRadius.circular(4)), child: Text(_l[type] ?? type, style: const TextStyle(fontSize: 12, color: Colors.blue)));
}

class DifficultyStars extends StatelessWidget {
  final int difficulty; const DifficultyStars({super.key, required this.difficulty});
  @override Widget build(BuildContext context) => Row(mainAxisSize: MainAxisSize.min, children: List.generate(5, (i) => Icon(i < difficulty ? Icons.star : Icons.star_border, size: 14, color: Colors.amber)));
}

// ============================================================
// 确认对话框
// ============================================================

Future<bool> showConfirmDialog(BuildContext context, {required String title, required String content, String confirmText = '确定', String cancelText = '取消', Color? confirmColor}) {
  return showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
    title: Text(title), content: Text(content),
    actions: [
      TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: Text(cancelText)),
      ElevatedButton(onPressed: () => Navigator.of(ctx).pop(true), style: confirmColor != null ? ElevatedButton.styleFrom(backgroundColor: confirmColor) : null,
        child: Text(confirmText, style: confirmColor != null ? const TextStyle(color: Colors.white) : null)),
    ],
  )).then((r) => r ?? false);
}

// ============================================================
// 选项打乱
// ============================================================

final shuffleOptionsProvider = StateNotifierProvider<ShuffleOptionsNotifier, bool>((ref) => ShuffleOptionsNotifier());

class ShuffleOptionsNotifier extends StateNotifier<bool> {
  ShuffleOptionsNotifier() : super(true) { _load(); }
  Future<void> _load() async { state = (await SharedPreferences.getInstance()).getBool('shuffle_options') ?? true; }
  Future<void> toggle() async { state = !state; await (await SharedPreferences.getInstance()).setBool('shuffle_options', state); }
  Future<void> set(bool v) async { state = v; await (await SharedPreferences.getInstance()).setBool('shuffle_options', v); }
}

/// 打乱选项的【行顺序】，保留每个选项 label 与其 content 的绑定。
/// 因此 correctAnswer 的 label 不会改变，本地判分与后端按 label 判分均安全。
List<Option> shuffleOptionRows(List<Option> options) {
  final list = List<Option>.from(options);
  final rng = Random();
  for (var i = list.length - 1; i > 0; i--) {
    final j = rng.nextInt(i + 1);
    final t = list[i]; list[i] = list[j]; list[j] = t;
  }
  return list;
}

// ============================================================
// 答案归一化 / 判分（与后端 examController 逻辑保持一致）
// ============================================================

/// 按题型归一化答案：多选忽略顺序、填空大小写/空格不敏感，其余转大写。
///
/// ⚠️ W1-3 之后本函数不再用于判分，仅保留给选中态比对使用。
///    多选归一化口径已同步后端 server/utils/scoring.js。
String normalizeQuizAnswer(String type, String answer) {
  final t = type;
  final s = (answer ?? '').trim();
  if (t == 'multiple') {
    // 旧实现只剔除空白，"A,B" 里的逗号会参与排序，与 "AB" 永不相等 —— 多选恒判错。
    // final parts = s.toUpperCase().replaceAll(RegExp(r'\s+'), '').split('')..sort();
    final parts = s.toUpperCase().replaceAll(RegExp(r'[^0-9A-Z\u4e00-\u9fa5]'), '').split('')..sort();
    return parts.join();
  }
  if (t == 'fill') {
    return s.toUpperCase().replaceAll(RegExp(r'\s+'), ' ');
  }
  return s.toUpperCase();
}

/// 判分：用户答案与正确答案是否一致
///
/// 🔴 W1-3 起禁止使用 —— 判分权威已收归后端。
/// 客户端判分的前提是后端把 correct_answer 下发到端上，而任何下发到端上的答案
/// 都能通过抓包或反编译读到，判分结果也可被篡改。现在 GET /questions/:id
/// 在未作答前不再返回 correct_answer，本函数已无有效输入。
///
/// 正确做法：调用 ApiService.answerQuestion()，消费后端返回的 is_correct。
/// 保留函数体仅为避免破坏潜在外部引用，当前项目内已无调用方。
@Deprecated('判分权威已收归后端，请改用 ApiService.answerQuestion()')
bool isQuizAnswerCorrect(String type, String userAnswer, String correctAnswer) =>
    normalizeQuizAnswer(type, userAnswer) == normalizeQuizAnswer(type, correctAnswer);

/// 多选题：由存储字符串（如 "AC"）还原选中集合
Set<String> selectedSetFromStored(String stored) =>
    Set<String>.from((stored ?? '').split('').where((c) => c.isNotEmpty));

/// 多选题：由选中集合生成存储字符串（去重、大写、排序拼接）
String formatMultipleAnswer(Set<String> set) {
  final list = set.map((s) => s.trim().toUpperCase()).where((s) => s.isNotEmpty).toList()..sort();
  return list.join();
}

// ============================================================
// 填空题答案编解码（与后端 server/utils/scoring.js 的 parseFillUserAnswer 口径一致）
// ============================================================

/// 填空答案编码：
///  - 单空（blankCount <= 1）：提交【裸字符串】（如 "0.5"），不包 JSON 数组，
///    避免内容以 '[' 开头被误判为数组（如数学区间 [0,1]、集合 [1,2,3]）。
///  - 多空（blankCount > 1）：提交 JSON 数组字符串（如 '["密度","S"]'）。
String encodeFillAnswer(List<String> blanks, int blankCount) {
  if (blankCount <= 1) {
    return blanks.isNotEmpty ? blanks.first : '';
  }
  return jsonEncode(blanks.map((e) => e).toList());
}

/// 填空答案解码（供回显到 N 个输入框 / 还原作答态）：
///  - 单空：直接包成 [raw]。
///  - 多空：尝试 JSON 解析数组；失败（误存裸串等）退化为 [raw] 并补齐到 blankCount。
List<String> decodeFillAnswer(String? raw, int blankCount) {
  final count = blankCount <= 1 ? 1 : blankCount;
  if (raw == null || raw.isEmpty) return List<String>.filled(count, '');
  if (blankCount <= 1) return [raw];
  try {
    final decoded = jsonDecode(raw);
    if (decoded is List) {
      final list = decoded.map((e) => e?.toString() ?? '').toList();
      while (list.length < count) list.add('');
      return list;
    }
  } catch (_) {
    // 非 JSON：退化为单串填充（兼容旧数据 / 误存的裸串）
  }
  final list = List<String>.filled(count, '');
  if (list.isNotEmpty) list[0] = raw;
  return list;
}
