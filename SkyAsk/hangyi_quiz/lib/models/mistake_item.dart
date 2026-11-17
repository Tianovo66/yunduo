import 'question.dart';

class MistakeItem {
  final int mistakeId;
  final int wrongCount;
  final String lastWrongTime;
  final bool mastered;
  final Question question;

  const MistakeItem({
    required this.mistakeId,
    required this.wrongCount,
    required this.lastWrongTime,
    required this.mastered,
    required this.question,
  });

  factory MistakeItem.fromJson(Map<String, dynamic> json) {
    return MistakeItem(
      mistakeId: json['mistake_id'] as int,
      wrongCount: json['wrong_count'] as int? ?? 1,
      lastWrongTime: json['last_wrong_time'] as String,
      mastered: (json['mastered'] as int?) == 1 || json['mastered'] == true,
      question: Question.fromJson(json),
    );
  }

  Map<String, dynamic> toJson() => {
        'mistake_id': mistakeId,
        'wrong_count': wrongCount,
        'last_wrong_time': lastWrongTime,
        'mastered': mastered ? 1 : 0,
        ...question.toJson(),
      };
}
