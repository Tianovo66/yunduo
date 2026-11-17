import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/learning.dart';
import '../services/api_service.dart';

class QuizScreen extends ConsumerStatefulWidget {
  const QuizScreen({super.key});
  @override
  ConsumerState<QuizScreen> createState() => _QuizScreenState();
}

class _QuizScreenState extends ConsumerState<QuizScreen> {
  DailySet? _set;
  bool _loading = true;
  String? _error;
  String? _toast;
  int? _submittingId;
  final Map<int, Set<String>> _picks = {};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    setState(() { _loading = true; _error = null; });
    try {
      final r = await ref.read(apiServiceProvider).fetchDaily();
      if (r.isSuccess && mounted) setState(() => _set = r.data);
      else if (mounted) setState(() => _error = r.message);
    } catch (_) { if (mounted) setState(() => _error = '加载失败'); }
    if (mounted) setState(() => _loading = false);
  }

  void _showToast(String msg) {
    setState(() => _toast = msg);
    Future.delayed(const Duration(seconds: 2), () { if (mounted) setState(() => _toast = null); });
  }

  bool _isMultiple(DailyQuestion q) => q.questionType == 'multiple';
  bool _isOpen(DailyQuestion q) => q.questionType == 'blank' || q.questionType == 'essay' || q.questionType.contains('填空') || q.questionType.contains('开放');

  void _toggle(DailyQuestion q, String letter) {
    if (q.answered) return;
    final cur = _picks[q.questionId] ?? <String>{};
    if (_isMultiple(q)) {
      if (cur.contains(letter)) cur.remove(letter); else cur.add(letter);
    } else {
      cur.clear(); cur.add(letter);
    }
    setState(() => _picks[q.questionId] = cur);
  }

  Future<void> _submit(DailyQuestion q) async {
    final pick = _picks[q.questionId];
    if (pick == null || pick.isEmpty) { _showToast('请先选择答案'); return; }
    final userAnswer = pick.toList()..sort();
    final answer = userAnswer.join('');
    setState(() => _submittingId = q.questionId);
    try {
      // 🔴 方案 A（2026-08-08 拍板）：作答必带幂等流水号（后端 UNIQUE 去重）
      final r = await ref.read(apiServiceProvider).answerDaily(
        questionId: q.questionId,
        userAnswer: answer,
        clientUuid: 'd${q.questionId}-${DateTime.now().microsecondsSinceEpoch}',
      );
      if (r.isSuccess && r.data != null && mounted) {
        final res = r.data!;
        setState(() {
          _set = _set!.copyWithAnswer(q.questionId, answer, res.isCorrect, res.correctAnswer, res.setFinished);
        });
        _showToast(res.isCorrect ? '答对啦 🎉 +${res.gainedPoints}' : '答错了，看看正确答案');
      } else if (mounted) {
        _showToast(r.message);
      }
    } catch (_) { if (mounted) _showToast('提交失败'); }
    if (mounted) setState(() => _submittingId = null);
  }

  @override
  Widget build(BuildContext context) {
    final total = _set?.total ?? 0;
    final answered = _set?.answered ?? 0;
    final rate = total > 0 ? (answered / total * 100).round() : 0;
    final finished = _set?.finished ?? false;

    return Scaffold(
      appBar: AppBar(
        title: const Text('今日题目'),
        actions: [if (_set != null) Padding(padding: const EdgeInsets.only(right: 16), child: Text('$answered/$total · $rate%', style: const TextStyle(fontSize: 13, color: Colors.grey)))],
      ),
      body: Stack(children: [
        Column(children: [
          if (_set != null)
            Padding(padding: const EdgeInsets.all(12), child: LinearProgressIndicator(value: total > 0 ? answered / total : 0, minHeight: 6, backgroundColor: Colors.grey[200], valueColor: const AlwaysStoppedAnimation<Color>(Colors.lightBlue))),
          Expanded(child: _buildBody()),
        ]),
        if (_toast != null)
          Positioned(bottom: 24, left: 0, right: 0, child: Center(child: Container(padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8), decoration: BoxDecoration(color: Colors.black87, borderRadius: BorderRadius.circular(20)), child: Text(_toast!, style: const TextStyle(color: Colors.white, fontSize: 12))))),
      ]),
    );
  }

  Widget _buildBody() {
    if (_loading && _set == null) {
      return ListView(children: List.generate(3, (i) => Padding(padding: const EdgeInsets.all(12), child: Container(height: 140, decoration: BoxDecoration(color: Colors.grey[200], borderRadius: BorderRadius.circular(16))))));
    }
    if (_error != null) {
      return Center(child: Column(mainAxisSize: MainAxisSize.min, children: [const Icon(Icons.error_outline, size: 56, color: Colors.grey), const SizedBox(height: 12), Text(_error!), const SizedBox(height: 12), FilledButton(onPressed: _load, child: const Text('重试'))]));
    }
    if (_set == null) return const SizedBox();
    if (_set!.finished) {
      final correct = _set!.correct;
      final total = _set!.total;
      return Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
        const CircleAvatar(radius: 36, backgroundColor: Colors.lightBlue, child: Icon(Icons.celebration, color: Colors.white, size: 36)),
        const SizedBox(height: 16),
        const Text('今天的题都做完啦！', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
        const SizedBox(height: 6),
        Text('答对 $correct/$total · 正确率 ${total > 0 ? (correct / total * 100).round() : 0}%', style: const TextStyle(color: Colors.grey)),
        const SizedBox(height: 20),
        FilledButton(onPressed: () => context.go('/'), child: const Text('回到云朵对话')),
      ]));
    }
    return ListView.separated(
      padding: const EdgeInsets.all(12),
      itemCount: _set!.questions.length,
      separatorBuilder: (_, __) => const SizedBox(height: 12),
      itemBuilder: (_, i) => _QuestionCard(
        q: _set!.questions[i],
        picked: _picks[_set!.questions[i].questionId],
        submitting: _submittingId == _set!.questions[i].questionId,
        isMultiple: _isMultiple(_set!.questions[i]),
        isOpen: _isOpen(_set!.questions[i]),
        onPick: (l) => _toggle(_set!.questions[i], l),
        onSubmit: () => _submit(_set!.questions[i]),
      ),
    );
  }
}

class _QuestionCard extends StatelessWidget {
  final DailyQuestion q;
  final Set<String>? picked;
  final bool submitting;
  final bool isMultiple;
  final bool isOpen;
  final void Function(String) onPick;
  final VoidCallback onSubmit;

  const _QuestionCard({required this.q, this.picked, required this.submitting, required this.isMultiple, required this.isOpen, required this.onPick, required this.onSubmit});

  @override
  Widget build(BuildContext context) {
    final pickedSet = picked ?? (q.answered && q.studentAnswer != null ? q.studentAnswer!.split('').toSet() : <String>{});
    final letters = ['A', 'B', 'C', 'D', 'E', 'F'];
    return Card(shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: q.answered ? BorderSide(color: q.isCorrect == true ? Colors.green : Colors.red, width: 1) : BorderSide.none), child: Padding(padding: const EdgeInsets.all(14), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [
        Text('Q${q.seq}', style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Colors.lightBlue)),
        const SizedBox(width: 8),
        Expanded(child: Text(q.stem, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w500))),
        if (isMultiple && !q.answered) const Text('多选', style: TextStyle(fontSize: 10, color: Colors.grey)),
      ]),
      const SizedBox(height: 12),
      if (isOpen)
        Container(padding: const EdgeInsets.all(10), decoration: BoxDecoration(color: Colors.grey[100], borderRadius: BorderRadius.circular(12)), child: Text(q.questionType.contains('开放') || q.questionType.contains('essay') ? '开放/大题，提交后由教师批阅' : '计算/填空类题目，提交后核对', style: const TextStyle(fontSize: 12, color: Colors.grey)))
      else
        ...q.options.asMap().entries.map((e) {
          final letter = (e.value.label.isNotEmpty ? e.value.label : letters[e.key]).toUpperCase();
          final isPicked = pickedSet.contains(letter);
          final isCorrectLetter = q.answered && q.isCorrect != null && q.correctAnswer != null && q.correctAnswer!.toUpperCase().contains(letter);
          Color border = Colors.grey[300]!;
          Color bg = Colors.white;
          if (!q.answered && isPicked) { border = Colors.lightBlue; bg = Colors.lightBlue[50]!; }
          if (q.answered && q.isCorrect == false && isCorrectLetter) { border = Colors.green; bg = Colors.green[50]!; }
          if (q.answered && isPicked && q.isCorrect == false) { border = Colors.red; bg = Colors.red[50]!; }
          return Padding(padding: const EdgeInsets.only(bottom: 8), child: InkWell(onTap: q.answered ? null : () => onPick(letter), child: Container(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10), decoration: BoxDecoration(color: bg, border: Border.all(color: border), borderRadius: BorderRadius.circular(12)), child: Row(children: [
            Container(width: 24, height: 24, decoration: BoxDecoration(shape: BoxShape.circle, color: isPicked ? Colors.lightBlue : Colors.grey[200]), child: Center(child: Text(letter, style: TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: isPicked ? Colors.white : Colors.grey)))),
            const SizedBox(width: 10),
            Expanded(child: Text(e.value.content, style: const TextStyle(fontSize: 14))),
          ]))));
        }),
      const SizedBox(height: 6),
      Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
        if (q.answered)
          Text(isOpen ? '已提交' : (q.isCorrect == true ? '回答正确 ✓' : '正确答案：${q.correctAnswer}'), style: TextStyle(fontSize: 12, color: q.isCorrect == true ? Colors.green : isOpen ? Colors.grey : Colors.red))
        else
          const Text('选择后提交', style: TextStyle(fontSize: 12, color: Colors.grey)),
        if (!q.answered)
          FilledButton(onPressed: submitting ? null : onSubmit, child: submitting ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white)) : const Text('提交')),
      ]),
    ])));
  }
}
