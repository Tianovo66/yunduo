import json,urllib.request
base='https://flyaskagent.cn/plugins/learning-records/'
for path in ['demo','openapi.json']:
 with urllib.request.urlopen(base+path,timeout=20) as r:
  data=json.load(r)
  print(path,r.status,data.get('servers', 'accessible'))
