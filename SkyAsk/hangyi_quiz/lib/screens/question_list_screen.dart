import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/question.dart';
import '../providers/questions_provider.dart';
import '../providers/subjects_provider.dart';
import '../widgets/common_widgets.dart';

class QuestionListScreen extends ConsumerStatefulWidget {
  final int subjectId; final String subjectName;
  const QuestionListScreen({super.key, required this.subjectId, required this.subjectName});
  @override
  ConsumerState<QuestionListScreen> createState() => _QuestionListScreenState();
}

class _QuestionListScreenState extends ConsumerState<QuestionListScreen> {
  final _scrollCtrl = ScrollController();
  final _searchCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _scrollCtrl.addListener(_onScroll);
    // 监听输入框变化以刷新清除按钮显隐
    _searchCtrl.addListener(() => setState(() {}));
    WidgetsBinding.instance.addPostFrameCallback((_) => ref.read(questionsProvider.notifier).loadQuestions(filter: QuestionFilter(subjectId: widget.subjectId)));
  }

  void _onScroll() {
    if (!_scrollCtrl.hasClients) return;
    if (_scrollCtrl.position.pixels >= _scrollCtrl.position.maxScrollExtent - 300) {
      final s = ref.read(questionsProvider);
      if (!s.isLoadingMore && !s.isLoading && s.hasMore) ref.read(questionsProvider.notifier).loadMore();
    }
  }

  void _onSearch(String raw) {
    final kw = raw.trim();
    final cur = ref.read(questionsProvider).filter.keyword ?? '';
    if (cur == kw) return; // 关键词未变则跳过
    ref.read(questionsProvider.notifier).loadQuestions(
      filter: QuestionFilter(subjectId: widget.subjectId, keyword: kw.isEmpty ? null : kw),
    );
  }

  @override
  void dispose() {
    _scrollCtrl.dispose();
    _searchCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(questionsProvider);
    final isWide = MediaQuery.of(context).size.width > 600;
    // 未传真实科目名（如直接深链进入）时，尝试从已加载的科目列表解析
    final subjectsState = ref.watch(subjectsProvider);
    String title = widget.subjectName;
    if (title == '题目' || title.isEmpty) {
      for (final s in subjectsState.subjects) {
        if (s.id == widget.subjectId) { title = s.name; break; }
      }
    }
    return Scaffold(
      appBar: AppBar(title: Text(title), actions: [TextButton.icon(onPressed: state.questions.isNotEmpty ? () => context.push('/exam', extra: {'subject_id': widget.subjectId, 'subject_name': title}) : null, icon: const Icon(Icons.quiz), label: const Text('考试模式'))]),
      body: _buildBody(state, isWide),
    );
  }

  Widget _buildBody(QuestionsState state, bool isWide) {
    if (state.isLoading && state.questions.isEmpty) return const Center(child: CircularProgressIndicator());
    if (state.error != null && state.questions.isEmpty) return Center(child: Column(mainAxisSize: MainAxisSize.min, children: [Text(state.error!, style: const TextStyle(color: Colors.red)), const SizedBox(height: 16), ElevatedButton(onPressed: () => ref.read(questionsProvider.notifier).loadQuestions(), child: const Text('重试'))]));

    final hasKeyword = (state.filter.keyword ?? '').isNotEmpty;
    return Column(children: [
      // 搜索栏
      Container(
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
        color: Colors.grey[100],
        child: TextField(
          controller: _searchCtrl,
          textInputAction: TextInputAction.search,
          onSubmitted: _onSearch,
          decoration: InputDecoration(
            hintText: '搜索题干关键词...',
            prefixIcon: const Icon(Icons.search, size: 20),
            suffixIcon: _searchCtrl.text.isNotEmpty
                ? IconButton(
                    icon: const Icon(Icons.clear, size: 18),
                    onPressed: () { _searchCtrl.clear(); _onSearch(''); },
                  )
                : null,
            isDense: true,
            filled: true,
            fillColor: Colors.white,
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(24), borderSide: BorderSide.none),
            contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          ),
        ),
      ),
      if (state.questions.isEmpty)
        Expanded(child: Center(child: Text(hasKeyword ? '未找到相关题目，换个关键词试试' : '暂无题目', style: const TextStyle(color: Colors.grey, fontSize: 16))))
      else ...[
        Container(padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8), color: Colors.grey[100], child: Row(children: [Text(hasKeyword ? '共 ${state.total} 题（搜索“${state.filter.keyword}”）' : '共 ${state.total} 题', style: const TextStyle(fontWeight: FontWeight.w500)), const Spacer(), if (state.isLoadingMore) const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))])),
        Expanded(child: ListView.builder(
          controller: _scrollCtrl,
          padding: const EdgeInsets.all(12),
          itemCount: state.questions.length + (state.isLoadingMore ? 1 : 0),
          itemBuilder: (_, i) {
            if (i >= state.questions.length) return const Padding(padding: EdgeInsets.all(16), child: Center(child: SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2))));
            return _QuestionCard(question: state.questions[i]);
          },
        )),
      ],
    ]);
  }
}

class _QuestionCard extends ConsumerWidget {
  final Question question; const _QuestionCard({required this.question});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Card(margin: const EdgeInsets.symmetric(vertical: 4), child: InkWell(borderRadius: BorderRadius.circular(12), onTap: () => context.push('/questions/${question.id}'), child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
      Row(children: [QuestionTag(type: question.questionType), const SizedBox(width: 8), DifficultyStars(difficulty: question.difficulty)]),
      const SizedBox(height: 6),
      Text(question.stem, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 14)),
    ]))));
  }
}
