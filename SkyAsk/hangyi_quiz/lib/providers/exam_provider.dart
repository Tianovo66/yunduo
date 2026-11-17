import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/question.dart';
import '../services/api_service.dart';
import '../widgets/common_widgets.dart';

enum ExamStatus { idle, taking, submitting, submitted }

/// 考试时长：30 分钟，到时自动交卷
const int kExamDurationSeconds = 30 * 60;

class ExamState {
  final ExamStatus status;
  final int subjectId;
  final List<Question> questions;
  final Map<int, String> answers;
  final int elapsedSeconds;
  final ExamResult? result;
  final String? error;

  const ExamState({
    this.status = ExamStatus.idle, this.subjectId = 0,
    this.questions = const [], this.answers = const {},
    this.elapsedSeconds = 0, this.result, this.error,
  });

  int get questionCount => questions.length;
  /// 已作答数：只统计答案非空（填空题输入了内容 / 多选题选了至少一个选项）
  int get answeredCount => answers.values.where((v) => (v ?? '').trim().isNotEmpty).length;
  bool get allAnswered => answeredCount >= questionCount && questionCount > 0;

  ExamState copyWith({ExamStatus? status, int? subjectId, List<Question>? questions, Map<int, String>? answers, int? elapsedSeconds, ExamResult? result, String? error}) {
    return ExamState(status: status ?? this.status, subjectId: subjectId ?? this.subjectId, questions: questions ?? this.questions, answers: answers ?? this.answers, elapsedSeconds: elapsedSeconds ?? this.elapsedSeconds, result: result ?? this.result, error: error);
  }
}

class ExamResult {
  final int total; final int correctCount; final int wrongCount; final int score; final List<Map<String, dynamic>> details;
  const ExamResult({required this.total, required this.correctCount, required this.wrongCount, required this.score, required this.details});
  factory ExamResult.fromJson(Map<String, dynamic> json) => ExamResult(
    total: json['total'] as int? ?? 0, correctCount: json['correct_count'] as int? ?? 0,
    wrongCount: json['wrong_count'] as int? ?? 0, score: json['score'] as int? ?? 0,
    details: (json['details'] as List<dynamic>?)?.map((e) => e as Map<String, dynamic>).toList() ?? [],
  );
}

class ExamNotifier extends StateNotifier<ExamState> {
  final ApiService _api;
  Timer? _timer;
  ExamNotifier(this._api) : super(const ExamState());

  Future<String?> generateExam({required int subjectId, required int questionCount, int? difficulty, String? types}) async {
    state = state.copyWith(status: ExamStatus.idle, error: null);
    try {
      final result = await _api.generateExam(subjectId: subjectId, questionCount: questionCount, difficulty: difficulty, types: types);
      if (result.isSuccess && result.data != null) {
        var questions = (result.data!['questions'] as List<dynamic>).map((e) => Question.fromJson(e as Map<String, dynamic>)).toList();
        // 打乱选项（行洗牌，label 跟随 content，correctAnswer 无需重映射，判分安全）
        final shufflePref = await SharedPreferences.getInstance().then((p) => p.getBool('shuffle_options') ?? true);
        if (shufflePref) {
          questions = questions.map((q) {
            return Question(
              id: q.id, stem: q.stem, questionType: q.questionType, difficulty: q.difficulty,
              correctAnswer: q.correctAnswer,
              explanation: q.explanation, knowledgePointId: q.knowledgePointId, knowledgePointName: q.knowledgePointName,
              blankCount: q.blankCount, createdAt: q.createdAt, favorited: q.favorited,
              options: shuffleOptionRows(q.options),
            );
          }).toList();
        }
        state = ExamState(status: ExamStatus.taking, subjectId: subjectId, questions: questions);
        _startTimer();
        return null;
      }
      state = state.copyWith(error: result.message);
      return result.message;
    } catch (e) {
      state = state.copyWith(error: '生成试卷失败: $e');
      return '生成试卷失败: $e';
    }
  }

  void setAnswer(int questionId, String answer) {
    final answers = Map<int, String>.from(state.answers);
    answers[questionId] = answer;
    state = state.copyWith(answers: answers);
  }

  Future<String?> submitExam() async {
    if (state.status != ExamStatus.taking) return null;
    _timer?.cancel();
    state = state.copyWith(status: ExamStatus.submitting);
    try {
      // 🔴 方案 A（2026-08-08 拍板）：每条作答带独立流水号，
      //    后端靠 UNIQUE(user_id, question_id, client_uuid) 幂等去重。
      //    会话前缀取自提交时刻，同一场内 question_id 不同不会冲突。
      final sessionKey = 'e${DateTime.now().microsecondsSinceEpoch}';
      final answers = state.answers.entries.map((e) => {
        'question_id': e.key,
        'user_answer': e.value,
        'used_time': state.elapsedSeconds,
        'client_uuid': '$sessionKey-${e.key}',
      }).toList();
      final result = await _api.submitExam(answers);
      if (result.isSuccess && result.data != null) {
        state = state.copyWith(status: ExamStatus.submitted, result: ExamResult.fromJson(result.data!));
        return null;
      }
      state = state.copyWith(status: ExamStatus.taking, error: result.message);
      return result.message;
    } catch (e) {
      state = state.copyWith(status: ExamStatus.taking, error: '提交失败: $e');
      return '提交失败: $e';
    }
  }

  void reset() { _timer?.cancel(); state = const ExamState(); }
  void _startTimer() {
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      final next = state.elapsedSeconds + 1;
      // 到时自动交卷
      if (next >= kExamDurationSeconds && state.status == ExamStatus.taking) {
        submitExam();
      } else {
        state = state.copyWith(elapsedSeconds: next);
      }
    });
  }
  @override void dispose() { _timer?.cancel(); super.dispose(); }
}

final examProvider = StateNotifierProvider<ExamNotifier, ExamState>((ref) {
  final api = ref.watch(apiServiceProvider);
  return ExamNotifier(api);
});
