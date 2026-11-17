class KnowledgePoint {
  final int id;
  final int chapterId;
  final String name;

  const KnowledgePoint({
    required this.id,
    required this.chapterId,
    required this.name,
  });

  factory KnowledgePoint.fromJson(Map<String, dynamic> json) {
    return KnowledgePoint(
      id: json['id'] as int,
      chapterId: json['chapter_id'] as int? ?? 0,
      name: json['name'] as String,
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'chapter_id': chapterId,
        'name': name,
      };
}
