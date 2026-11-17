"""Validate native field contracts and call our APIs using the exported config.
Does not claim acceptance by a logged-in Nuwa instance.
"""
import json
import re
import urllib.request
from export import OUT

TYPES = {'String', 'Integer', 'Number', 'Boolean', 'Object', 'Array_String', 'Array_Integer', 'Array_Number', 'Array_Boolean', 'Array_Object'}
def validate_args(args, inputs=False):
    assert isinstance(args, list)
    assert len({a['name'] for a in args}) == len(args)
    for arg in args:
        assert re.fullmatch(r'[a-zA-Z_][a-zA-Z0-9_-]*', arg['name'])
        assert arg['dataType'] in TYPES and arg['enable'] is True
        assert isinstance(arg['require'], bool) and arg['description']
        if inputs:
            assert arg['inputType'] in ['Query', 'Body', 'Header', 'Path']
        validate_args(arg['subArgs'])

def validate_output(args, result):
    for arg in args:
        assert arg['name'] in result, arg['name']
        value = result[arg['name']]
        if value is None:
            assert 'null' in arg['description']
            continue
        kind = arg['dataType']
        if kind == 'Object':
            assert isinstance(value, dict)
            validate_output(arg['subArgs'], value)
        elif kind.startswith('Array_'):
            assert isinstance(value, list)
            if kind == 'Array_Object':
                for item in value:
                    validate_output(arg['subArgs'], item)
        elif kind == 'Boolean':
            assert isinstance(value, bool)
        elif kind in ['Integer', 'Number']:
            assert isinstance(value, (int, float)) and not isinstance(value, bool)
        else:
            assert isinstance(value, str)

def call(config, values=None):
    body = None
    headers = {'Accept': 'application/json'}
    if config['method'] == 'POST':
        assert config['contentType'] == 'JSON'
        body = {}
        for arg in config['inputArgs']:
            assert arg['inputType'] == 'Body'
            if arg['name'] in (values or {}):
                body[arg['name']] = values[arg['name']]
            elif 'bindValue' in arg:
                body[arg['name']] = arg['bindValue']
            else:
                assert not arg['require']
        body = json.dumps(body).encode()
        headers['Content-Type'] = 'application/json'
    with urllib.request.urlopen(urllib.request.Request(config['url'], data=body, headers=headers, method=config['method']), timeout=config['timeout']) as response:
        result = json.load(response)
    validate_output(config['outputArgs'], result)
    return result

configs = {}
for path in OUT.glob('*.plugin'):
    envelope = json.loads(path.read_text(encoding='utf-8'))
    assert envelope['type'] == 'Plugin'
    plugin = envelope['templateConfig']
    assert plugin['type'] == 'HTTP' and plugin['name'] == envelope['name']
    config = plugin['config']
    assert config['method'] in ['GET', 'POST'] and config['contentType'] in ['JSON', 'OTHER']
    assert config['timeout'] == 10 and config['url'].startswith('https://flyaskagent.cn/plugins/')
    assert not any(field in plugin for field in ['creatorId', 'spaceId', 'id'])
    validate_args(config['inputArgs'], True)
    validate_args(config['outputArgs'])
    configs[plugin['functionName']] = config
assert len(configs) == 5
assert 'getLearningDemo' not in configs
for config in configs.values():
    if '/granted-' in config['url']:
        assert any(arg['name'] == 'learning_code' and arg['require'] for arg in config['inputArgs'])
assert len(call(configs['getPracticeTopics'])['topics']) == 3
q = call(configs['createOriginalQuestion'], {'topic': 'mach'})
values = [float(x) for x in re.findall(r'\d+(?:\.\d+)?', q['stem'])]
expected = values[0] / 3.6 / values[1]
grade = call(configs['gradeOriginalAnswer'], {'question_token': q['question_token'], 'answer': round(expected, 4)})
assert grade['correct'] and grade['record_saved'] is False
print(json.dumps({'status': 'PASS', 'native_envelopes': 5, 'practice_fields_checked_against_live_responses': True,
                  'platform_import_verified': False, 'student_records_accessed': False}))
