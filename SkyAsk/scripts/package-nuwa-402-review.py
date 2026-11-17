"""Export complete application source structure, never runtime data or credentials."""
from pathlib import Path
import os, re, json, hashlib, zipfile

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'SkyAsk/output/女娲402排查'
OUT.mkdir(parents=True, exist_ok=True)
ZIP = OUT.parent / '女娲402排查_完整项目结构.zip'
roots = ['SkyAsk', 'agent', 'feiwen-ask', 'tools/coze-learning-bridge',
         'tools/original-practice-plugin', 'tools/flight-principles-mcp',
         'tools/learning-diagnosis-mcp', 'tools/learning-records-plugin',
         'tools/nuwa-plugin-packaging', '比赛资料/智能体大赛/交付/通用',
         '比赛资料/智能体大赛/交付/平台/女娲']
skip = {'node_modules','.git','.pnpm-store','.claude','.workbuddy','.vscode',
        'output','dist','uploads','data','state','logs','backups','coverage',
        '__pycache__','.venv','venv','.dart_tool','build','.idea','统一实装包'}
text_ext = {'.js','.ts','.tsx','.jsx','.cjs','.mjs','.py','.dart','.json','.yaml',
            '.yml','.md','.txt','.html','.css','.scss','.svg','.workflow','.sh',
            '.ps1','.toml','.xml','.ini','.conf','.gitignore','.sql'}
asset_ext = {'.png','.jpg','.jpeg','.webp','.ico','.woff','.woff2','.ttf'}
known = set()
for env in [ROOT/'SkyAsk/server/.env',ROOT/'SkyAsk/.env']:
    if env.exists():
        for line in env.read_text(encoding='utf-8-sig').splitlines():
            if '=' not in line or line.lstrip().startswith('#'): continue
            k,v=line.split('=',1);v=v.strip().strip('"\'')
            if re.search('KEY|SECRET|PASSWORD|TOKEN',k,re.I) and len(v)>=8:known.add(v)

def clean(s):
    for value in sorted(known,key=len,reverse=True):s=s.replace(value,'REDACTED_LOCAL_SECRET')
    s=re.sub(r'\bak-[A-Za-z0-9]{20,}\b','REDACTED_AGENT_API_KEY',s)
    s=re.sub(r'\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b','REDACTED_JWT',s)
    s=re.sub(r'-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----','REDACTED_PRIVATE_KEY',s)
    return s

files={};redacted=[];omitted=[];dirs=set()
for root in roots:
    for d, children, names in os.walk(ROOT/root):
        children[:]=sorted(c for c in children if c not in skip and not c.startswith('.'))
        rel=Path(d).relative_to(ROOT).as_posix();dirs.add(rel)
        for name in sorted(names):
            p=Path(d)/name;r=p.relative_to(ROOT).as_posix()
            if p.is_symlink() or (name.startswith('.env') and 'example' not in name) or re.search(r'credential|\.timestamp-|\.log$|\.db$|\.sqlite|\.pem$|\.key$',name,re.I):
                omitted.append(r);continue
            if p.suffix.lower() not in text_ext|asset_ext and name not in {'.gitignore','.npmrc','.editorconfig','.prettierrc','.eslintignore'}:continue
            if p.suffix.lower() in asset_ext and not any(x in {'src','public','lib','assets'} for x in p.relative_to(ROOT).parts):
                omitted.append(r);continue
            if p.stat().st_size>5*1024*1024:omitted.append(r);continue
            data=p.read_bytes()
            if p.suffix.lower() in text_ext or name.startswith('.'):
                try:
                    s=data.decode('utf-8-sig');c=clean(s)
                except UnicodeDecodeError:omitted.append(r);continue
                if c!=s:redacted.append(r)
                data=c.encode('utf-8')
            files[r]=data
for name in ['项目说明.md','资料总索引.md','AGENTS.md']:
    files[name]=clean((ROOT/name).read_text(encoding='utf-8-sig')).encode('utf-8')
for p in sorted((ROOT/'知识库/上传女娲').iterdir()):
    if p.is_dir():dirs.add('知识库/上传女娲/'+p.name)
tree='完整应用目录结构（依赖、运行数据及构建输出不包含在导出中）\n\n'+'\n'.join(sorted(dirs))+'\n'
files['排查说明/项目目录树.txt']=tree.encode('utf-8')
files['排查说明/本地HTTP实测.json']=(ROOT/'SkyAsk/output/live-native-audit/local-http-verification.json').read_bytes()
files['SkyAsk/server/.env.review.example']=b'''NODE_ENV=development
PORT=8080
HOST=127.0.0.1
CORS_ORIGIN=http://127.0.0.1:5173,http://localhost:5173
DB_HOST=127.0.0.1
DB_PORT=3307
DB_USER=REPLACE_LOCALLY
DB_PASSWORD=REPLACE_LOCALLY
DB_NAME=flyask
JWT_SECRET=REPLACE_WITH_AT_LEAST_32_RANDOM_CHARACTERS
NUWA_NATIVE_AGENT_ENABLED=true
NUWA_AGENT_API_KEY=REPLACE_WITH_GUIDE_AGENT_KEY
NUWA_SPEED_AGENT_API_KEY=REPLACE_WITH_SPEED_AGENT_KEY
NUWA_NATIVE_GUIDE_ID=33295753
NUWA_NATIVE_SPEED_ID=33301418
'''
readme='''# 女娲发布API 402排查包

## 请优先帮助确认的问题
同一作品在女娲网页预览可运行（作者反馈），但后端调用发布会话API时，学习版与快速版均在聊天阶段返回包含HTTP 402的失败事件。两个智能体已分别配置独立API Key，Key未包含在本包。请确认两个智能体的发布版本、审核状态、API调用权限、模型通道及额度。更新发布后尚待审核是作者提出的可能原因，尚未确认。

## 真实调用路径
飞问网页 → POST /api/v1/ai/chat → 本站JWT校验 → publishedAgentChat → 女娲发布会话API。不是iframe，也不是浏览器直接携带Key调用。
1. POST https://agent.nuwax.com/api/v1/chat/conversation/add
   Authorization: Bearer <对应智能体Key>
   JSON: {"agentId":33295753,"devMode":false}（快速版33301418）
   结果：HTTP 200，业务code=0000，返回真实会话ID。
2. POST https://agent.nuwax.com/api/v1/chat/<真实会话ID>
   同一Key，JSON: {"conversationId":<真实会话ID>,"message":"请用一句话解释力臂，不出题，不读取个人记录。","variableParams":{"learning_code":"","learning_enabled":"false","chat_mode":"guide"},"debug":false,"selectedComponents":[]}
   结果：聊天事件内模型调用失败，包含HTTP 402。快速版同样失败。
注意：本站SSE及平台外层HTTP可能为200；失败发生在事件内，不能把200当作回答成功。

## 用户先前看到的上游错误原文
402 Payment Required from POST http://47.109.194.91:18086/api/proxy/model/chat/completions
当前封装只把该类事件转为安全错误，不显示上游原始凭证或内部推理。

## 重点代码入口
- SkyAsk/server/utils/nuwaPublishedAgent.js：发布会话创建、SSE解析与402识别。
- SkyAsk/server/services/publishedAgentChat.js：两种模式独立Key、会话映射、临时学习授权。
- SkyAsk/server/controllers/aiController.js：网站聊天入口与事件输出。
- SkyAsk/server/db/platformConversations.js：本站用户、会话、模式隔离。
- SkyAsk/server/config/env.js：环境配置；实际.env不提供。
- SkyAsk/src/pages/CloudChatPage.tsx：自己的聊天界面。
- SkyAsk/src/router/index.tsx：首页及/agent转到/chat。
- SkyAsk/scripts/audit-published-agent.cjs：元信息脱敏检查。
- SkyAsk/server/tests/*：发布协议、402事件及账号隔离测试。
- 排查说明/本地HTTP实测.json：本地注册、登录、两模式错误与临时账号清理结果。

## 目录范围与复现
保留SkyAsk网页/后端/Flutter目录、agent、feiwen-ask、五项相关业务工具/MCP、女娲工作流与通用契约的相对路径，完整文件清单见同目录JSON。目录树包含空目录；ZIP也保留目录项。pnpm用于网站依赖管理。后端与tools须保持兄弟目录关系，禁止仅复制server后改变相对路径。
本包是源码排查快照，不是已完成上线的交付包。请勿自动启动生产数据库初始化，勿把环境模板当作真实配置；由账号持有人在受控环境填入自己的配置。

## 排除内容
不含.env真实值、JWT、API Key、数据库文件/备份、学生记录、聊天上传、node_modules、构建输出、整套知识库原文及清洗缓存。已提供schema源码与知识库六科目录结构。源码中发现的本机配置秘密已替换为REDACTED标记，替换文件见清单。个别历史部署说明可能已过时，请以本文件的当前实测为准。
另有出题工作流coverage为空的问题，与本次不调用工作流也发生的402分开排查，不能互相归因。
'''
files['请先阅读_402复现与项目入口.md']=readme.encode('utf-8')
manifest={'files':[{'path':p,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()} for p,b in sorted(files.items())],
          'redacted_files':redacted,'excluded_runtime_or_sensitive_paths':omitted,
          'notes':'目录范围见说明。未包含密钥与运行数据；无生产上线操作。'}
files['排查说明/完整文件清单.json']=json.dumps(manifest,ensure_ascii=False,indent=2).encode('utf-8')
for p,b in files.items():
    if Path(p).suffix.lower() in text_ext or p.endswith('.example'):
        text=b.decode('utf-8',errors='ignore')
        if any(v in text for v in known) or re.search(r'\bak-[A-Za-z0-9]{20,}\b',text):raise RuntimeError('Secret scan failed: '+p)
with zipfile.ZipFile(ZIP,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
    for directory in sorted(dirs):z.writestr(directory+'/',b'')
    for p,b in sorted(files.items()):z.writestr(p,b)
with zipfile.ZipFile(ZIP) as z:
    if z.testzip():raise RuntimeError('ZIP integrity check failed')
    if any(p.endswith('/.env') or '/node_modules/' in p or p.endswith('.db') for p in z.namelist()):raise RuntimeError('Excluded data in package')
for name in ['请先阅读_402复现与项目入口.md','排查说明/项目目录树.txt','排查说明/完整文件清单.json']:
    target=OUT/Path(name).name;target.write_bytes(files[name])
print(json.dumps({'zip':str(ZIP),'source_files':len(files),'directories':len(dirs),'redacted_files':len(redacted),'bytes':ZIP.stat().st_size},ensure_ascii=False))
