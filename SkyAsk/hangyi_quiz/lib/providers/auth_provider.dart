import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/user.dart';
import '../services/api_service.dart';

class AuthState {
  final bool isLoading;
  final User? user;
  final String? token;
  final String? error;

  const AuthState({this.isLoading = false, this.user, this.token, this.error});

  bool get isAuthenticated => token != null && user != null;

  AuthState copyWith({bool? isLoading, User? user, String? token, String? error}) {
    return AuthState(
      isLoading: isLoading ?? this.isLoading,
      user: user ?? this.user,
      token: token ?? this.token,
      error: error,
    );
  }
}

class AuthNotifier extends StateNotifier<AuthState> {
  final ApiService _api;

  AuthNotifier(this._api) : super(const AuthState()) {
    // 初始化时自动从 SharedPreferences 恢复
    final token = _api.token;
    final user = _api.currentUser;
    if (token != null && user != null) {
      state = AuthState(token: token, user: user);
    }
  }

  Future<String?> login(String username, String password) async {
    state = state.copyWith(isLoading: true, error: null);
    try {
      final result = await _api.login(username, password);
      if (result.isSuccess && result.data != null) {
        await _api.saveAuth(result.data!);
        final userData = result.data!['user'] as Map<String, dynamic>;
        final user = User.fromJson(userData);
        state = AuthState(token: result.data!['token'] as String?, user: user);
        return null;
      }
      state = state.copyWith(isLoading: false, error: result.message);
      return result.message;
    } catch (e) {
      state = state.copyWith(isLoading: false, error: '网络错误: $e');
      return '网络错误: $e';
    }
  }

  Future<String?> register(String username, String password) async {
    state = state.copyWith(isLoading: true, error: null);
    try {
      final result = await _api.register(username, password);
      if (result.isSuccess) {
        state = state.copyWith(isLoading: false);
        return null;
      }
      state = state.copyWith(isLoading: false, error: result.message);
      return result.message;
    } catch (e) {
      state = state.copyWith(isLoading: false, error: '网络错误: $e');
      return '网络错误: $e';
    }
  }

  Future<void> logout() async {
    await _api.clearAuth();
    state = const AuthState();
  }

  void clearError() => state = state.copyWith(error: null);
}

final authProvider = StateNotifierProvider<AuthNotifier, AuthState>((ref) {
  final api = ref.watch(apiServiceProvider);
  return AuthNotifier(api);
});
