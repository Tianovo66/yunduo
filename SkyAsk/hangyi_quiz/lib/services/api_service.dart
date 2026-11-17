import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../models/api_response.dart';
import '../models/learning.dart';
import '../models/mistake_item.dart';
import '../models/question.dart';
import '../models/subject.dart';
import '../models/user.dart';

const String kBaseUrl = 'http://localhost:3456/api';
const String kTokenKey = 'auth_token';
const String kRefreshTokenKey = 'auth_refresh_token';
const String kUserKey = 'auth_user';

final networkErrorProvider = StateProvider<String?>((ref) => null);
final sessionExpiredProvider = StateProvider<String?>((ref) => null);

/// 单飞刷新：并发 401 共享同一个 refresh 请求
Future<void>? _refreshing;

/// 通过 refresh token 换取新 access token（去重）。
/// 返回是否刷新成功；失败/无 refresh token 时返回 false。
Future<bool> _refreshAccessToken(SharedPreferences prefs) {
  if (_refreshing != null) return _refreshing!.then((_) => prefs.getString(kTokenKey) != null);
  final future = _doRefreshAccessToken(prefs);
  _refreshing = future;
  return future.then((_) => prefs.getString(kTokenKey) != null).whenComplete(() => _refreshing = null);
}

Future<void> _doRefreshAccessToken(SharedPreferences prefs) async {
  final refreshToken = prefs.getString(kRefreshTokenKey);
  if (refreshToken == null) return;
  try {
    final resp = await Dio(BaseOptions(baseUrl: kBaseUrl)).post('/auth/refresh', data: {'refresh_token': refreshToken});
    final data = resp.data['data'];
    if (data != null && data['token'] != null) {
      await prefs.setString(kTokenKey, data['token'] as String);
    }
  } catch (_) {
    // 刷新失败，交由调用方处理会话清理
  }
}

void showNetworkError(Ref ref, String msg) {
  ref.read(networkErrorProvider.notifier).state = msg;
  Future.delayed(const Duration(seconds: 4), () { try { ref.read(networkErrorProvider.notifier).state = null; } catch (_) {} });
}

Dio _createDio(Ref ref) {
  final dio = Dio(BaseOptions(baseUrl: kBaseUrl, connectTimeout: const Duration(seconds: 10), receiveTimeout: const Duration(seconds: 30), headers: {'Content-Type': 'application/json'}));
  dio.interceptors.add(InterceptorsWrapper(
    onRequest: (options, handler) async {
      final prefs = await SharedPreferences.getInstance();
      final token = prefs.getString(kTokenKey);
      if (token != null) options.headers['Authorization'] = 'Bearer $token';
      handler.next(options);
    },
    onError: (error, handler) async {
      final status = error.response?.statusCode;
      final path = error.requestOptions.path;
      // 认证接口自身的 401（如登录密码错误）不触发 refresh
      final isAuthEndpoint = path.contains('/auth/login') || path.contains('/auth/register') || path.contains('/auth/refresh');
      final alreadyRetried = error.requestOptions.extra['__retried'] == true;

      if (status == 401 && !isAuthEndpoint && !alreadyRetried) {
        final prefs = await SharedPreferences.getInstance();
        final refreshed = await _refreshAccessToken(prefs);
        if (refreshed) {
          final token = prefs.getString(kTokenKey);
          error.requestOptions.headers['Authorization'] = 'Bearer $token';
          error.requestOptions.extra['__retried'] = true;
          try {
            final retryResp = await dio.fetch(error.requestOptions);
            return handler.resolve(retryResp);
          } catch (_) {
            // 重试失败，走下方统一错误处理
          }
        } else {
          // 刷新失败或无 refresh token：清除会话并提示重新登录
          await prefs.remove(kTokenKey); await prefs.remove(kRefreshTokenKey); await prefs.remove(kUserKey);
          try { ref.read(sessionExpiredProvider.notifier).state = '登录已过期，请重新登录'; } catch (_) {}
        }
      }
      final msg = _friendlyError(error);
      try { showNetworkError(ref, msg); } catch (_) {}
      handler.next(error);
    },
  ));
  return dio;
}

String _friendlyError(DioException e) {
  if (e.type == DioExceptionType.connectionTimeout || e.type == DioExceptionType.receiveTimeout) return '网络超时，请检查连接';
  if (e.type == DioExceptionType.connectionError) return '无法连接服务器，请检查网络';
  if (e.response != null) { final body = e.response?.data; if (body is Map && body['message'] != null) return body['message'] as String; return '请求失败 (${e.response?.statusCode})'; }
  return '网络异常，请稍后重试';
}

Future<Stream<SseEvent>> _sseWithRetry({required Dio dio, required String path, required Map<String, dynamic> data, String? token, int maxRetries = 3}) async {
  int attempt = 0;
  while (true) {
    try {
      final response = await dio.post(path, data: data, options: Options(responseType: ResponseType.stream, headers: {'Authorization': 'Bearer $token', 'Accept': 'text/event-stream'}));
      return _parseSseStream(response.data.stream as Stream<List<int>>);
    } on DioException { attempt++; if (attempt > maxRetries) rethrow; await Future.delayed(Duration(seconds: pow(2, attempt - 1).toInt())); }
  }
}

Stream<SseEvent> _parseSseStream(Stream<List<int>> raw) async* {
  final decoder = const Utf8Decoder(); String buffer = '';
  await for (final chunk in raw) {
    buffer += decoder.convert(chunk); final lines = buffer.split('\n'); buffer = lines.removeLast();
    for (final line in lines) {
      final trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      final dataStr = trimmed.substring(5).trim();
      if (dataStr == '[DONE]') continue;
      try { final json = jsonDecode(dataStr) as Map<String, dynamic>; yield SseEvent(type: json['type'] as String? ?? '', content: json['content'] as String?, sessionKey: json['session_key'] as String?, fullContent: json['full_content'] as String?, message: json['message'] as String?); } catch (_) {}
    }
  }
}

class ApiService {
  final Dio _dio; final SharedPreferences _prefs; final Ref _ref;
  ApiService(this._dio, this._prefs, this._ref);

  String? get token => _prefs.getString(kTokenKey);
  User? get currentUser { final json = _prefs.getString(kUserKey); if (json == null) return null; return User.fromJson(jsonDecode(json) as Map<String, dynamic>); }

  Future<void> saveAuth(Map<String, dynamic> data) async {
    if (data['token'] != null) await _prefs.setString(kTokenKey, data['token'] as String);
    if (data['refresh_token'] != null) await _prefs.setString(kRefreshTokenKey, data['refresh_token'] as String);
    if (data['user'] != null) await _prefs.setString(kUserKey, jsonEncode(data['user']));
  }
  Future<void> clearAuth() async { await _prefs.remove(kTokenKey); await _prefs.remove(kRefreshTokenKey); await _prefs.remove(kUserKey); }

  Future<ApiResponse<Map<String, dynamic>>> login(String username, String password) async { final r = await _dio.post('/auth/login', data: {'username': username, 'password': password}); return ApiResponse.fromJson(r.data, (d) => d as Map<String, dynamic>); }
  Future<ApiResponse<Map<String, dynamic>>> register(String username, String password) async { final r = await _dio.post('/auth/register', data: {'username': username, 'password': password}); return ApiResponse.fromJson(r.data, (d) => d as Map<String, dynamic>); }
  Future<ApiResponse<List<Subject>>> fetchSubjects() async { final r = await _dio.get('/subjects'); return ApiResponse.fromJson(r.data, (d) => (d as List).map((e) => Subject.fromJson(e)).toList()); }
  Future<ApiResponse<PaginatedData<Question>>> fetchQuestions({int? subjectId, int? chapterId, int? kpId, int? difficulty, String? type, String? keyword, int page = 1, int size = 20}) async {
    final p = <String, dynamic>{'page': page, 'size': size}; if (subjectId != null) p['subject_id'] = subjectId; if (chapterId != null) p['chapter_id'] = chapterId; if (kpId != null) p['kp_id'] = kpId; if (difficulty != null) p['difficulty'] = difficulty; if (type != null) p['type'] = type; if (keyword != null && keyword.trim().isNotEmpty) p['keyword'] = keyword.trim();
    final r = await _dio.get('/questions', queryParameters: p); return ApiResponse.fromJson(r.data, (d) => PaginatedData.fromJson(d, (e) => Question.fromJson(e)));
  }
  Future<ApiResponse<Question>> fetchQuestionDetail(int id) async { final r = await _dio.get('/questions/$id'); return ApiResponse.fromJson(r.data, (d) => Question.fromJson(d)); }
  /// 单题作答 —— 后端判分。
  /// 🔴 W1-3：客户端不再持有 correct_answer，也不再自行比对。
  ///    返回 {question_id, is_correct, correct_answer, explanation}。
  ///    clientUuid 为幂等键，离线队列重发时传同一值可避免重复计入错题本。
  Future<ApiResponse<Map<String, dynamic>>> answerQuestion(int id, String userAnswer, {int usedTime = 0, String? clientUuid}) async { final r = await _dio.post('/questions/$id/answer', data: {'user_answer': userAnswer, 'used_time': usedTime, if (clientUuid != null) 'client_uuid': clientUuid}); return ApiResponse.fromJson(r.data, (d) => d as Map<String, dynamic>); }
  Future<ApiResponse<Map<String, dynamic>>> generateExam({required int subjectId, required int questionCount, int? difficulty, String? types}) async { final r = await _dio.post('/exam/generate', data: {'subject_id': subjectId, 'question_count': questionCount, if (difficulty != null) 'difficulty': difficulty, if (types != null) 'types': types}); return ApiResponse.fromJson(r.data, (d) => d as Map<String, dynamic>); }
  Future<ApiResponse<Map<String, dynamic>>> submitExam(List<Map<String, dynamic>> answers) async { final r = await _dio.post('/exam/submit', data: {'answers': answers}); return ApiResponse.fromJson(r.data, (d) => d as Map<String, dynamic>); }
  Future<ApiResponse<Map<String, dynamic>>> generateWeaknessExam({int count = 20}) async { final r = await _dio.post('/exam/weakness', data: {'question_count': count}); return ApiResponse.fromJson(r.data, (d) => d as Map<String, dynamic>); }
  Future<ApiResponse<Map<String, dynamic>>> fetchStats() async { final r = await _dio.get('/stats/mine'); return ApiResponse.fromJson(r.data, (d) => d as Map<String, dynamic>); }
  Future<ApiResponse<List<Map<String, dynamic>>>> fetchTrend({int days = 7}) async { final r = await _dio.get('/stats/trend', queryParameters: {'days': days}); return ApiResponse.fromJson(r.data, (d) => (d as List).map((e) => e as Map<String, dynamic>).toList()); }
  Future<ApiResponse<PaginatedData<MistakeItem>>> fetchMistakes({int? kpId, int page = 1, int size = 20}) async { final p = <String, dynamic>{'page': page, 'size': size}; if (kpId != null) p['kp_id'] = kpId; final r = await _dio.get('/mistakes', queryParameters: p); return ApiResponse.fromJson(r.data, (d) => PaginatedData.fromJson(d, (e) => MistakeItem.fromJson(e))); }
  Future<ApiResponse<void>> markMistakeMastered(int questionId) async { final r = await _dio.post('/mistakes/$questionId/master'); return ApiResponse.fromJson(r.data, null); }
  Future<ApiResponse<PaginatedData<Question>>> fetchFavorites({int page = 1, int size = 20}) async { final r = await _dio.get('/favorites', queryParameters: {'page': page, 'size': size}); return ApiResponse.fromJson(r.data, (d) => PaginatedData.fromJson(d, (e) => Question.fromJson(e))); }

  // ============================================================
  // 学习域（首页 AI 对话 / 每日题 / 成长体系 / 设置）
  // 与 Web 端共用同一套后端 /api/learning/* 接口
  // ============================================================
  /// 首页一次拉齐：画像成长 + 进度推测 + 学习对话记录 + 今日题概览
  Future<ApiResponse<LearningOverview>> fetchLearningOverview() async { final r = await _dio.get('/learning/overview'); return ApiResponse.fromJson(r.data, (d) => LearningOverview.fromJson(d)); }
  /// 画像 + 成长 + 每日题量档位
  Future<ApiResponse<LearningProfile>> fetchLearningProfile() async { final r = await _dio.get('/learning/profile'); return ApiResponse.fromJson(r.data, (d) => LearningProfile.fromJson(d)); }
  /// 设置每日题量（今日未开答则立即生效，否则次日生效）
  Future<ApiResponse<SettingsUpdateResult>> updateDailyQuizCount(int count) async { final r = await _dio.patch('/learning/settings', data: {'daily_quiz_count': count}); return ApiResponse.fromJson(r.data, (d) => SettingsUpdateResult.fromJson(d)); }
  /// 每日打卡
  Future<ApiResponse<CheckinResult>> checkin() async { final r = await _dio.post('/learning/checkin'); return ApiResponse.fromJson(r.data, (d) => CheckinResult.fromJson(d)); }
  /// 今日题集（幂等生成，未作答不下发答案）
  Future<ApiResponse<DailySet>> fetchDaily() async { final r = await _dio.get('/learning/daily'); return ApiResponse.fromJson(r.data, (d) => DailySet.fromJson(d)); }
  /// 每日题单题提交，判分由后端权威给出
  Future<ApiResponse<DailyAnswerResult>> answerDaily({required int questionId, required String userAnswer, int usedTime = 0, String? clientUuid}) async { final r = await _dio.post('/learning/daily/answer', data: {'question_id': questionId, 'user_answer': userAnswer, 'used_time': usedTime, if (clientUuid != null) 'client_uuid': clientUuid}); return ApiResponse.fromJson(r.data, (d) => DailyAnswerResult.fromJson(d)); }

  Stream<SseEvent> sendAIChat({required int questionId, required String message}) async* {
    final token = this.token; Stream<SseEvent> stream;
    try { stream = await _sseWithRetry(dio: _dio, path: '/ai/chat', data: {'question_id': questionId, 'message': message}, token: token, maxRetries: 3); }
    on DioException catch (e) { yield SseEvent(type: 'error', message: _friendlyError(e)); return; }
    yield* stream;
  }

  Future<ApiResponse<Map<String, dynamic>>> uploadImage(String filePath) async { final fd = FormData.fromMap({'file': await MultipartFile.fromFile(filePath)}); final r = await _dio.post('/upload', data: fd); return ApiResponse.fromJson(r.data, (d) => d as Map<String, dynamic>); }
}

class SseEvent {
  final String type; final String? content; final String? sessionKey; final String? fullContent; final String? message;
  const SseEvent({required this.type, this.content, this.sessionKey, this.fullContent, this.message});
  bool get isChunk => type == 'chunk'; bool get isDone => type == 'done'; bool get isError => type == 'error'; bool get isSession => type == 'session';
}

final sharedPrefsProvider = Provider<SharedPreferences>((ref) { throw UnimplementedError('Must be overridden in main()'); });
final dioProvider = Provider<Dio>((ref) => _createDio(ref));
final apiServiceProvider = Provider<ApiService>((ref) { final dio = ref.watch(dioProvider); final prefs = ref.watch(sharedPrefsProvider); return ApiService(dio, prefs, ref); });
