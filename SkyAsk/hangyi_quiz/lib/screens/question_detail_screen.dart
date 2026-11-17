import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/question.dart';
import '../providers/questions_provider.dart';
import '../services/api_service.dart';
import '../widgets/common_widgets.dart';

class QuestionDetailScreen extends ConsumerStatefulWidget {
  final int questionId;
  const QuestionDetailScreen({super.key, required this.questionId});
  @override
  ConsumerState<QuestionDetailScreen> createState() => _QuestionDetailScreenState();
}

class _QuestionDetailScreenState extends ConsumerState<QuestionDetailScreen> {
  Question? _question;
  String? _selectedAnswer;
  bool _submitted = false, _isCorrect = false, _isFavorited = false, _loading = true;
  String? _error;
  // 后端判分返回的正确答案与解析。未作答前后端不下发，只能等提交后拿到。
  String _revealedAnswer = '';
  String _revealedExplanation = '';
  // 提交中标志：防止网络往返期间重复点击造成重复落库
  bool _submitting = false;
  // 🔴 R3：多空填空的 N 个输入框控制器（blankCount > 1 时使用；单空复用 _selectedAnswer 单串）
  List<TextEditingController>? _fillCtrls;

  @override void initState() { super.initState(); _loadQuestion(); }

  @override void dispose() {
    _fillCtrls?.forEach((c) => c.dispose());
    super.dispose();
  }

  void _disposeFillCtrls() {
    _fillCtrls?.forEach((c) => c.dispose());
    _fillCtrls = null;
  }

  /// 多空填空：把各输入框文本按题型编码为提交串（单空裸串 / 多空 JSON 数组串）
  String _encodeFill(Question q) {
    final blankCount = q.blankCount ?? 1;
    if (blankCount <= 1) return _selectedAnswer ?? '';
    if (_fillCtrls == null) return _selectedAnswer ?? '';
    return encodeFillAnswer(_fillCtrls!.map((c) => c.text).toList(), blankCount);
  }

  Future<void> _loadQuestion() async {
    setState(() => _loading = true);
    try {
      var q = await ref.read(questionsProvider.notifier).fetchDetail(widget.questionId);
      if (q != null) {
        final prefs = await SharedPreferences.getInstance();
        // 行洗牌打乱选项（label 跟随 content，correctAnswer 无需重映射，判分安全）
        if (prefs.getBool('shuffle_options') ?? true) {
          q = Question(id: q.id, stem: q.stem, questionType: q.questionType, difficulty: q.difficulty,
            correctAnswer: q.correctAnswer, explanation: q.explanation, knowledgePointId: q.knowledgePointId,
            knowledgePointName: q.knowledgePointName, blankCount: q.blankCount, createdAt: q.createdAt, favorited: q.favorited,
            answered: q.answered, lastAnswer: q.lastAnswer, lastIsCorrect: q.lastIsCorrect,
            options: shuffleOptionRows(q.options));
        }
        // 已作答过的题（错题复盘 / 收藏回看）直接还原作答态与答案，
        // 此时后端才会下发 correct_answer / explanation。
        final qq = q;
        // 🔴 R3：多空填空按 blankCount 初始化 N 个输入框控制器（从已作答答案回显）
        _disposeFillCtrls();
        if (qq.questionType == 'fill' && (qq.blankCount ?? 1) > 1) {
          final initial = decodeFillAnswer(qq.lastAnswer, qq.blankCount!);
          _fillCtrls = List.generate(qq.blankCount!, (i) => TextEditingController(text: initial[i]));
        }
        setState(() {
          _question = qq;
          _isFavorited = qq.favorited;
          _loading = false;
          if (qq.answered) {
            _submitted = true;
            _selectedAnswer = qq.lastAnswer;
            _isCorrect = qq.lastIsCorrect == true;
            _revealedAnswer = qq.correctAnswer ?? '';
            _revealedExplanation = qq.explanation ?? '';
          } else {
            _submitted = false;
            _selectedAnswer = null;
            _isCorrect = false;
            _revealedAnswer = '';
            _revealedExplanation = '';
          }
        });
      } else { setState(() { _error = '题目不存在'; _loading = false; }); }
    } catch (e) { setState(() { _error = '加载失败: $e'; _loading = false; }); }
  }

  Future<void> _submitAnswer() async {
    if (_question == null || _selectedAnswer == null || _selectedAnswer!.trim().isEmpty) return;
    if (_submitting) return;
    // ❌ 旧实现：客户端自行判分。前置条件是后端把 correct_answer 下发到端上，
    //    等于把答案交给了可抓包、可反编译的环境，判分结果也可被篡改。
    // final correct = isQuizAnswerCorrect(_question!.questionType, _selectedAnswer!, _question!.correctAnswer ?? '');
    // setState(() { _submitted = true; _isCorrect = correct; });
    //
    // ✅ 新实现：提交给后端判分，消费后端返回的 is_correct。
    setState(() => _submitting = true);
    try {
      // client_uuid 幂等键：网络抖动重发不会重复计入错题本
      final clientUuid = 'q${widget.questionId}-${DateTime.now().microsecondsSinceEpoch}';
      // 🔴 R3：填空多空按题型编码（单空裸串 / 多空 JSON 数组串），其余题型仍为单串
      final answer = _encodeFill(_question!);
      final r = await ref.read(apiServiceProvider).answerQuestion(
        widget.questionId, answer, clientUuid: clientUuid);
      if (!r.isSuccess || r.data == null) {
        throw Exception(r.message.isNotEmpty ? r.message : '判分失败');
      }
      final correct = r.data!['is_correct'] == true;
      setState(() {
        _submitted = true;
        _isCorrect = correct;
        _revealedAnswer = (r.data!['correct_answer'] as String?) ?? '';
        _revealedExplanation = (r.data!['explanation'] as String?) ?? '';
        _submitting = false;
      });
      // 触觉反馈
      if (ref.read(vibrationEnabledProvider)) {
        if (correct) HapticFeedback.lightImpact(); else HapticFeedback.heavyImpact();
      }
    } catch (e) {
      // 判分失败时保持未提交态，允许用户重试；绝不本地兜底判分
      setState(() => _submitting = false);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('提交失败：$e')));
      }
    }
  }

  Future<void> _toggleFavorite() async {
    try {
      final r = await ref.read(apiServiceProvider).toggleFavorite(widget.questionId);
      if (r.isSuccess && r.data != null) setState(() => _isFavorited = r.data!['favorited'] == true);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final isWide = MediaQuery.of(context).size.width > 600;
    return Scaffold(
      appBar: AppBar(title: const Text('题目详情'), actions: [_question != null ? IconButton(icon: Icon(_isFavorited ? Icons.favorite : Icons.favorite_border, color: _isFavorited ? Colors.red : null), onPressed: _toggleFavorite) : const SizedBox()]),
      body: _loading ? const Center(child: ShimmerCard(height: 300, width: double.infinity))
          : _error != null ? Center(child: Column(mainAxisSize: MainAxisSize.min, children: [Text(_error!, style: const TextStyle(color: Colors.red)), const SizedBox(height: 16), ElevatedButton(onPressed: _loadQuestion, child: const Text('重试'))]))
          : _question == null ? const Center(child: Text('题目不存在'))
          : SingleChildScrollView(padding: EdgeInsets.all(isWide ? 32 : 16), child: Center(child: Container(constraints: const BoxConstraints(maxWidth: 800), child: _buildContent(_question!)))));
  }

  /// 🔴 R3：填空题作答区。
  ///  - 单空（blankCount <= 1）：单输入框，提交裸串。
  ///  - 多空（blankCount > 1）：N 个输入框，提交时编码为 JSON 数组串（与后端 parseFillUserAnswer 口径一致）。
  List<Widget> _buildFill(Question q) {
    final blankCount = q.blankCount ?? 1;
    if (blankCount <= 1) {
      return [
        TextFormField(
          initialValue: _selectedAnswer ?? '',
          enabled: !_submitted,
          onChanged: (v) => setState(() => _selectedAnswer = v),
          maxLines: 3,
          decoration: InputDecoration(hintText: '请输入你的答案...', border: OutlineInputBorder(borderRadius: BorderRadius.circular(8))),
        ),
        if (_submitted) Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Text('正确答案：$_revealedAnswer', style: TextStyle(color: _isCorrect ? Colors.green : Colors.red)),
        ),
      ];
    }
    // 多空：渲染 N 个输入框（控制器已在 _loadQuestion 中按 blankCount 初始化）
    return [
      ...List.generate(blankCount, (i) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextFormField(
          controller: _fillCtrls![i],
          enabled: !_submitted,
          onChanged: (_) => setState(() => _selectedAnswer = _encodeFill(q)),
          decoration: InputDecoration(
            labelText: '第 ${i + 1} 空',
            hintText: '请输入第 ${i + 1} 空答案',
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
          ),
        ),
      )),
      if (_submitted) Padding(
        padding: const EdgeInsets.only(top: 8),
        child: Text('正确答案：$_revealedAnswer', style: TextStyle(color: _isCorrect ? Colors.green : Colors.red)),
      ),
    ];
  }

  Widget _buildContent(Question q) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    Wrap(spacing: 8, runSpacing: 4, children: [QuestionTag(type: q.questionType), const SizedBox(width: 4), DifficultyStars(difficulty: q.difficulty), if (q.knowledgePointName != null) Container(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2), decoration: BoxDecoration(color: Colors.teal[50], borderRadius: BorderRadius.circular(4)), child: Text(q.knowledgePointName!, style: const TextStyle(fontSize: 12, color: Colors.teal)))]),
    const SizedBox(height: 16),
    Text(q.stem, style: const TextStyle(fontSize: 16, height: 1.6)),
    const SizedBox(height: 24),
    if (q.questionType == 'fill')
      ..._buildFill(q)
    else
      ...q.options.map((opt) {
        final isMultiple = q.questionType == 'multiple';
        final isSelected = isMultiple
            ? selectedSetFromStored(_selectedAnswer ?? '').contains(opt.label)
            : (_selectedAnswer ?? '').toUpperCase() == opt.label.toUpperCase();
        // 正确选项高亮同样以后端返回的 _revealedAnswer 为准。
        // 多选做一次剔除分隔符的归一，兼容 "A,B" / "A、B" 等写法，
        // 与后端 utils/scoring.js 的 normalizeAnswer 口径保持一致。
        // final isCorrectOpt = _submitted && (isMultiple
        //     ? (q.correctAnswer ?? '').toUpperCase().split('').contains(opt.label.toUpperCase())
        //     : opt.label == q.correctAnswer);
        final normalizedCorrect = _revealedAnswer.toUpperCase().replaceAll(RegExp(r'[^0-9A-Z\u4e00-\u9fa5]'), '');
        final isCorrectOpt = _submitted && (isMultiple
            ? normalizedCorrect.contains(opt.label.toUpperCase())
            : opt.label.toUpperCase() == normalizedCorrect);
        final isWrongOpt = _submitted && isSelected && !isCorrectOpt;
        return OptionTile(
          label: opt.label, content: opt.content, isSelected: isSelected,
          isCorrect: _submitted ? isCorrectOpt : null, isWrong: _submitted ? isWrongOpt : null,
          onTap: _submitted ? null : () => setState(() {
            if (isMultiple) {
              final set = selectedSetFromStored(_selectedAnswer ?? '');
              if (set.contains(opt.label)) { set.remove(opt.label); } else { set.add(opt.label); }
              _selectedAnswer = formatMultipleAnswer(set);
            } else {
              _selectedAnswer = opt.label;
            }
          }),
        );
      }),
    const SizedBox(height: 24),
    if (!_submitted) SizedBox(width: double.infinity, height: 48, child: ElevatedButton(onPressed: (_selectedAnswer == null || _selectedAnswer!.trim().isEmpty || _submitting) ? null : _submitAnswer, child: Text(_submitting ? '判分中…' : '提交答案', style: const TextStyle(fontSize: 16))))
    else ...[_ResultBanner(isCorrect: _isCorrect), const SizedBox(height: 16),
      // if (q.explanation != null && ...) —— 解析同样改为消费后端返回值
      if (_revealedExplanation.isNotEmpty) ...[const Text('📝 解析', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)), const SizedBox(height: 8), Container(width: double.infinity, padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: Colors.grey[50], borderRadius: BorderRadius.circular(8), border: Border.all(color: Colors.grey[200]!)), child: Text(_revealedExplanation, style: const TextStyle(height: 1.6, fontSize: 14)))],
      const SizedBox(height: 16),
      SizedBox(width: double.infinity, height: 44, child: OutlinedButton.icon(onPressed: () => context.push('/ai/${widget.questionId}', extra: {'stem': q.stem, 'type': q.questionType}), icon: const Icon(Icons.auto_awesome), label: const Text('🤖 问 AI 助手'), style: OutlinedButton.styleFrom(foregroundColor: Colors.deepPurple, side: const BorderSide(color: Colors.deepPurple)))),
    ],
  ]);
}

class _ResultBanner extends StatelessWidget {
  final bool isCorrect; const _ResultBanner({required this.isCorrect});
  @override Widget build(BuildContext context) => Container(width: double.infinity, padding: const EdgeInsets.all(12), decoration: BoxDecoration(color: isCorrect ? Colors.green[50] : Colors.red[50], borderRadius: BorderRadius.circular(8), border: Border.all(color: isCorrect ? Colors.green : Colors.red)),
    child: Row(children: [Icon(isCorrect ? Icons.check_circle : Icons.cancel, color: isCorrect ? Colors.green : Colors.red, size: 28), const SizedBox(width: 12), Text(isCorrect ? '回答正确！' : '回答错误', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: isCorrect ? Colors.green[800] : Colors.red[800]))]));
}
