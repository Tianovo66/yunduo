class Option {
  final int id;
  final int questionId;
  final String label;
  final String content;

  const Option({
    required this.id,
    required this.questionId,
    required this.label,
    required this.content,
  });

  factory Option.fromJson(Map<String, dynamic> json) {
    return Option(
      id: json['id'] as int,
      questionId: json['question_id'] as int? ?? 0,
      label: json['label'] as String,
      content: json['content'] as String,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'question_id': questionId,
        'label': label,
        'content': content,
      };
}
