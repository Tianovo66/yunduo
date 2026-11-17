class AIMessage {
  final String role;
  final String content;
  final String? createdAt;

  const AIMessage({
    required this.role,
    required this.content,
    this.createdAt,
  });

  factory AIMessage.fromJson(Map<String, dynamic> json) {
    return AIMessage(
      role: json['role'] as String,
      content: json['content'] as String,
      createdAt: json['created_at'] as String?,
    );
  }

  Map<String, dynamic> toJson() => {
        'role': role,
        'content': content,
      };
}

class ChatSession {
  final String sessionKey;
  final List<AIMessage> messages;

  const ChatSession({
    required this.sessionKey,
    this.messages = const [],
  });
}
