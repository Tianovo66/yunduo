class UserRecord {
  final int id;
  final int userId;
  final int questionId;
  final String userAnswer;
  final bool isCorrect;
  final int usedTime;
  final String? createdAt;

  const UserRecord({
    required this.id,
    required this.userId,
    required this.questionId,
    required this.userAnswer,
    required this.isCorrect,
    this.usedTime = 0,
    this.createdAt,
  });

  factory UserRecord.fromJson(Map<String, dynamic> json) {
    return UserRecord(
      id: json['id'] as int,
      userId: json['user_id'] as int,
      questionId: json['question_id'] as int,
      userAnswer: json['user_answer'] as String,
      isCorrect: (json['is_correct'] as int?) == 1,
      usedTime: json['used_time'] as int? ?? 0,
      createdAt: json['created_at'] as String?,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'user_id': userId,
        'question_id': questionId,
        'user_answer': userAnswer,
        'is_correct': isCorrect ? 1 : 0,
        'used_time': usedTime,
      };
}
