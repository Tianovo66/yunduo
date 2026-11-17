import 'option.dart';

/// 云朵成长快照（后端 learningController.buildProfilePayload.growth 唯一权威）
class GrowthSnapshot {
  final String key;
  final String name;
  final int level;
  final String desc;
  final int points;
  final int currentMin;
  final int? nextMin;
  final int toNext;
  final int progress;
  final bool isMax;
  final int streak;
  final String? lastCheckinDate;
  final bool checkedInToday;

  const GrowthSnapshot({
    required this.key,
    required this.name,
    required this.level,
    required this.desc,
    required this.points,
    required this.currentMin,
    required this.nextMin,
    required this.toNext,
    required this.progress,
    required this.isMax,
    required this.streak,
    required this.lastCheckinDate,
    required this.checkedInToday,
  });

  factory GrowthSnapshot.fromJson(Map<String, dynamic> j) => GrowthSnapshot(
        key: (j['key'] as String?) ?? '',
        name: (j['name'] as String?) ?? '',
        level: (j['level'] as int?) ?? 1,
        desc: (j['desc'] as String?) ?? '',
        points: (j['points'] as int?) ?? 0,
        currentMin: (j['currentMin'] as int?) ?? 0,
        nextMin: j['nextMin'] as int?,
        toNext: (j['toNext'] as int?) ?? 0,
        progress: (j['progress'] as int?) ?? 0,
        isMax: (j['isMax'] as bool?) ?? false,
        streak: (j['streak'] as int?) ?? 0,
        lastCheckinDate: j['last_checkin_date'] as String?,
        checkedInToday: (j['checked_in_today'] as bool?) ?? false,
      );
}

/// 学习画像（含成长快照 + 每日题量档位）
class LearningProfile {
  final int userId;
  final int dailyQuizCount;
  final GrowthSnapshot growth;
  final int? dailyQuizMin;
  final int? dailyQuizMax;
  final List<int> dailyQuizOptions;

  const LearningProfile({
    required this.userId,
    required this.dailyQuizCount,
    required this.growth,
    this.dailyQuizMin,
    this.dailyQuizMax,
    this.dailyQuizOptions = const [5, 10, 15, 20, 30, 50],
  });

  factory LearningProfile.fromJson(Map<String, dynamic> j) {
    final opts = j['options'] as Map<String, dynamic>?;
    final optsList = (opts?['daily_quiz_options'] as List<dynamic>?)
        ?.map((e) => e as int)
        .toList();
    return LearningProfile(
      userId: (j['user_id'] as int?) ?? 0,
      dailyQuizCount: (j['daily_quiz_count'] as int?) ?? 20,
      growth: GrowthSnapshot.fromJson(j['growth'] as Map<String, dynamic>? ?? {}),
      dailyQuizMin: opts?['daily_quiz_min'] as int?,
      dailyQuizMax: opts?['daily_quiz_max'] as int?,
      dailyQuizOptions:
          optsList ?? const [5, 10, 15, 20, 30, 50],
    );
  }
}

/// 学习进度推测的单路信号
class ProgressSignal {
  final String key;
  final String label;
  final int value;
  final String detail;

  const ProgressSignal({
    required this.key,
    required this.label,
    required this.value,
    required this.detail,
  });

  factory ProgressSignal.fromJson(Map<String, dynamic> j) => ProgressSignal(
        key: (j['key'] as String?) ?? '',
        label: (j['label'] as String?) ?? '',
        value: (j['value'] as int?) ?? 0,
        detail: (j['detail'] as String?) ?? '',
      );
}

/// 学习进度推测
class LearningProgress {
  final int overall;
  final String stage;
  final CurrentChapter? currentChapter;
  final int? accuracy;
  final List<ProgressSignal> signals;
  final String suggestion;

  const LearningProgress({
    required this.overall,
    required this.stage,
    this.currentChapter,
    this.accuracy,
    required this.signals,
    required this.suggestion,
  });

  factory LearningProgress.fromJson(Map<String, dynamic> j) => LearningProgress(
        overall: (j['overall'] as int?) ?? 0,
        stage: (j['stage'] as String?) ?? '刚刚起步',
        currentChapter: j['currentChapter'] == null
            ? null
            : CurrentChapter.fromJson(j['currentChapter'] as Map<String, dynamic>),
        accuracy: j['accuracy'] as int?,
        signals: (j['signals'] as List<dynamic>?)
                ?.map((e) =>
                    ProgressSignal.fromJson(e as Map<String, dynamic>))
                .toList() ??
            const [],
        suggestion: (j['suggestion'] as String?) ?? '',
      );
}

class CurrentChapter {
  final int id;
  final String name;
  const CurrentChapter({required this.id, required this.name});
  factory CurrentChapter.fromJson(Map<String, dynamic> j) =>
      CurrentChapter(id: (j['id'] as int?) ?? 0, name: (j['name'] as String?) ?? '');
}

/// 学习时间线气泡（用户 ↔ 云朵）
class TimelineEvent {
  final String id;
  final String role;
  final String kind;
  final String content;
  final String at;

  const TimelineEvent({
    required this.id,
    required this.role,
    required this.kind,
    required this.content,
    required this.at,
  });

  factory TimelineEvent.fromJson(Map<String, dynamic> j) => TimelineEvent(
        id: (j['id'] as String?) ?? '',
        role: (j['role'] as String?) ?? 'agent',
        kind: (j['kind'] as String?) ?? 'chat',
        content: (j['content'] as String?) ?? '',
        at: (j['at'] as String?) ?? '',
      );
}

/// 每日题集中的一道题（未作答时后端不下发答案）
class DailyQuestion {
  final int questionId;
  final int seq;
  final String stem;
  final String questionType;
  final int difficulty;
  final int? blankCount;
  final double? score;
  final int? knowledgePointId;
  final String? knowledgePointName;
  final String? chapterName;
  final List<Option> options;
  final bool answered;
  final String? studentAnswer;
  final bool? isCorrect;
  final String? correctAnswer;

  const DailyQuestion({
    required this.questionId,
    required this.seq,
    required this.stem,
    required this.questionType,
    required this.difficulty,
    this.blankCount,
    this.score,
    this.knowledgePointId,
    this.knowledgePointName,
    this.chapterName,
    required this.options,
    required this.answered,
    this.studentAnswer,
    this.isCorrect,
    this.correctAnswer,
  });

  factory DailyQuestion.fromJson(Map<String, dynamic> j) => DailyQuestion(
        questionId: (j['question_id'] as int?) ?? 0,
        seq: (j['seq'] as int?) ?? 0,
        stem: (j['stem'] as String?) ?? '',
        questionType: (j['question_type'] as String?) ?? 'single',
        difficulty: (j['difficulty'] as int?) ?? 1,
        blankCount: j['blank_count'] as int?,
        score: (j['score'] as num?)?.toDouble(),
        knowledgePointId: j['knowledge_point_id'] as int?,
        knowledgePointName: j['knowledge_point_name'] as String?,
        chapterName: j['chapter_name'] as String?,
        options: (j['options'] as List<dynamic>?)
                ?.map((e) => Option.fromJson(e as Map<String, dynamic>))
                .toList() ??
            const [],
        answered: (j['answered'] as bool?) ?? false,
        studentAnswer: j['student_answer'] as String?,
        isCorrect: j['is_correct'] as bool?,
        correctAnswer: j['correct_answer'] as String?,
      );

  DailyQuestion copyWith({
    bool? answered,
    String? studentAnswer,
    bool? isCorrect,
    String? correctAnswer,
  }) =>
      DailyQuestion(
        questionId: questionId,
        seq: seq,
        stem: stem,
        questionType: questionType,
        difficulty: difficulty,
        blankCount: blankCount,
        score: score,
        knowledgePointId: knowledgePointId,
        knowledgePointName: knowledgePointName,
        chapterName: chapterName,
        options: options,
        answered: answered ?? this.answered,
        studentAnswer: studentAnswer ?? this.studentAnswer,
        isCorrect: isCorrect ?? this.isCorrect,
        correctAnswer: correctAnswer ?? this.correctAnswer,
      );
}

/// 今日题集
class DailySet {
  final String date;
  final int total;
  final int answered;
  final int correct;
  final bool finished;
  final String generatedBy;
  final List<DailyQuestion> questions;

  const DailySet({
    required this.date,
    required this.total,
    required this.answered,
    required this.correct,
    required this.finished,
    required this.generatedBy,
    required this.questions,
  });

  factory DailySet.fromJson(Map<String, dynamic> j) => DailySet(
        date: (j['date'] as String?) ?? '',
        total: (j['total'] as int?) ?? 0,
        answered: (j['answered'] as int?) ?? 0,
        correct: (j['correct'] as int?) ?? 0,
        finished: (j['finished'] as bool?) ?? false,
        generatedBy: (j['generated_by'] as String?) ?? 'preset',
        questions: (j['questions'] as List<dynamic>?)
                ?.map((e) =>
                    DailyQuestion.fromJson(e as Map<String, dynamic>))
                .toList() ??
            const [],
      );

  /// 单题作答后生成新题集：更新对应题目，并据最新题目列表重算 answered/correct/finished。
  DailySet copyWithAnswer(int questionId, String studentAnswer, bool isCorrect,
      String? correctAnswer, bool setFinished) {
    final questions = this.questions.map((q) {
      if (q.questionId != questionId) return q;
      return q.copyWith(
        answered: true,
        studentAnswer: studentAnswer,
        isCorrect: isCorrect,
        correctAnswer: correctAnswer,
      );
    }).toList();
    final answered = questions.where((q) => q.answered).length;
    final correct = questions.where((q) => q.isCorrect == true).length;
    return DailySet(
      date: date,
      total: total,
      answered: answered,
      correct: correct,
      finished: setFinished || answered >= total,
      generatedBy: generatedBy,
      questions: questions,
    );
  }
}

/// 每日题单题提交结果
class DailyAnswerResult {
  final int questionId;
  final bool isCorrect;
  final double? ratio;
  final double? score;
  final double? maxScore;
  final bool needsManualReview;
  final String correctAnswer;
  final String explanation;
  final int gainedPoints;
  final bool setFinished;
  final GrowthSnapshot growth;

  const DailyAnswerResult({
    required this.questionId,
    required this.isCorrect,
    this.ratio,
    this.score,
    this.maxScore,
    required this.needsManualReview,
    required this.correctAnswer,
    required this.explanation,
    required this.gainedPoints,
    required this.setFinished,
    required this.growth,
  });

  factory DailyAnswerResult.fromJson(Map<String, dynamic> j) => DailyAnswerResult(
        questionId: (j['question_id'] as int?) ?? 0,
        isCorrect: (j['is_correct'] as bool?) ?? false,
        ratio: (j['ratio'] as num?)?.toDouble(),
        score: (j['score'] as num?)?.toDouble(),
        maxScore: (j['max_score'] as num?)?.toDouble(),
        needsManualReview: (j['needs_manual_review'] as bool?) ?? false,
        correctAnswer: (j['correct_answer'] as String?) ?? '',
        explanation: (j['explanation'] as String?) ?? '',
        gainedPoints: (j['gained_points'] as int?) ?? 0,
        setFinished: (j['set_finished'] as bool?) ?? false,
        growth:
            GrowthSnapshot.fromJson(j['growth'] as Map<String, dynamic>? ?? {}),
      );
}

/// 打卡结果
class CheckinResult {
  final bool alreadyCheckedIn;
  final int streak;
  final int gained;
  final GrowthSnapshot growth;
  final String message;

  const CheckinResult({
    required this.alreadyCheckedIn,
    required this.streak,
    required this.gained,
    required this.growth,
    required this.message,
  });

  factory CheckinResult.fromJson(Map<String, dynamic> j) => CheckinResult(
        alreadyCheckedIn: (j['already_checked_in'] as bool?) ?? false,
        streak: (j['streak'] as int?) ?? 0,
        gained: (j['gained'] as int?) ?? 0,
        growth:
            GrowthSnapshot.fromJson(j['growth'] as Map<String, dynamic>? ?? {}),
        message: (j['message'] as String?) ?? '',
      );
}

/// 设置更新结果
class SettingsUpdateResult {
  final int userId;
  final int dailyQuizCount;
  final GrowthSnapshot growth;
  final bool appliedToday;
  final String message;

  const SettingsUpdateResult({
    required this.userId,
    required this.dailyQuizCount,
    required this.growth,
    required this.appliedToday,
    required this.message,
  });

  factory SettingsUpdateResult.fromJson(Map<String, dynamic> j) =>
      SettingsUpdateResult(
        userId: (j['user_id'] as int?) ?? 0,
        dailyQuizCount: (j['daily_quiz_count'] as int?) ?? 20,
        growth:
            GrowthSnapshot.fromJson(j['growth'] as Map<String, dynamic>? ?? {}),
        appliedToday: (j['applied_today'] as bool?) ?? false,
        message: (j['message'] as String?) ?? '',
      );
}

/// 首页一次拉齐的总览
class LearningOverview {
  final LearningProfile profile;
  final LearningProgress progress;
  final List<TimelineEvent> timeline;
  final DailySummary daily;

  const LearningOverview({
    required this.profile,
    required this.progress,
    required this.timeline,
    required this.daily,
  });

  factory LearningOverview.fromJson(Map<String, dynamic> j) => LearningOverview(
        profile:
            LearningProfile.fromJson(j['profile'] as Map<String, dynamic>? ?? {}),
        progress: LearningProgress.fromJson(
            j['progress'] as Map<String, dynamic>? ?? {}),
        timeline: (j['timeline'] as List<dynamic>?)
                ?.map((e) => TimelineEvent.fromJson(e as Map<String, dynamic>))
                .toList() ??
            const [],
        daily: DailySummary.fromJson(j['daily'] as Map<String, dynamic>? ?? {}),
      );
}

class DailySummary {
  final String date;
  final int total;
  final int answered;
  final int correct;
  final bool finished;

  const DailySummary({
    required this.date,
    required this.total,
    required this.answered,
    required this.correct,
    required this.finished,
  });

  factory DailySummary.fromJson(Map<String, dynamic> j) => DailySummary(
        date: (j['date'] as String?) ?? '',
        total: (j['total'] as int?) ?? 0,
        answered: (j['answered'] as int?) ?? 0,
        correct: (j['correct'] as int?) ?? 0,
        finished: (j['finished'] as bool?) ?? false,
      );
}
