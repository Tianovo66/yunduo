"""Run locally or on server: verify public JSON-RPC endpoints using synthetic data."""
import json
import sys
import urllib.request

base = sys.argv[1] if len(sys.argv) > 1 else 'http://120.26.122.250'
checks = []

def rpc(path, method, params=None):
    request = urllib.request.Request(base + path,
        json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params or {}}).encode(),
        {'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream'})
    with urllib.request.urlopen(request, timeout=20) as response:
        assert response.status == 200
        return json.load(response)

for path, name, expected in [
    ('/flight-principles/mcp', 'flyask-flight-calculation', ['calculate_mach', 'calculate_lift', 'calculate_stall_speed_ratio']),
    ('/learning-diagnosis/mcp', 'flyask-learning-diagnosis', ['diagnose_learning']),
]:
    info = rpc(path, 'initialize', {'protocolVersion': '2025-03-26', 'capabilities': {}, 'clientInfo': {'name': 'public-acceptance', 'version': '1'}})
    assert info['result']['serverInfo']['name'] == name
    tools = rpc(path, 'tools/list')['result']['tools']
    assert [tool['name'] for tool in tools] == expected
    forbidden = 'diagnose_learning' if len(expected) == 3 else 'calculate_mach'
    assert rpc(path, 'tools/call', {'name': forbidden, 'arguments': {}})['error']['code'] == -32602
    checks.append({'service': name, 'tools': expected, 'cross_service_rejected': True})

def call(path, name, args):
    result = rpc(path, 'tools/call', {'name': name, 'arguments': args})['result']
    assert result['isError'] is False
    return json.loads(result['content'][0]['text'])

assert abs(call('/flight-principles/mcp', 'calculate_mach', {'true_airspeed': 900, 'airspeed_unit': 'km/h', 'speed_of_sound': 295, 'sound_speed_unit': 'm/s'})['result']['value'] - 250 / 295) < 1e-12
assert call('/flight-principles/mcp', 'calculate_lift', {'solve_for': 'lift_n', 'density_kg_m3': 1.2, 'true_airspeed': 180, 'airspeed_unit': 'km/h', 'wing_area_m2': 20, 'lift_coefficient': 0.8})['result']['value'] == 24000
assert call('/flight-principles/mcp', 'calculate_stall_speed_ratio', {'load_factor': 4})
diagnosis = call('/learning-diagnosis/mcp', 'diagnose_learning', {'practice_budget': 5, 'topics': [{'topic_id': 'synthetic', 'topic_name': '合成验收', 'attempted': 10, 'correct': 3}]})
assert diagnosis['topics'][0]['status'] == 'needs_support'
invalid = rpc('/flight-principles/mcp', 'tools/call', {'name': 'calculate_mach', 'arguments': {}})
assert invalid['result']['isError'] is True
with urllib.request.urlopen(base + '/', timeout=20) as response:
    assert response.status == 200
print(json.dumps({'status': 'PASS', 'base': base, 'checks': checks,
                  'all_four_tools_called': True, 'invalid_input_rejected': True, 'existing_site_http_200': True,
                  'data': 'synthetic only; no student database accessed'}, ensure_ascii=False, indent=2))
