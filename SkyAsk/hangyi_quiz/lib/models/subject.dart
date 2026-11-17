import 'chapter.dart';

class Subject {
  final int id;
  final String name;
  final String? icon;
  final List<Chapter> chapters;

  const Subject({
    required this.id,
    required this.name,
    this.icon,
    this.chapters = const [],
  });

  factory Subject.fromJson(Map<String, dynamic> json) {
    return Subject(
      id: json['id'] as int,
      name: json['name'] as String,
      icon: json['icon'] as String?,
      chapters: (json['chapters'] as List<dynamic>?)
              ?.map((e) => Chapter.fromJson(e as Map<String, dynamic>))
              .toList() ??
          [],
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'icon': icon,
        'chapters': chapters.map((e) => e.toJson()).toList(),
      };
}
