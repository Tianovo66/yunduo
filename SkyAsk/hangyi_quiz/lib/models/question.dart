import 'option.dart';

class Question {
  final int id;
  final String stem;
  final String questionType;
  final int difficulty;
  final String? correctAnswer;
  final String? explanation;
  final int? knowledgePointId;
  final String? knowledgePointName;
  /// 填空空数。单空为 1（或 null，按 1 处理），多空 > 1。
  /// 🔴 R3：Flutter 据此决定渲染几个填空输入框，并在提交时按题型编码答案——
  ///    单空发裸串、多空发 JSON 数组串（与后端 utils/scoring.js 的 parseFillUserAnswer 口径一致）。
  final int? blankCount;
  final String? createdAt;
  final List<Option> options;
  /// 当前用户是否已收藏（题目详情接口返回）
  final bool favorited;
  /// 当前用户是否已作答过本题（题目详情 / 收藏列表接口返回）。
  /// 🔴 W1-3：answered == false 时后端不下发 correctAnswer / explanation，
  ///    这两个字段必为 null，UI 不得依赖它们判分或展示答案。
  final bool answered;
  /// 上次作答内容，用于还原选择态
  final String? lastAnswer;
  /// 上次作答是否正确
  final bool? lastIsCorrect;

  const Question({
    required this.id,
    required this.stem,
    required this.questionType,
    this.difficulty = 1,
    this.correctAnswer,
    this.explanation,
    this.knowledgePointId,
    this.knowledgePointName,
    this.blankCount,
    this.createdAt,
    this.options = const [],
    this.favorited = false,
    this.answered = false,
    this.lastAnswer,
    this.lastIsCorrect,
  });

  factory Question.fromJson(Map<String, dynamic> json) {
    return Question(
      id: json['id'] as int,
      stem: json['stem'] as String,
      questionType: json['question_type'] as String? ?? 'single',
      difficulty: json['difficulty'] as int? ?? 1,
      correctAnswer: json['correct_answer'] as String?,
      explanation: json['explanation'] as String?,
      knowledgePointId: json['knowledge_point_id'] as int?,
      knowledgePointName: json['knowledge_point_name'] as String?,
      blankCount: json['blank_count'] as int?,
      createdAt: json['created_at'] as String?,
      favorited: json['favorited'] as bool? ?? false,
      answered: json['answered'] as bool? ?? false,
      lastAnswer: json['last_answer'] as String?,
      lastIsCorrect: json['last_is_correct'] as bool?,
      options: (json['options'] as List<dynamic>?)
              ?.map((e) => Option.fromJson(e as Map<String, dynamic>))
              .toList() ??
          [],
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'stem': stem,
        'question_type': questionType,
        'difficulty': difficulty,
        'correct_answer': correctAnswer,
        'explanation': explanation,
      'knowledge_point_id': knowledgePointId,
      'blank_count': blankCount,
      'options': options.map((e) => e.toJson()).toList(),
      };
}
