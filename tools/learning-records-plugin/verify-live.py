"""Public acceptance with two disposable accounts, removed in finally.

Never prints or persists passwords/tokens; never reads existing student accounts.
"""
import json
import secrets
import urllib.request
import urllib.error

BASE = 'https://120.26.122.250'
PREFIX = '/plugins/learning-records'

def request(path, method='GET', payload=None, token=None, base=BASE):
    headers = {'Accept': 'application/json'}
    data = None
    if payload is not None:
        headers['Content-Type'] = 'application/json'
        data = json.dumps(payload).encode()
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = urllib.request.Request(base + path, data, headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        return error.code, None

assert request(PREFIX + '/demo')[1]['is_demo'] is True
assert request(PREFIX + '/openapi.json')[0] == 200
assert request(PREFIX + '/summary')[0] == 401
assert request(PREFIX + '/summary', token='invalid.token.value')[0] == 401
assert request(PREFIX + '/summary?userId=1', token='invalid.token.value')[0] == 400
assert request(PREFIX + '/demo', base='http://120.26.122.250')[0] == 426
accounts = []
try:
    for _ in range(2):
        username = 'flyask_plugin_test_' + secrets.token_hex(6)
        password = secrets.token_urlsafe(16) + '!9a'
        assert request('/api/v1/auth/register', 'POST', {'username': username, 'password': password})[0] == 201
        status, login = request('/api/v1/auth/login', 'POST', {'username': username, 'password': password})
        assert status == 200
        token = login['data']['token']
        accounts.append((token, password))
        status, summary = request(PREFIX + '/summary', token=token)
        assert status == 200 and summary['is_demo'] is False
        assert summary['today_answer_attempts'] == 0
        assert not any(key in json.dumps(summary) for key in ['username', 'user_id', password, token])
        status, trend = request(PREFIX + '/trend?days=2', token=token)
        assert status == 200 and len(trend['trend']) == 2
        assert all(day['accuracy_percent'] is None for day in trend['trend'])
finally:
    for token, password in accounts:
        status, _ = request('/api/v1/auth/account', 'DELETE', {'password': password}, token)
        assert status == 200, 'Disposable account cleanup failed'

print(json.dumps({'status': 'PASS', 'https_verified': True, 'demo_labeled': True,
                  'anonymous_and_invalid_login_rejected': True, 'identity_override_rejected': True,
                  'plaintext_http_rejected': True, 'new_disposable_accounts_verified_and_deleted': len(accounts),
                  'existing_students_accessed': False}, ensure_ascii=False, indent=2))
