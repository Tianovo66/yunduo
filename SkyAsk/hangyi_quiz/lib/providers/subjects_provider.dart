import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/subject.dart';
import '../services/api_service.dart';

// ============================================================
// 科目树状态
// ============================================================

class SubjectsState {
  final bool isLoading;
  final List<Subject> subjects;
  final String? error;

  const SubjectsState({
    this.isLoading = false,
    this.subjects = const [],
    this.error,
  });

  SubjectsState copyWith({
    bool? isLoading,
    List<Subject>? subjects,
    String? error,
  }) {
    return SubjectsState(
      isLoading: isLoading ?? this.isLoading,
      subjects: subjects ?? this.subjects,
      error: error,
    );
  }
}

class SubjectsNotifier extends StateNotifier<SubjectsState> {
  final ApiService _api;

  SubjectsNotifier(this._api) : super(const SubjectsState());

  /// 加载科目树
  Future<void> loadSubjects() async {
    state = state.copyWith(isLoading: true, error: null);
    try {
      final result = await _api.fetchSubjects();
      if (result.isSuccess && result.data != null) {
        state = SubjectsState(subjects: result.data!);
      } else {
        state = state.copyWith(isLoading: false, error: result.message);
      }
    } catch (e) {
      state = state.copyWith(isLoading: false, error: '加载科目失败: $e');
    }
  }

  /// 根据 ID 查找科目
  Subject? getSubjectById(int id) {
    try {
      return state.subjects.firstWhere((s) => s.id == id);
    } catch (_) {
      return null;
    }
  }
}

final subjectsProvider =
    StateNotifierProvider<SubjectsNotifier, SubjectsState>((ref) {
  final api = ref.watch(apiServiceProvider);
  return SubjectsNotifier(api);
});
