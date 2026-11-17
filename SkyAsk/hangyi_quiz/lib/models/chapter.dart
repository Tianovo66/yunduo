import 'knowledge_point.dart';

class Chapter {
  final int id;
  final int subjectId;
  final String name;
  final int? parentId;
  final List<Chapter> children;
  final List<KnowledgePoint> knowledgePoints;

  const Chapter({
    required this.id,
    required this.subjectId,
    required this.name,
    this.parentId,
    this.children = const [],
    this.knowledgePoints = const [],
  });

  factory Chapter.fromJson(Map<String, dynamic> json) {
    return Chapter(
      id: json['id'] as int,
      subjectId: json['subject_id'] as int? ?? 0,
      name: json['name'] as String,
      parentId: json['parent_id'] as int?,
      children: (json['children'] as List<dynamic>?)
              ?.map((e) => Chapter.fromJson(e as Map<String, dynamic>))
              .toList() ??
          [],
      knowledgePoints: (json['knowledge_points'] as List<dynamic>?)
              ?.map(
                  (e) => KnowledgePoint.fromJson(e as Map<String, dynamic>))
              .toList() ??
          [],
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'subject_id': subjectId,
        'name': name,
        'parent_id': parentId,
        'children': children.map((e) => e.toJson()).toList(),
        'knowledge_points': knowledgePoints.map((e) => e.toJson()).toList(),
      };
}
