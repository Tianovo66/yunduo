import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../models/mistake_item.dart';
import '../providers/mistakes_provider.dart';
import '../providers/subjects_provider.dart';
import '../widgets/common_widgets.dart';

class MistakeScreen extends ConsumerStatefulWidget {
  const MistakeScreen({super.key});
  @override
  ConsumerState<MistakeScreen> createState() => _MistakeScreenState();
}

class _MistakeScreenState extends ConsumerState<MistakeScreen> {
  int? _selectedKpId;
  final _scrollCtrl = ScrollController();

  @override
  void initState() {
    super.initState();
    _scrollCtrl.addListener(_onScroll);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      ref.read(mistakesProvider.notifier).loadMistakes();
      ref.read(subjectsProvider.notifier).loadSubjects();
    });
  }

  void _onScroll() {
    if (!_scrollCtrl.hasClients) return;
    if (_scrollCtrl.position.pixels >= _scrollCtrl.position.maxScrollExtent - 300) {
      final s = ref.read(mistakesProvider);
      if (!s.isLoading && s.hasMore) ref.read(mistakesProvider.notifier).loadMore();
    }
  }

  @override
  void dispose() { _scrollCtrl.dispose(); super.dispose(); }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(mistakesProvider);
    final subjectsState = ref.watch(subjectsProvider);
    final isWide = MediaQuery.of(context).size.width > 600;

    final allKps = <int, String>{};
    for (final subj in subjectsState.subjects) {
      for (final ch in subj.chapters) {
        for (final kp in ch.knowledgePoints) allKps[kp.id] = kp.name;
      }
    }

    return Scaffold(
      appBar: AppBar(title: const Text('错题本'), actions: [if (state.mistakes.isNotEmpty) Center(child: Padding(padding: const EdgeInsets.only(right: 12), child: Text('共 ${state.total} 题', style: const TextStyle(fontSize: 13, color: Colors.grey))))]),
      body: Column(
        children: [
          if (allKps.isNotEmpty)
            Container(height: 48, padding: const EdgeInsets.symmetric(horizontal: 12), child: ListView(scrollDirection: Axis.horizontal, children: [
              _FilterChip(label: '全部', selected: _selectedKpId == null, onTap: () { setState(() => _selectedKpId = null); ref.read(mistakesProvider.notifier).loadMistakes(); }),
              ...allKps.entries.map((e) => _FilterChip(label: e.value, selected: _selectedKpId == e.key, onTap: () { setState(() => _selectedKpId = e.key); ref.read(mistakesProvider.notifier).loadMistakes(kpId: e.key); })),
            ])),
          Expanded(child: _buildList(state, isWide)),
        ],
      ),
    );
  }

  Widget _buildList(MistakesState state, bool isWide) {
    if (state.isLoading && state.mistakes.isEmpty) return const LoadingWidget(message: '加载错题本...');
    if (state.error != null && state.mistakes.isEmpty) return ErrorRetryWidget(message: state.error!, onRetry: () => ref.read(mistakesProvider.notifier).loadMistakes());
    if (state.mistakes.isEmpty) return const EmptyWidget(message: '暂无错题，继续保持！', icon: Icons.check_circle_outline);

    return ListView.builder(
      controller: _scrollCtrl,
      padding: const EdgeInsets.all(12),
      itemCount: state.mistakes.length + (state.isLoading ? 1 : 0),
      itemBuilder: (_, i) {
        if (i >= state.mistakes.length) return const Padding(padding: EdgeInsets.all(16), child: Center(child: SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2))));
        return _MistakeCard(item: state.mistakes[i], onTap: () => context.push('/questions/${state.mistakes[i].question.id}').then((_) => ref.read(mistakesProvider.notifier).loadMistakes(kpId: _selectedKpId)), onMaster: () => ref.read(mistakesProvider.notifier).markMastered(state.mistakes[i].question.id));
      },
    );
  }
}

class _FilterChip extends StatelessWidget {
  final String label; final bool selected; final VoidCallback onTap;
  const _FilterChip({required this.label, required this.selected, required this.onTap});
  @override
  Widget build(BuildContext context) {
    return Padding(padding: const EdgeInsets.symmetric(horizontal: 4), child: GestureDetector(onTap: onTap, child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      decoration: BoxDecoration(color: selected ? Colors.blue : Colors.grey[100], borderRadius: BorderRadius.circular(20), border: Border.all(color: selected ? Colors.blue : Colors.grey[300]!)),
      child: Text(label, style: TextStyle(fontSize: 13, color: selected ? Colors.white : Colors.black87, fontWeight: selected ? FontWeight.bold : FontWeight.normal)),
    )));
  }
}

class _MistakeCard extends StatelessWidget {
  final MistakeItem item; final VoidCallback onTap; final VoidCallback onMaster;
  const _MistakeCard({required this.item, required this.onTap, required this.onMaster});
  @override
  Widget build(BuildContext context) {
    final q = item.question;
    final labels = {'single': '单选', 'multiple': '多选', 'judge': '判断', 'fill': '填空'};
    return Card(margin: const EdgeInsets.symmetric(vertical: 4), child: InkWell(borderRadius: BorderRadius.circular(12), onTap: onTap, child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
      Row(children: [
        Container(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2), decoration: BoxDecoration(color: Colors.red[50], borderRadius: BorderRadius.circular(4)), child: Text(labels[q.questionType] ?? q.questionType, style: const TextStyle(fontSize: 11, color: Colors.red))),
        const SizedBox(width: 8),
        Container(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2), decoration: BoxDecoration(color: Colors.orange[50], borderRadius: BorderRadius.circular(4)), child: Text('错 ${item.wrongCount} 次', style: const TextStyle(fontSize: 11, color: Colors.orange))),
        const Spacer(),
        if (!item.mastered) SizedBox(height: 28, child: TextButton(onPressed: onMaster, style: TextButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 8), foregroundColor: Colors.green, textStyle: const TextStyle(fontSize: 12)), child: const Text('已掌握 ✓'))),
        if (item.mastered) const Icon(Icons.check_circle, color: Colors.green, size: 20),
      ]),
      const SizedBox(height: 6),
      Text(q.stem, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 14)),
    ]))));
  }
}
