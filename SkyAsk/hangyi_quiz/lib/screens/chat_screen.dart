import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

/// 问答 Tab —— 占位态。
/// 按产品决策：中间问答模块先留空，答疑 agent 暂不接入。
/// 仅展示待上线引导 + 禁用输入，待 agent 上线后在此直接启用对话能力。
class ChatScreen extends StatelessWidget {
  const ChatScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('问答')),
      body: SafeArea(
        child: Column(children: [
          Expanded(child: Center(child: Column(mainAxisSize: MainAxisSize.min, children: [
            const CircleAvatar(radius: 40, backgroundColor: Colors.lightBlue, child: Icon(Icons.psychology, color: Colors.white, size: 40)),
            const SizedBox(height: 16),
            const Text('云朵答疑即将上线', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
            const SizedBox(height: 8),
            const Padding(padding: EdgeInsets.symmetric(horizontal: 48), child: Text('这里会是你和云朵的答疑对话区。先去「刷题」做每日题，或回「首页」看学习进度吧。', style: TextStyle(fontSize: 13, color: Colors.grey), textAlign: TextAlign.center)),
            const SizedBox(height: 20),
            Row(mainAxisSize: MainAxisSize.min, children: [
              FilledButton(onPressed: () => context.push('/quiz'), child: const Text('去做每日题')),
              const SizedBox(width: 12),
              OutlinedButton(onPressed: () => context.go('/'), child: const Text('回首页')),
            ]),
          ]))),
          Container(padding: const EdgeInsets.fromLTRB(12, 8, 12, 14), decoration: BoxDecoration(color: Colors.white, border: Border(top: BorderSide(color: Colors.grey[200]!))), child: Row(children: [
            Expanded(child: TextField(enabled: false, decoration: InputDecoration(hintText: '云朵答疑即将上线，敬请期待…', hintStyle: const TextStyle(fontSize: 13, color: Colors.grey), filled: true, fillColor: Colors.grey[100], contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10), border: OutlineInputBorder(borderRadius: BorderRadius.circular(20), borderSide: BorderSide.none)))),
            const SizedBox(width: 8),
            Container(width: 40, height: 40, decoration: BoxDecoration(color: Colors.grey[300], borderRadius: BorderRadius.circular(20)), child: const Icon(Icons.send, color: Colors.white, size: 18)),
          ])),
        ]),
      ),
    );
  }
}
