"""Convert our public APIs to Nuwax native single-HTTP-tool .plugin envelopes.

Contract verified against nuwax-ai/nuwax-backend commit
0497caabd42dbaa8b0e13b6dd53f041ba427766c (not a platform import acceptance).
"""
from pathlib import Path
import json
import zipfile
import sys

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / '比赛资料/智能体大赛/交付/平台/女娲/插件配置/原生插件'
TYPES = {'string': 'String', 'integer': 'Integer', 'number': 'Number', 'boolean': 'Boolean', 'object': 'Object'}

def arg(name, schema, required=False, input_type=None, parent=None):
    kind = schema['type']
    item = schema.get('items', {}) if kind == 'array' else schema
    data_type = 'Array_' + TYPES[item['type']] if kind == 'array' else TYPES[kind]
    description = schema.get('description') or name
    if 'enum' in schema:
        description += '；可选值：' + '/'.join(map(str, schema['enum']))
    if schema.get('nullable'):
        description += '；可能为null'
    for field, label in [('minimum', '最小值'), ('maximum', '最大值'), ('maxLength', '最大长度')]:
        if field in schema:
            description += f'；{label}：{schema[field]}'
    key = f'{parent}.{name}' if parent else name
    result = {'key': key, 'name': name, 'displayName': name, 'description': description,
              'dataType': data_type, 'require': required, 'enable': True, 'systemVariable': False,
              'subArgs': [arg(n, s, n in item.get('required', []), parent=key) for n, s in item.get('properties', {}).items()]}
    if input_type:
        result['inputType'] = input_type
    # OpenAPI defaults belong to validation/documentation. Nuwax bindValue is
    # a fixed argument binding and would suppress the caller's chosen action/type.
    if 'default' in schema:
        result['description'] += f'；服务端默认值（非固定绑定）：{schema["default"]}'
    return result

def convert(api, path, method, name):
    operation = api['paths'][path][method]
    assert operation.get('security', api.get('security', [])) == [], 'Private account APIs are not shared Nuwa imports'
    body = operation.get('requestBody', {}).get('content', {}).get('application/json', {}).get('schema', {})
    inputs = [arg(n, s, n in body.get('required', []), 'Body') for n, s in body.get('properties', {}).items()]
    for parameter in operation.get('parameters', []):
        inputs.append(arg(parameter['name'], parameter['schema'], parameter.get('required', False), parameter['in'].title()))
    response = operation['responses']['200']['content']['application/json']['schema']
    outputs = [arg(n, s, False) for n, s in response['properties'].items()]
    config = {'type': 'HTTP', 'name': name, 'description': operation['summary'], 'method': method.upper(),
              'url': api['servers'][0]['url'] + path, 'contentType': 'JSON' if body else 'OTHER',
              'timeout': 10, 'inputArgs': inputs, 'outputArgs': outputs}
    return {'type': 'Plugin', 'name': name, 'templateConfig': {'name': name, 'functionName': operation['operationId'],
            'description': operation['summary'], 'type': 'HTTP', 'config': config}}

def export():
    OUT.mkdir(parents=True, exist_ok=True)
    practice = json.loads((ROOT / 'tools/original-practice-plugin/openapi.json').read_text(encoding='utf-8'))
    records = json.loads((ROOT / 'tools/learning-records-plugin/openapi-nuwa.json').read_text(encoding='utf-8'))
    jobs = [(records, '/plugins/learning-records/granted-summary', 'post', '读取本人学习档案'),
            (records, '/plugins/learning-records/granted-trend', 'post', '读取本人答题趋势'),
            (practice, '/plugins/original-practice/catalog', 'get', '原创练习知识点'),
            (practice, '/plugins/original-practice/question', 'post', '原创练习出题'),
            (practice, '/plugins/original-practice/grade', 'post', '原创练习判分')]
    files = []
    for api, path, method, name in jobs:
        target = OUT / (name + '.plugin')
        target.write_text(json.dumps(convert(api, path, method, name), ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        files.append(target)
    with zipfile.ZipFile(OUT.parent.parent / '女娲正式插件_五个工具.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
        for target in files:
            archive.write(target, target.name)
    print(json.dumps({'files': [p.name for p in files], 'format': 'Nuwax native Plugin/HTTP', 'platform_import_verified': False}, ensure_ascii=False))
    return files

def export_aviation():
    target_dir = ROOT / '比赛资料/智能体大赛/交付/平台/女娲/多题型插件'
    plugin_dir = target_dir / '原生插件'
    plugin_dir.mkdir(parents=True, exist_ok=True)
    practice = json.loads((ROOT / 'tools/original-practice-plugin/openapi-aviation.json').read_text(encoding='utf-8'))
    jobs = [('/catalog', 'get', '民航练习能力'), ('/start', 'post', '创建民航练习'),
            ('/respond', 'post', '提交作答与学习请求'), ('/assess', 'post', '提交简答评价'), ('/status', 'post', '读取本次练习')]
    files = []
    for suffix, method, name in jobs:
        path = '/plugins/original-practice/aviation' + suffix
        target = plugin_dir / (name + '.plugin')
        plugin = convert(practice, path, method, name)
        # This component is the KB-backed workflow entry, not the legacy numeric
        # fallback. Preserve server compatibility, require real evidence here.
        if suffix == '/start':
            for field in plugin['templateConfig']['config']['inputArgs']:
                field['require'] = True
        if suffix == '/respond':
            for field in plugin['templateConfig']['config']['inputArgs']:
                if field['name'] == 'action':
                    field['require'] = True
        target.write_text(json.dumps(plugin, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
        files.append(target)
    # Existing two account-data tools remain installed and retain their authorization rules.
    with zipfile.ZipFile(target_dir / '女娲多题型插件_五个工具.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
        for target in files:
            archive.write(target, target.name)
    print(json.dumps({'files': [p.name for p in files], 'platform_import_verified': False,
                      'knowledge_base': 'Nuwa native workflow node; no raw local corpus included'}, ensure_ascii=False))
    return files

def export_nuwa_learning():
    target_dir = ROOT / '比赛资料/智能体大赛/交付/平台/女娲/学习闭环插件'
    plugin_dir = target_dir / '原生插件'
    plugin_dir.mkdir(parents=True, exist_ok=True)
    api = json.loads((ROOT / 'tools/coze-learning-bridge/openapi-nuwa.json').read_text(encoding='utf-8'))
    jobs = [('/evidence', 'post', '读取本人知识点证据'), ('/bind', 'post', '绑定本人女娲练习'), ('/sync', 'post', '写回女娲练习结果')]
    files = []
    for path, method, name in jobs:
        target = plugin_dir / (name + '.plugin')
        target.write_text(json.dumps(convert(api, path, method, name), ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
        files.append(target)
    with zipfile.ZipFile(target_dir / '女娲学习闭环插件_三个工具.zip', 'w', zipfile.ZIP_DEFLATED) as archive:
        for target in files:
            archive.write(target, target.name)
    print(json.dumps({'files': [p.name for p in files], 'platform_import_verified': False,
                      'identity': 'short-lived learning_code; no userId'}, ensure_ascii=False))
    return files

if __name__ == '__main__':
    export_nuwa_learning() if '--nuwa-learning' in sys.argv else export_aviation() if '--aviation' in sys.argv else export()
