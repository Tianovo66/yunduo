import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../services/api_service.dart';
import '../widgets/common_widgets.dart';

class _ChatMessage {
  final String role;
  String content;
  bool isStreaming;
  bool hasError;

  _ChatMessage({required this.role, required this.content, this.isStreaming = false, this.hasError = false});
}

class AIChatScreen extends ConsumerStatefulWidget {
  final int questionId;
  final String? questionStem;
  final String? questionType;

  const AIChatScreen({super.key, required this.questionId, this.questionStem, this.questionType});

  @override
  ConsumerState<AIChatScreen> createState() => _AIChatScreenState();
}

class _AIChatScreenState extends ConsumerState<AIChatScreen> {
  final _msgCtrl = TextEditingController();
  final _scrollCtrl = ScrollController();
  final List<_ChatMessage> _messages = [];

  bool _isLoading = false;
  bool _initialized = false;
  bool _debouncing = false;
  Timer? _debounceTimer;
  StreamSubscription<SseEvent>? _subscription;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _autoAsk());
  }

  @override
  void dispose() {
    _debounceTimer?.cancel();
    _subscription?.cancel();
    _msgCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  void _autoAsk() {
    if (_initialized) return;
    _initialized = true;
    // 通用答疑（questionId == 0）不自动发题，等待学生输入
    if (widget.questionId > 0) {
      _sendMessage('请帮我解析一下这道题');
    }
  }

  void _sendMessageDebounced(String text) {
    _debounceTimer?.cancel();
    _debouncing = true;
    setState(() {});
    _debounceTimer = Timer(const Duration(milliseconds: 300), () {
      _debouncing = false;
      _sendMessage(text);
      setState(() {});
    });
  }

  void _sendMessage(String text) {
    final msg = text.trim();
    if (msg.isEmpty) return;
    _subscription?.cancel();
    setState(() {
      _messages.add(_ChatMessage(role: 'user', content: msg));
      _messages.add(_ChatMessage(role: 'assistant', content: '', isStreaming: true));
      _isLoading = true;
    });
    _scrollToBottom();

    try {
      final stream = ref.read(apiServiceProvider).sendAIChat(questionId: widget.questionId, message: msg);
      _subscription = stream.listen(
        (event) {
          if (!mounted) return;
          if (event.isChunk && event.content != null) {
            setState(() => _messages.last.content += event.content!);
            _scrollToBottom();
          } else if (event.isDone) {
            setState(() { _messages.last.isStreaming = false; _isLoading = false; });
          } else if (event.isError) {
            setState(() { _messages.last.content = event.message ?? 'AI 回复失败'; _messages.last.isStreaming = false; _messages.last.hasError = true; _isLoading = false; });
          }
        },
        onError: (err) { if (!mounted) return; setState(() { _messages.last.content = '网络连接失败，请检查网络后重试'; _messages.last.isStreaming = false; _messages.last.hasError = true; _isLoading = false; }); },
        onDone: () { if (!mounted) return; setState(() { _messages.last.isStreaming = false; _isLoading = false; }); },
      );
    } catch (e) {
      setState(() { _messages.last.content = '发起对话失败，请重试'; _messages.last.isStreaming = false; _messages.last.hasError = true; _isLoading = false; });
    }
  }

  void _retryLast() {
    final userMsg = _messages.reversed.where((m) => m.role == 'user').firstOrNull;
    if (userMsg != null) { setState(() => _messages.removeRange(_messages.length - 2, _messages.length)); _sendMessage(userMsg.content); }
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollCtrl.hasClients) _scrollCtrl.animateTo(_scrollCtrl.position.maxScrollExtent, duration: const Duration(milliseconds: 100), curve: Curves.easeOut);
    });
  }

  bool get _sendDisabled => _isLoading || _debouncing;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('云朵'),
        actions: [_isLoading ? const Padding(padding: EdgeInsets.only(right: 12), child: SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))) : const SizedBox()],
      ),
      body: Column(
        children: [
          if (widget.questionStem != null) _QuestionCard(questionId: widget.questionId, stem: widget.questionStem!, type: widget.questionType),
          Expanded(child: _messages.isEmpty
              ? (widget.questionId > 0
                  ? const LoadingWidget(message: '正在连接 AI 助手...')
                  : const _WelcomePlaceholder())
              : ListView.builder(
                  controller: _scrollCtrl,
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  itemCount: _messages.length,
                  itemBuilder: (_, i) => _MessageBubble(
                    message: _messages[i],
                    onRetry: _messages[i].hasError ? _retryLast : null,
                    onCopy: !_messages[i].isStreaming && _messages[i].role == 'assistant' && _messages[i].content.isNotEmpty
                        ? () { Clipboard.setData(ClipboardData(text: _messages[i].content)); if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('已复制'), duration: Duration(seconds: 1))); }
                        : null,
                  ),
                ),
          ),
          _buildInputBar(),
        ],
      ),
    );
  }

  Widget _buildInputBar() {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
      decoration: BoxDecoration(
        color: Theme.of(context).scaffoldBackgroundColor,
        boxShadow: [BoxShadow(color: Colors.black.withOpacity(0.05), blurRadius: 4, offset: const Offset(0, -2))],
      ),
      child: Row(
        children: [
          Expanded(child: TextField(
            controller: _msgCtrl,
            decoration: InputDecoration(
              hintText: _sendDisabled ? '请稍候...' : '输入你的问题...',
              border: OutlineInputBorder(borderRadius: BorderRadius.circular(24)),
              contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
              filled: true, fillColor: Colors.grey[100],
            ),
            textInputAction: TextInputAction.send,
            onSubmitted: _sendDisabled ? null : (_) => _onSend(),
            enabled: !_sendDisabled,
          )),
          const SizedBox(width: 8),
          CircleAvatar(
            backgroundColor: _sendDisabled ? Colors.grey : Colors.deepPurple,
            child: IconButton(
              icon: const Icon(Icons.send, color: Colors.white, size: 20),
              onPressed: _sendDisabled ? null : _onSend,
            ),
          ),
        ],
      ),
    );
  }

  void _onSend() { final text = _msgCtrl.text.trim(); if (text.isEmpty) return; _msgCtrl.clear(); _sendMessageDebounced(text); }
}

// ============================================================
// 子组件
// ============================================================

class _WelcomePlaceholder extends StatelessWidget {
  const _WelcomePlaceholder();
  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Container(
          width: 56, height: 56, alignment: Alignment.center,
          decoration: const BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(colors: [Colors.deepPurple, Colors.purple])),
          child: const Text('翼', style: TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.bold)),
        ),
        const SizedBox(height: 16),
        const Text('你好，我是云朵 👋', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: Colors.deepPurple)),
        const SizedBox(height: 8),
        const Text('民航空管、飞行原理、航空气象、航空法规……\n有什么专业问题尽管问我。',
          textAlign: TextAlign.center, style: TextStyle(fontSize: 13, color: Colors.grey)),
      ]),
    );
  }
}

class _QuestionCard extends StatelessWidget {
  final int questionId; final String stem; final String? type;
  const _QuestionCard({required this.questionId, required this.stem, this.type});
  static const _typeLabels = {'single': '单选题', 'multiple': '多选题', 'judge': '判断题', 'fill': '填空题'};
  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity, margin: const EdgeInsets.fromLTRB(12, 8, 12, 4), padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(color: Colors.blue[50], borderRadius: BorderRadius.circular(12), border: Border.all(color: Colors.blue[100]!)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
        Row(children: [const Icon(Icons.auto_awesome, size: 16, color: Colors.deepPurple), const SizedBox(width: 6),
          Text('题目 #$questionId', style: const TextStyle(fontWeight: FontWeight.bold, color: Colors.deepPurple)), const Spacer(),
          if (type != null) Container(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2), decoration: BoxDecoration(color: Colors.blue[100], borderRadius: BorderRadius.circular(4)), child: Text(_typeLabels[type] ?? type!, style: const TextStyle(fontSize: 11, color: Colors.blue))),
        ]), const SizedBox(height: 6), Text(stem, maxLines: 3, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 13, color: Colors.black87)),
      ]),
    );
  }
}

class _MessageBubble extends StatelessWidget {
  final _ChatMessage message; final VoidCallback? onRetry; final VoidCallback? onCopy;
  const _MessageBubble({required this.message, this.onRetry, this.onCopy});
  @override
  Widget build(BuildContext context) {
    final isUser = message.role == 'user';
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(mainAxisAlignment: isUser ? MainAxisAlignment.end : MainAxisAlignment.start, crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (!isUser) ...[
          Container(width: 32, height: 32, decoration: const BoxDecoration(shape: BoxShape.circle, gradient: LinearGradient(colors: [Colors.deepPurple, Colors.purple])), alignment: Alignment.center, child: const Text('翼', style: TextStyle(color: Colors.white, fontSize: 14, fontWeight: FontWeight.bold))),
          const SizedBox(width: 8),
        ],
        Flexible(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: isUser ? Colors.blue[100] : Colors.grey[100],
              borderRadius: BorderRadius.only(topLeft: const Radius.circular(12), topRight: const Radius.circular(12), bottomLeft: Radius.circular(isUser ? 12 : 0), bottomRight: Radius.circular(isUser ? 0 : 12)),
            ),
            child: message.isStreaming && message.content.isEmpty ? const _TypingIndicator() : Text(message.content, style: const TextStyle(fontSize: 14, height: 1.5)),
          ),
          if (!isUser && (onCopy != null || onRetry != null)) Padding(
            padding: const EdgeInsets.only(left: 4, top: 4),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              if (onCopy != null) _ActionButton(icon: Icons.copy, label: '复制', onTap: onCopy!),
              if (onRetry != null) _ActionButton(icon: Icons.refresh, label: '重试', onTap: onRetry!),
            ]),
          ),
        ])),
        if (isUser) ...[const SizedBox(width: 8), Container(width: 32, height: 32, decoration: const BoxDecoration(shape: BoxShape.circle, color: Colors.blue), alignment: Alignment.center, child: const Icon(Icons.person, color: Colors.white, size: 20))],
      ]),
    );
  }
}

class _ActionButton extends StatelessWidget {
  final IconData icon; final String label; final VoidCallback onTap;
  const _ActionButton({required this.icon, required this.label, required this.onTap});
  @override
  Widget build(BuildContext context) {
    return Padding(padding: const EdgeInsets.only(right: 8), child: GestureDetector(
      onTap: onTap,
      child: Row(mainAxisSize: MainAxisSize.min, children: [Icon(icon, size: 14, color: Colors.grey[500]), const SizedBox(width: 2), Text(label, style: TextStyle(fontSize: 12, color: Colors.grey[500]))]),
    ));
  }
}

class _TypingIndicator extends StatefulWidget {
  const _TypingIndicator(); @override State<_TypingIndicator> createState() => _TypingIndicatorState();
}
class _TypingIndicatorState extends State<_TypingIndicator> with SingleTickerProviderStateMixin {
  late AnimationController _controller;
  @override void initState() { super.initState(); _controller = AnimationController(vsync: this, duration: const Duration(milliseconds: 1200))..repeat(); }
  @override void dispose() { _controller.dispose(); super.dispose(); }
  @override Widget build(BuildContext context) {
    return AnimatedBuilder(animation: _controller, builder: (_, __) {
      return Row(mainAxisSize: MainAxisSize.min, children: List.generate(3, (i) {
        final t = (_controller.value - i * 0.2).clamp(0.0, 1.0);
        final size = 6.0 + 4.0 * (t < 0.5 ? t * 2 : (1 - t) * 2);
        return Padding(padding: const EdgeInsets.only(right: 3), child: Container(width: size, height: size, decoration: const BoxDecoration(shape: BoxShape.circle, color: Colors.grey)));
      }));
    });
  }
}
