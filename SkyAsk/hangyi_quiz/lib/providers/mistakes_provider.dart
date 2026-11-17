import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../models/mistake_item.dart';
import '../services/api_service.dart';

class MistakesState {
  final bool isLoading;
  final List<MistakeItem> mistakes;
  final int total; final int page; final int size; final int? kpId; final String? error;
  const MistakesState({this.isLoading = false, this.mistakes = const [], this.total = 0, this.page = 1, this.size = 20, this.kpId, this.error});
  bool get hasMore => page * size < total;
  MistakesState copyWith({bool? isLoading, List<MistakeItem>? mistakes, int? total, int? page, int? size, int? kpId, String? error}) =>
    MistakesState(isLoading: isLoading ?? this.isLoading, mistakes: mistakes ?? this.mistakes, total: total ?? this.total, page: page ?? this.page, size: size ?? this.size, kpId: kpId ?? this.kpId, error: error);
}

class MistakesNotifier extends StateNotifier<MistakesState> {
  final ApiService _api;
  MistakesNotifier(this._api) : super(const MistakesState());

  Future<void> loadMistakes({int? kpId}) async {
    state = state.copyWith(isLoading: true, page: 1, kpId: kpId, error: null);
    try {
      final r = await _api.fetchMistakes(kpId: kpId ?? state.kpId, page: 1, size: state.size);
      if (r.isSuccess && r.data != null) { final d = r.data!; state = MistakesState(mistakes: d.list, total: d.total, page: d.page, size: d.size, kpId: kpId); }
      else { state = state.copyWith(isLoading: false, error: r.message); }
    } catch (e) { state = state.copyWith(isLoading: false, error: '加载错题本失败: $e'); }
  }

  Future<String?> markMastered(int questionId) async {
    try { final r = await _api.markMistakeMastered(questionId); if (r.isSuccess) { state = state.copyWith(mistakes: state.mistakes.where((m) => m.question.id != questionId).toList(), total: state.total - 1); return null; } return r.message; }
    catch (e) { return '操作失败: $e'; }
  }

  /// 无限滚动加载更多
  Future<void> loadMore() async {
    if (state.isLoading || !state.hasMore) return;
    state = state.copyWith(isLoading: true);
    try {
      final np = state.page + 1; final r = await _api.fetchMistakes(kpId: state.kpId, page: np, size: state.size);
      if (r.isSuccess && r.data != null) { final d = r.data!; state = state.copyWith(isLoading: false, mistakes: [...state.mistakes, ...d.list], page: d.page, total: d.total); }
      else { state = state.copyWith(isLoading: false); }
    } catch (e) { state = state.copyWith(isLoading: false, error: '加载更多失败: $e'); }
  }
}

final mistakesProvider = StateNotifierProvider<MistakesNotifier, MistakesState>((ref) { final api = ref.watch(apiServiceProvider); return MistakesNotifier(api); });
