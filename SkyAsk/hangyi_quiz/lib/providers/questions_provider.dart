import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/question.dart';
import '../services/api_service.dart';

// ============================================================
// 题目筛选条件
// ============================================================

class QuestionFilter {
  final int? subjectId;
  final int? chapterId;
  final int? kpId;
  final int? difficulty;
  final String? type;
  final String? keyword;

  const QuestionFilter({
    this.subjectId,
    this.chapterId,
    this.kpId,
    this.difficulty,
    this.type,
    this.keyword,
  });

  QuestionFilter copyWith({
    int? subjectId,
    int? chapterId,
    int? kpId,
    int? difficulty,
    String? type,
    String? keyword,
  }) {
    return QuestionFilter(
      subjectId: subjectId ?? this.subjectId,
      chapterId: chapterId ?? this.chapterId,
      kpId: kpId ?? this.kpId,
      difficulty: difficulty ?? this.difficulty,
      type: type ?? this.type,
      keyword: keyword ?? this.keyword,
    );
  }
}

// ============================================================
// 题目列表状态
// ============================================================

class QuestionsState {
  final bool isLoading;
  final bool isLoadingMore;
  final List<Question> questions;
  final int total;
  final int page;
  final int size;
  final QuestionFilter filter;
  final String? error;

  const QuestionsState({
    this.isLoading = false,
    this.isLoadingMore = false,
    this.questions = const [],
    this.total = 0,
    this.page = 1,
    this.size = 20,
    this.filter = const QuestionFilter(),
    this.error,
  });

  bool get hasMore => page * size < total;

  QuestionsState copyWith({
    bool? isLoading,
    bool? isLoadingMore,
    List<Question>? questions,
    int? total,
    int? page,
    int? size,
    QuestionFilter? filter,
    String? error,
  }) {
    return QuestionsState(
      isLoading: isLoading ?? this.isLoading,
      isLoadingMore: isLoadingMore ?? this.isLoadingMore,
      questions: questions ?? this.questions,
      total: total ?? this.total,
      page: page ?? this.page,
      size: size ?? this.size,
      filter: filter ?? this.filter,
      error: error,
    );
  }
}

class QuestionsNotifier extends StateNotifier<QuestionsState> {
  final ApiService _api;

  QuestionsNotifier(this._api) : super(const QuestionsState());

  /// 加载题目列表（重置）
  Future<void> loadQuestions({QuestionFilter? filter}) async {
    final f = filter ?? state.filter;
    state = state.copyWith(isLoading: true, page: 1, filter: f, error: null);
    try {
      final result = await _api.fetchQuestions(
        subjectId: f.subjectId,
        chapterId: f.chapterId,
        kpId: f.kpId,
        difficulty: f.difficulty,
        type: f.type,
        keyword: f.keyword,
        page: 1,
        size: state.size,
      );
      if (result.isSuccess && result.data != null) {
        final data = result.data!;
        state = QuestionsState(
          questions: data.list,
          total: data.total,
          page: data.page,
          size: data.size,
          filter: f,
        );
      } else {
        state = state.copyWith(isLoading: false, error: result.message);
      }
    } catch (e) {
      state = state.copyWith(isLoading: false, error: '加载题目失败: $e');
    }
  }

  /// 加载更多（分页）
  Future<void> loadMore() async {
    if (state.isLoading || state.isLoadingMore || !state.hasMore) return;
    state = state.copyWith(isLoadingMore: true);
    try {
      final nextPage = state.page + 1;
      final result = await _api.fetchQuestions(
        subjectId: state.filter.subjectId,
        chapterId: state.filter.chapterId,
        kpId: state.filter.kpId,
        difficulty: state.filter.difficulty,
        type: state.filter.type,
        keyword: state.filter.keyword,
        page: nextPage,
        size: state.size,
      );
      if (result.isSuccess && result.data != null) {
        final data = result.data!;
        state = state.copyWith(
          isLoadingMore: false,
          questions: [...state.questions, ...data.list],
          page: data.page,
          total: data.total,
        );
      } else {
        state = state.copyWith(isLoadingMore: false);
      }
    } catch (e) {
      state = state.copyWith(isLoadingMore: false, error: '加载更多失败: $e');
    }
  }

  /// 获取题目详情
  Future<Question?> fetchDetail(int id) async {
    try {
      final result = await _api.fetchQuestionDetail(id);
      if (result.isSuccess) return result.data;
    } catch (_) {}
    return null;
  }
}

final questionsProvider =
    StateNotifierProvider<QuestionsNotifier, QuestionsState>((ref) {
  final api = ref.watch(apiServiceProvider);
  return QuestionsNotifier(api);
});
