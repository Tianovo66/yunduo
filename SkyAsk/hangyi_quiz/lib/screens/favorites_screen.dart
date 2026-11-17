import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/question.dart';
import '../services/api_service.dart';
import '../widgets/common_widgets.dart';

class FavoritesScreen extends ConsumerStatefulWidget {
  const FavoritesScreen({super.key});
  @override
  ConsumerState<FavoritesScreen> createState() => _FavoritesScreenState();
}

class _FavoritesScreenState extends ConsumerState<FavoritesScreen> {
  List<Question> _questions = [];
  bool _isLoading = false, _isLoadingMore = false;
  String? _error;
  int _total = 0, _page = 1;
  static const int _size = 20;
  final _scrollCtrl = ScrollController();

  @override
  void initState() { super.initState(); _scrollCtrl.addListener(_onScroll); _loadFavorites(); }

  void _onScroll() {
    if (!_scrollCtrl.hasClients || _isLoadingMore) return;
    if (_scrollCtrl.position.pixels >= _scrollCtrl.position.maxScrollExtent - 300 && _page * _size < _total) _loadMore();
  }

  Future<void> _loadFavorites() async {
    setState(() { _isLoading = true; _error = null; _page = 1; });
    try {
      final r = await ref.read(apiServiceProvider).fetchFavorites(page: 1, size: _size);
      if (r.isSuccess && r.data != null) { final d = r.data!; setState(() { _questions = d.list; _total = d.total; _page = d.page; _isLoading = false; }); }
      else { setState(() { _error = r.message; _isLoading = false; }); }
    } catch (e) { setState(() { _error = '加载失败: $e'; _isLoading = false; }); }
  }

  Future<void> _loadMore() async {
    setState(() => _isLoadingMore = true);
    try {
      final r = await ref.read(apiServiceProvider).fetchFavorites(page: _page + 1, size: _size);
      if (r.isSuccess && r.data != null) { final d = r.data!; setState(() { _questions = [..._questions, ...d.list]; _total = d.total; _page = d.page; _isLoadingMore = false; }); }
      else { setState(() => _isLoadingMore = false); }
    } catch (e) { setState(() => _isLoadingMore = false); }
  }

  Future<void> _unfavorite(int questionId) async {
    final confirmed = await showConfirmDialog(context, title: '取消收藏', content: '确定要移除这道题吗？', confirmText: '移除', confirmColor: Colors.red);
    if (!confirmed || !mounted) return;
    try {
      final r = await ref.read(apiServiceProvider).toggleFavorite(questionId);
      if (r.isSuccess) { setState(() { _questions.removeWhere((q) => q.id == questionId); _total--; }); if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('已取消收藏'), duration: Duration(seconds: 1))); }
    } catch (e) { if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('操作失败: $e'), backgroundColor: Colors.red)); }
  }

  @override
  void dispose() { _scrollCtrl.dispose(); super.dispose(); }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('我的收藏'), actions: [_questions.isNotEmpty ? Center(child: Padding(padding: const EdgeInsets.only(right: 12), child: Text('共 $_total 题', style: const TextStyle(fontSize: 13, color: Colors.grey)))) : const SizedBox()]),
      body: _isLoading && _questions.isEmpty ? const LoadingWidget(message: '加载收藏列表...')
          : _error != null && _questions.isEmpty ? ErrorRetryWidget(message: _error!, onRetry: _loadFavorites)
          : _questions.isEmpty ? const EmptyWidget(message: '还没有收藏题目')
          : RefreshIndicator(onRefresh: _loadFavorites, child: ListView.builder(
              controller: _scrollCtrl,
              padding: const EdgeInsets.all(12),
              itemCount: _questions.length + (_isLoadingMore ? 1 : 0),
              itemBuilder: (_, i) {
                if (i >= _questions.length) return const Padding(padding: EdgeInsets.all(16), child: Center(child: SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2))));
                final q = _questions[i];
                return Card(margin: const EdgeInsets.symmetric(vertical: 4), child: InkWell(borderRadius: BorderRadius.circular(12), onTap: () => context.push('/questions/${q.id}'), child: Padding(padding: const EdgeInsets.all(12), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Container(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2), decoration: BoxDecoration(color: Colors.blue[50], borderRadius: BorderRadius.circular(4)), child: Text({'single':'单选','multiple':'多选','judge':'判断','fill':'填空'}[q.questionType] ?? q.questionType, style: const TextStyle(fontSize: 11, color: Colors.blue))),
                    const Spacer(),
                    IconButton(icon: const Icon(Icons.favorite, color: Colors.red, size: 20), onPressed: () => _unfavorite(q.id), tooltip: '取消收藏', padding: EdgeInsets.zero, constraints: const BoxConstraints(minWidth: 32, minHeight: 32)),
                  ]),
                  const SizedBox(height: 6),
                  Text(q.stem, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 14)),
                ]))));
              },
            )),
    );
  }
}
