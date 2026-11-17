"""Public synthetic practice acceptance. No accounts or student records."""
import json
import time
import urllib.request
import urllib.error
import sys

BASE = 'https://flyaskagent.cn'
PREFIX = '/plugins/original-practice'
def request(path, data=None, base=BASE):
    headers = {'Accept': 'application/json'}
    if data is not None:
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(base + path, data=json.dumps(data).encode() if data is not None else None, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=20) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, None

assert request(PREFIX + '/catalog')[0] == 200
assert len(request(PREFIX + '/openapi.json')[1]['paths']) == 3
checks = []
for topic in ['mach', 'lift', 'stall']:
    for difficulty in ['basic', 'transfer']:
        time.sleep(0.8)
        status, question = request(PREFIX + '/question', {'topic': topic, 'difficulty': difficulty})
        assert status == 200 and 'expected_answer' not in question and not question['record_saved']
        # Expected result computed independently from the public question, not via local grading code.
        import re
        values = [float(x) for x in re.findall(r'\d+(?:\.\d+)?', question['stem'])]
        if topic == 'mach':
            expected = values[0] / 3.6 / values[1] if difficulty == 'basic' else values[0] * values[1] * 3.6
        elif topic == 'lift':
            expected = 0.5 * values[0] * values[1] ** 2 * values[2] * values[3] if difficulty == 'basic' else values[0] * (values[2] / values[1]) ** 2
        else:
            # 1g text has the leading number 1; transfer has it after both speeds.
            expected = values[1] * values[2] ** 0.5 if difficulty == 'basic' else (values[1] / values[0]) ** 2
        status, result = request(PREFIX + '/grade', {'question_token': question['question_token'], 'answer': round(expected, 4)})
        assert status == 200 and result['correct'] and result['score'] == 1 and not result['record_saved'], (topic, difficulty, values)
        token = question['question_token']
        assert request(PREFIX + '/grade', {'question_token': ('A' if token[0] != 'A' else 'B') + token[1:], 'answer': 0})[0] == 400
        checks.append(topic + '/' + difficulty)
assert request(PREFIX + '/question', {'topic': 'mach', 'userId': 1})[0] == 400
check_plaintext = '--skip-plaintext' not in sys.argv
if check_plaintext:
    assert request(PREFIX + '/catalog', base='http://flyaskagent.cn')[0] == 426
assert request('/plugins/learning-records/demo')[1]['is_demo'] is True
demo = request('/plugins/learning-records/openapi-demo.json')[1]
assert list(demo['paths']) == ['/plugins/learning-records/demo']
assert request('/plugins/learning-records/summary')[0] == 401
with urllib.request.urlopen(BASE + '/', timeout=20) as response:
    assert response.status == 200
print(json.dumps({'status': 'PASS', 'HTTPS': BASE, 'question_and_correct_grading': checks,
                  'tampered_tokens_rejected': True, 'private_records_anonymous_denied': True,
                  'plaintext_server_426_checked': check_plaintext, 'synthetic_only': True}, ensure_ascii=False))
