"""Query public DNS over HTTPS, bypassing local synthetic DNS mappings."""
import json
import sys
import urllib.request
import urllib.parse

domain = sys.argv[1] if len(sys.argv) > 1 else 'flyaskagent.cn'
for record_type in ['A', 'AAAA', 'NS', 'CAA']:
    url = 'https://dns.alidns.com/resolve?' + urllib.parse.urlencode({'name': domain, 'type': record_type})
    req = urllib.request.Request(url, headers={'Accept': 'application/dns-json'})
    with urllib.request.urlopen(req, timeout=15) as response:
        result = json.load(response)
    print(json.dumps({'domain': domain, 'type': record_type, 'status': result.get('Status'),
                      'answers': result.get('Answer', []), 'authority': result.get('Authority', [])}, ensure_ascii=False))
