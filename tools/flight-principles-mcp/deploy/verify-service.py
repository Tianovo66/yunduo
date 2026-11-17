"""Run on the server; reads local credential without printing it. No student data."""
import json
import urllib.request
import urllib.error
from pathlib import Path

env = dict(line.split('=', 1) for line in Path('/etc/yun-duo-flight-principles.env').read_text().splitlines() if '=' in line)
base = 'http://127.0.0.1:3460/mcp'

def rpc(method, params, token=True):
    headers = {'Content-Type': 'application/json', 'Accept': 'application/json, text/event-stream'}
    if token:
        headers['Authorization'] = 'Bearer ' + env['MCP_TOKEN']
    request = urllib.request.Request(base, json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params}).encode(), headers)
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)

assert rpc('initialize', {'protocolVersion': '2025-03-26', 'capabilities': {}, 'clientInfo': {'name': 'deployment-check', 'version': '1'}})['result']['serverInfo']['version'] == '1.1.0'
assert len(rpc('tools/list', {})['result']['tools']) == 4
for name, args in [
    ('calculate_mach', {'true_airspeed': 900, 'airspeed_unit': 'km/h', 'speed_of_sound': 295, 'sound_speed_unit': 'm/s'}),
    ('diagnose_learning', {'topics': [{'topic_id': 'synthetic', 'topic_name': '合成测试', 'attempted': 10, 'correct': 3}], 'practice_budget': 5}),
]:
    assert rpc('tools/call', {'name': name, 'arguments': args})['result']['isError'] is False
try:
    rpc('tools/list', {}, token=False)
    raise AssertionError('Missing token was accepted')
except urllib.error.HTTPError as error:
    assert error.code == 401
print('PASS: initialize, four tools, calculation, synthetic diagnosis, unauthorized rejection; no student data accessed.')
