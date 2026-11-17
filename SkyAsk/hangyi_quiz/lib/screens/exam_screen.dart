import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/question.dart';
import '../providers/exam_provider.dart';
import '../widgets/common_widgets.dart';

class ExamScreen extends ConsumerStatefulWidget {
  final int subjectId;
  final String subjectName;

  const ExamScreen({
    super.key,
    required this.subjectId,
    required this.subjectName,
  });

  @override
  ConsumerState<ExamScreen> createState() => _ExamScreenState();
}

class _ExamScreenState extends ConsumerState<ExamScreen> {
  final _pageCtrl = PageController();
  int _currentIndex = 0;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(examProvider.notifier).generateExam(
            subjectId: widget.subjectId,
            questionCount: 20,
          );
    });
  }

  @override
  void dispose() {
    _pageCtrl.dispose();
    super.dispose();
  }

  void _submitExam() {
    final state = ref.read(examProvider);
    if (!state.allAnswered) {
      final remaining = state.questionCount - state.answeredCount;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('还有 $remaining 题未作答')),
      );
      return;
    }

    showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('确认提交'),
        content: const Text('提交后将无法修改答案，确定提交吗？'),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('继续作答'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('提交'),
          ),
        ],
      ),
    ).then((confirm) {
      if (confirm == true) {
        ref.read(examProvider.notifier).submitExam();
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final examState = ref.watch(examProvider);
    final isWide = MediaQuery.of(context).size.width > 600;

    // 结果显示
    // 触觉反馈
    if (examState.status == ExamStatus.submitted && examState.result != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (ref.read(vibrationEnabledProvider)) {
          if (examState.result!.score >= 60) HapticFeedback.lightImpact(); else HapticFeedback.heavyImpact();
        }
      });
    }

    if (examState.status == ExamStatus.submitted && examState.result != null) {
      return _buildResultPage(examState, isWide);
    }

    // 加载中
    if (examState.status == ExamStatus.idle) {
      return Scaffold(
        appBar: AppBar(title: Text(widget.subjectName)),
        body: const Center(child: CircularProgressIndicator()),
      );
    }

    // 考试进行中
    return Scaffold(
      appBar: AppBar(
        title: Text(widget.subjectName),
        actions: [
          // 计时器
          Center(
            child: Padding(
              padding: const EdgeInsets.only(right: 12),
              child: _TimerWidget(seconds: examState.elapsedSeconds),
            ),
          ),
        ],
      ),
      body: isWide ? _buildWideLayout(examState) : _buildNarrowLayout(examState),
      bottomNavigationBar: examState.status == ExamStatus.taking
          ? SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Row(
                  children: [
                    // 题号导航
                    Expanded(
                      child: SizedBox(
                        height: 40,
                        child: ListView.builder(
                          scrollDirection: Axis.horizontal,
                          itemCount: examState.questionCount,
                          itemBuilder: (_, i) {
                            final q = examState.questions[i];
                            final answered =
                                examState.answers.containsKey(q.id);
                            return GestureDetector(
                              onTap: () {
                                _pageCtrl.animateToPage(
                                  i,
                                  duration: const Duration(milliseconds: 300),
                                  curve: Curves.easeInOut,
                                );
                              },
                              child: Container(
                                width: 32,
                                margin:
                                    const EdgeInsets.symmetric(horizontal: 2),
                                alignment: Alignment.center,
                                decoration: BoxDecoration(
                                  color: answered
                                      ? Colors.blue
                                      : Colors.grey[200],
                                  borderRadius: BorderRadius.circular(4),
                                ),
                                child: Text(
                                  '${i + 1}',
                                  style: TextStyle(
                                    color: answered ? Colors.white : Colors.black87,
                                    fontSize: 12,
                                    fontWeight: FontWeight.w500,
                                  ),
                                ),
                              ),
                            );
                          },
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    ElevatedButton(
                      onPressed: _submitExam,
                      style: ElevatedButton.styleFrom(
                        backgroundColor: Colors.blue[800],
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 20),
                      ),
                      child: const Text('提交'),
                    ),
                  ],
                ),
              ),
            )
          : null,
    );
  }

  Widget _buildNarrowLayout(ExamState state) {
    return Column(
      children: [
        // 进度条
        LinearProgressIndicator(
          value: state.questionCount > 0
              ? state.answeredCount / state.questionCount
              : 0,
          backgroundColor: Colors.grey[200],
        ),
        // 题目
        Expanded(
          child: PageView.builder(
            controller: _pageCtrl,
            onPageChanged: (i) => setState(() => _currentIndex = i),
            itemCount: state.questions.length,
            itemBuilder: (_, i) =>
                _QuestionPage(
                  question: state.questions[i],
                  selectedAnswer: state.answers[state.questions[i].id],
                  onSelect: (ans) {
                    ref
                        .read(examProvider.notifier)
                        .setAnswer(state.questions[i].id, ans);
                  },
                  index: i,
                  total: state.questions.length,
                ),
          ),
        ),
      ],
    );
  }

  Widget _buildWideLayout(ExamState state) {
    return Row(
      children: [
        // 侧边导航
        Container(
          width: 80,
          color: Colors.grey[50],
          child: GridView.builder(
            padding: const EdgeInsets.all(8),
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 4,
              mainAxisSpacing: 4,
              crossAxisSpacing: 4,
            ),
            itemCount: state.questionCount,
            itemBuilder: (_, i) {
              final q = state.questions[i];
              final answered = state.answers.containsKey(q.id);
              return GestureDetector(
                onTap: () {
                  _pageCtrl.animateToPage(
                    i,
                    duration: const Duration(milliseconds: 300),
                    curve: Curves.easeInOut,
                  );
                },
                child: Container(
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: answered ? Colors.blue : Colors.grey[200],
                    borderRadius: BorderRadius.circular(4),
                  ),
                  child: Text(
                    '${i + 1}',
                    style: TextStyle(
                      color: answered ? Colors.white : Colors.black87,
                      fontSize: 13,
                    ),
                  ),
                ),
              );
            },
          ),
        ),
        // 题目区域
        Expanded(
          child: Column(
            children: [
              LinearProgressIndicator(
                value: state.questionCount > 0
                    ? state.answeredCount / state.questionCount
                    : 0,
                backgroundColor: Colors.grey[200],
              ),
              Expanded(
                child: PageView.builder(
                  controller: _pageCtrl,
                  onPageChanged: (i) => setState(() => _currentIndex = i),
                  itemCount: state.questions.length,
                  itemBuilder: (_, i) =>
                      _QuestionPage(
                        question: state.questions[i],
                        selectedAnswer: state.answers[state.questions[i].id],
                        onSelect: (ans) {
                          ref
                              .read(examProvider.notifier)
                              .setAnswer(state.questions[i].id, ans);
                        },
                        index: i,
                        total: state.questions.length,
                      ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }

  Widget _buildResultPage(ExamState state, bool isWide) {
    final r = state.result!;
    return Scaffold(
      appBar: AppBar(
        title: const Text('考试结果'),
        automaticallyImplyLeading: false,
      ),
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Container(
            constraints: const BoxConstraints(maxWidth: 500),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.emoji_events, size: 80, color: Colors.amber),
                const SizedBox(height: 16),
                Text(
                  '${r.score} 分',
                  style: const TextStyle(
                    fontSize: 48,
                    fontWeight: FontWeight.bold,
                    color: Colors.blue,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  r.score >= 80
                      ? '优秀！'
                      : r.score >= 60
                          ? '合格'
                          : '继续努力',
                  style: const TextStyle(fontSize: 20, color: Colors.grey),
                ),
                const SizedBox(height: 24),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                  children: [
                    _StatItem(
                      label: '总题数',
                      value: '${r.total}',
                      color: Colors.blue,
                    ),
                    _StatItem(
                      label: '正确',
                      value: '${r.correctCount}',
                      color: Colors.green,
                    ),
                    _StatItem(
                      label: '错误',
                      value: '${r.wrongCount}',
                      color: Colors.red,
                    ),
                  ],
                ),
                const SizedBox(height: 32),
                SizedBox(
                  width: double.infinity,
                  height: 48,
                  child: ElevatedButton(
                    onPressed: () {
                      ref.read(examProvider.notifier).reset();
                      context.pop();
                    },
                    child: const Text('返回', style: TextStyle(fontSize: 16)),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

// ============================================================
// 子组件
// ============================================================

class _TimerWidget extends StatelessWidget {
  final int seconds; // 已用时间（秒）
  const _TimerWidget({required this.seconds});

  @override
  Widget build(BuildContext context) {
    final remaining = (kExamDurationSeconds - seconds).clamp(0, kExamDurationSeconds).toInt();
    final min = remaining ~/ 60;
    final sec = remaining % 60;
    final timeStr = '${min.toString().padLeft(2, '0')}:${sec.toString().padLeft(2, '0')}';
    final isUrgent = remaining <= 5 * 60; // 最后 5 分钟变红

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: isUrgent ? Colors.red[50] : Colors.grey[100],
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(
            Icons.timer,
            size: 18,
            color: isUrgent ? Colors.red : Colors.grey[700],
          ),
          const SizedBox(width: 4),
          Text(
            '剩余 $timeStr',
            style: TextStyle(
              fontSize: 14,
              fontWeight: FontWeight.bold,
              fontFamily: 'monospace',
              color: isUrgent ? Colors.red : Colors.black87,
            ),
          ),
        ],
      ),
    );
  }
}

class _StatItem extends StatelessWidget {
  final String label;
  final String value;
  final Color color;
  const _StatItem({
    required this.label,
    required this.value,
    required this.color,
  });

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Text(
          value,
          style: TextStyle(
            fontSize: 32,
            fontWeight: FontWeight.bold,
            color: color,
          ),
        ),
        Text(label, style: const TextStyle(color: Colors.grey)),
      ],
    );
  }
}

class _QuestionPage extends StatelessWidget {
  final Question question;
  final String? selectedAnswer;
  final ValueChanged<String> onSelect;
  final int index;
  final int total;

  const _QuestionPage({
    required this.question,
    required this.selectedAnswer,
    required this.onSelect,
    required this.index,
    required this.total,
  });

  @override
  Widget build(BuildContext context) {
    final isMultiple = question.questionType == 'multiple';
    final isFill = question.questionType == 'fill';
    final selectedSet = selectedSetFromStored(selectedAnswer ?? '');

    return SingleChildScrollView(
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // 题号
          Text(
            '第 ${index + 1} / $total 题',
            style: const TextStyle(
              color: Colors.grey,
              fontSize: 13,
            ),
          ),
          const SizedBox(height: 12),

          // 题干
          Text(
            question.stem,
            style: const TextStyle(fontSize: 16, height: 1.6),
          ),
          const SizedBox(height: 20),

          // 填空题：按 blankCount 渲染单/多输入框，提交串由 _FillInput 按题型编码（单空裸串 / 多空 JSON 数组串）
          if (isFill)
            _FillInput(
              blankCount: question.blankCount ?? 1,
              initialValue: selectedAnswer,
              enabled: true,
              onChanged: onSelect,
            )
          else ...[
            // 选项（单选 / 多选）
            ...question.options.map(
              (opt) {
                final isSelected = isMultiple
                    ? selectedSet.contains(opt.label)
                    : (selectedAnswer ?? '').trim().toUpperCase() == opt.label.toUpperCase();
                return GestureDetector(
                  onTap: () {
                    if (isMultiple) {
                      final next = Set<String>.from(selectedSet);
                      if (next.contains(opt.label)) {
                        next.remove(opt.label);
                      } else {
                        next.add(opt.label);
                      }
                      onSelect(formatMultipleAnswer(next));
                    } else {
                      onSelect(opt.label);
                    }
                  },
                  child: Container(
                    width: double.infinity,
                    margin: const EdgeInsets.only(bottom: 8),
                    padding:
                        const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                    decoration: BoxDecoration(
                      color: isSelected ? Colors.blue[50] : null,
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(
                        color: isSelected ? Colors.blue : Colors.grey[300]!,
                        width: isSelected ? 2 : 1,
                      ),
                    ),
                    child: Row(
                      children: [
                        Container(
                          width: 28,
                          height: 28,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: isSelected ? Colors.blue : Colors.transparent,
                            border: Border.all(
                              color: isSelected ? Colors.blue : Colors.grey[400]!,
                            ),
                          ),
                          child: Text(
                            isMultiple && isSelected ? '✓' : opt.label,
                            style: TextStyle(
                              color: isSelected ? Colors.white : Colors.grey[700],
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Text(
                            opt.content,
                            style: const TextStyle(fontSize: 15),
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
            if (isMultiple)
              const Padding(
                padding: EdgeInsets.only(top: 4),
                child: Text('多选题：可同时选择多个选项', style: TextStyle(fontSize: 12, color: Colors.grey)),
              ),
          ],
        ],
      ),
    );
  }
}

// ============================================================
// 填空题作答输入（单空 / 多空统一）
// 🔴 R3：按 blankCount 渲染 1 个或 N 个输入框；每次变更都把答案编码为提交串上报：
//    - 单空 → 裸字符串
//    - 多空 → JSON 数组字符串（与后端 utils/scoring.js 的 parseFillUserAnswer 口径一致）
// 用显式 TextEditingController 管理，避免 Stateless 下 initialValue 重建丢字。
// ============================================================

class _FillInput extends StatefulWidget {
  final int blankCount;
  final String? initialValue;
  final ValueChanged<String> onChanged;
  final bool enabled;
  const _FillInput({required this.blankCount, this.initialValue, required this.onChanged, this.enabled = true});
  @override State<_FillInput> createState() => _FillInputState();
}

class _FillInputState extends State<_FillInput> {
  late List<TextEditingController> _ctrls;

  @override void initState() {
    super.initState();
    final initial = decodeFillAnswer(widget.initialValue, widget.blankCount);
    _ctrls = List.generate(widget.blankCount <= 1 ? 1 : widget.blankCount, (i) => TextEditingController(text: initial[i]));
  }

  @override void dispose() {
    _ctrls.forEach((c) => c.dispose());
    super.dispose();
  }

  void _sync() => widget.onChanged(encodeFillAnswer(_ctrls.map((c) => c.text).toList(), widget.blankCount));

  @override Widget build(BuildContext context) {
    if (widget.blankCount <= 1) {
      return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        TextFormField(
          controller: _ctrls[0],
          enabled: widget.enabled,
          onChanged: (_) => _sync(),
          maxLines: 3,
          decoration: const InputDecoration(hintText: '请输入你的答案...', border: OutlineInputBorder(borderRadius: BorderRadius.circular(8))),
        ),
        const SizedBox(height: 8),
        const Text('填空题：输入答案后即可提交', style: TextStyle(fontSize: 12, color: Colors.grey)),
      ]);
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      ...List.generate(widget.blankCount, (i) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextFormField(
          controller: _ctrls[i],
          enabled: widget.enabled,
          onChanged: (_) => _sync(),
          decoration: InputDecoration(
            labelText: '第 ${i + 1} 空',
            hintText: '请输入第 ${i + 1} 空答案',
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
          ),
        ),
      )),
      const SizedBox(height: 8),
      const Text('填空题：逐空作答后即可提交', style: TextStyle(fontSize: 12, color: Colors.grey)),
    ]);
  }
}
