from pathlib import Path
import hashlib
import json
import re
import shutil
import zipfile

ROOT = Path(__file__).resolve().parents[2]
DEST = ROOT / '比赛资料/智能体大赛/交付/女娲平台接手包_20261018'
ARCHIVE = DEST.with_suffix('.zip')
if DEST.exists() or ARCHIVE.exists():
    raise SystemExit('Target already exists; preserve the existing package instead of overwriting.')
DEST.mkdir(parents=True)
excluded = {'node_modules', '.git', '__pycache__', '.build-deps', 'data', 'output', 'dist'}
blocked_suffixes = {'.db', '.sqlite', '.sqlite3', '.log', '.pem', '.key', '.pfx', '.p12', '.zip', '.gz'}

def copy_file(rel, target=None):
    src = ROOT / rel
    dst = DEST / (target or rel)
    if not src.is_file():
        raise RuntimeError('Missing selected source: ' + str(rel))
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)

def copy_tree(rel):
    src = ROOT / rel
    for p in src.rglob('*'):
        if not p.is_file() or p.is_symlink():
            continue
        sub = p.relative_to(src)
        if str(rel).replace('\\', '/') == 'SkyAsk/server/db' and sub.parts[0] == 'scripts':
            continue
        if any(x in excluded for x in sub.parts) or p.suffix.lower() in blocked_suffixes:
            continue
        if p.name.startswith('.env') or '.bak' in p.name or '.db-' in p.name:
            continue
        copy_file(p.relative_to(ROOT))

for tree in ['SkyAsk/src', 'SkyAsk/public']:
    copy_tree(tree)
for name in ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'index.html', 'vite.config.ts',
             'tsconfig.json', 'tsconfig.node.json', 'tailwind.config.js', 'postcss.config.js',
             'components.json', '.eslintrc.json', '.eslintignore', '.gitignore', '.editorconfig', '.prettierrc']:
    copy_file('SkyAsk/' + name)
for tree in ['config', 'constants', 'controllers', 'db', 'mcp', 'middleware', 'routes', 'services', 'utils', 'tests']:
    copy_tree('SkyAsk/server/' + tree)
for name in ['index.js', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']:
    copy_file('SkyAsk/server/' + name)
for name in ['chat-stream.test.cjs', 'verify-learning.cjs', 'verify-self-checks.cjs']:
    copy_file('SkyAsk/scripts/' + name)

for tool in ['original-practice-plugin', 'learning-records-plugin', 'flight-principles-mcp', 'learning-diagnosis-mcp']:
    for part in ['src', 'test', 'scripts']:
        if (ROOT / 'tools' / tool / part).is_dir():
            copy_tree('tools/' + tool + '/' + part)
    copy_file('tools/' + tool + '/package.json')
    for spec in (ROOT / 'tools' / tool).glob('openapi*.json'):
        if 'demo' not in spec.name:
            copy_file(spec.relative_to(ROOT))

competition = '比赛资料/智能体大赛/'
copy_file(competition + '关于开展2026年四川省大学生“智能体+”大赛的通知.pdf', '比赛要求/正式通知.pdf')
copy_file(competition + '2026-09-11 14-32-53.docx', '比赛要求/培训原始记录.docx')
copy_file(competition + '女娲开发/云朵完整落地方案_20261018.md', '方案/云朵完整落地方案.md')
for name in ['Agent拍照搜题与附件输入_20261018.md', '流式回复修复_20261018.md']:
    copy_file('SkyAsk/docs/' + name, '方案/' + name)
for name in ['出题节点提示词.txt', '审题节点提示词.txt', '简答评价节点提示词.txt', '多题型_OpenAPI.json']:
    copy_file(competition + '交付/平台/女娲/多题型插件/' + name, '女娲配置/' + name)
for p in (ROOT / (competition + '交付/平台/女娲/多题型插件/原生插件')).glob('*.plugin'):
    copy_file(p.relative_to(ROOT), Path('女娲配置/多题型插件') / p.name)
copy_file(competition + '交付/通用/接口/学习档案_飞问登录版_OpenAPI.json', '女娲配置/学习档案只读_OpenAPI.json')
for p in (ROOT / (competition + '女娲开发/节点代码/女娲直接粘贴')).glob('*.js'):
    copy_file(p.relative_to(ROOT), Path('女娲配置/节点代码') / p.name)

def write(name, text):
    p = DEST / name
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text.strip() + '\n', encoding='utf-8')

write('SkyAsk/server/.env.example', '''
# Example only. Supply all real values using the destination's secret configuration.
# Frontend Vite proxy uses 8080. Do not point development tests to the production DB.
PORT=8080
NODE_ENV=development
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=replace_me
DB_PASSWORD=replace_me
DB_NAME=flyask_dev
JWT_SECRET=replace_with_your_own_random_secret_at_least_32_characters
CORS_ORIGIN=http://localhost:5173
# Legacy variable names configure a Chat Completions gateway, NOT a published Agent.
# Implement the platform's actual published-Agent adapter separately.
NUWA_API_ENDPOINT=
NUWA_API_KEY=
NUWA_MODEL=
NUWA_SPEED_MODEL=
NUWA_GUIDE_MODEL=
NUWA_VISION_MODEL=
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_URL=
''')
write('AGENTS.md', '''
# 飞问／云朵接手约定
先读00_给平台AI的任务.md和方案/云朵完整落地方案.md。这是已有项目的继续开发，不要重做成静态展示页。
用户要求网站、女娲教学智能体、Web/Windows EXE/Android APK；用真实能力和数据，不生成演示学生档案、假工具调用或虚假保存结果。
保留现有接口、账号、工具名称和旧调用兼容。优先更新现有女娲组件，不让用户反复重装导入。平台既有知识库直接复用，不重新上传本地教材。
使用pnpm。SkyAsk为React/Vite/TypeScript，server为Express/MySQL。不要把平台会话ID作为学生身份，不接受模型任意userId读写。
不得输出模型私密思维链；只展示真实处理状态和工具事件。不得为打通客户端而放开所有来源或取消权限检查。
所有密钥、生产数据库、个人数据、练习状态及私有资料不在此包；由用户在平台安全配置中提供。不要索要在公开聊天中粘贴密钥。
原始比赛通知是要求依据，培训记录是参考材料；若附件与当前用户需求冲突需明确区分。未核验最新赛事截止，不凭历史日期承诺提交。
完成后给出真实可访问链接、配置/发布状态、测试证据和剩余缺口。源码存在不等于已部署，接口测试不等于平台/三端验收。
''')
write('00_给平台AI的任务.md', '''
# 请继续完成飞问网站与女娲云朵智能体

这是我现有项目的精简源码交接包。请读取后直接接手实现，先盘点你在当前女娲空间能够访问的已有智能体、知识库、插件、MCP和工作流；优先复用升级，不要求我反复删除、重装、重新配置。

## 要完成什么
1. 根据“比赛要求/正式通知.pdf”建设可参赛、评委可独立使用的云朵智能体和飞问网站；提交项以最新比赛页面核验，历史日期不能当已确认截止。
2. 云朵有快速版和学习版：共用真实知识、练习状态和工具；快速版简洁解释，学习版一次引导一个问题，明确要完整解析时可以展开。
3. 支持文字、语音输入，输入区右下角有语音按钮和加号，加号可拍照、选相册、选文件。上传原题走识别与辅导，不能全部变成原创出题。
4. 支持跨科综合答疑、必要计算；现有五库是飞行原理、飞行性能、航空气象、飞行系统、载重平衡与飞行计划。不能强制用户先选科，也不要固定五科互斥检索。
5. 完成有依据的原创练习：单选、多选、判断、填空、数值、简答；保留首次作答原文，提示不是错误答案，简答按真实评分依据评价，不确定时待核对。
6. 完成本人学习档案、趋势、诊断建议、练习记录同步、错题与复习闭环。没有真实记录就显示暂无记录，不生成演示数据。
7. 正文打字机流式输出，展示真实检索和工具状态；不显示或编造模型内部思考过程。
8. 网站与女娲发布智能体真正接通；最后仍需Web、Windows EXE和Android APK。若当前平台不能构建原生包，交付完整工程与实际构建缺口，不能用下载按钮冒充安装包。

## 从哪里开始
先读方案/云朵完整落地方案.md。按三组能力、四条工作流实现：检索学习依据、开始民航练习、提交民航作答、学习回顾与建议。文件里的新检索及同步结构是待开发设计，不是已经完成的代码。
SkyAsk/src是现有真实网站；SkyAsk/server是业务后端；tools保留可复用练习、档案及MCP源码。女娲配置包含实际插件契约、提示词和已适配export default async function main(args)的节点代码。五份节点代码只是现有校验逻辑，不包含完整多查询检索。

## 当前状态，务必如实处理
- 网页当前AI客户端使用Chat Completions网关形态，文件名nuwaClient不能证明它调用了女娲发布Agent。请根据你平台实际API开发适配，不要猜URL或仅换model名称。
- 拍照/附件和SSE修复已经在本地源码中，尚未证明正式线上及原生设备可用。
- 多题型练习服务会保存本次练习，但personal_record_saved=false；尚未写入飞问个人记录。
- 档案只读授权已有契约。写入需独立受限授权和服务端归属校验，不能把只读码升级成写权限。
- 原有前端题库是数据库业务；本包没有题库/学生数据库。未连数据时呈现真实空态，不能为了展示制造记录。
- 旧关键词评分、匿名演示分支或旧接口若在源码中出现，是兼容历史，不得被当作正式简答语义评分或真实学生数据。已有测试夹具仅用于隔离测试。
- 当前空间已有组件名称与新插件名称可能不同，先比对URL和字段，不仅凭名字判断，也不重复导入已有版本。

## 不需要再向我索取什么
原始教材与知识文件不在包里：复用女娲空间现有知识库。部分已有解析内容有乱码或短摘要问题，需核对和报告，不能宣称已全量清洗。私有原件需用户确认后再单独提供，不能自动重传。
本包没有生产.env、访问密钥、JWT、数据库或学生记录；不要据此创建假数据。配置缺项请列出变量用途，并引导在平台密钥配置中补齐。

## 验收
至少验证综合答疑、照片条件确认、六题型完整作答、提示/解析、不确定简答、授权失效、双账号隔离、超时恢复、重复提交幂等、真实流式。女娲作品链接与飞问中要能找到对应真实执行记录。
交付实际发布链接、运行与配置说明、真实完成/未完成清单；完成度要依据发布态，不能只交一份计划或截图。
''')
write('01_目录与启动说明.md', '''
# 目录与启动

- 比赛要求：正式通知PDF和培训原始记录，供平台AI提取比赛要求。
- 方案：唯一当前整体方案与已有附件/流式实现说明；没有混入五科固定分支旧教程。
- SkyAsk：现有网站及后端必要源码、锁文件、测试、配置。未放dist/node_modules/日志/数据库。
- tools：原创多题型、只读档案、教学计算和学习诊断四个服务。保留原目录关系：诊断服务会引用flight-principles-mcp源码。
- 女娲配置：五份多题型原生.plugin、OpenAPI、提示词、节点代码；不是完整可导入.workflow，空间组件ID需使用当前平台真实ID。

网站：在SkyAsk执行pnpm install --frozen-lockfile、pnpm check、pnpm build。
后端：在SkyAsk/server执行pnpm install --frozen-lockfile；按.env.example在安全环境中配置专用MySQL与JWT，再pnpm start。端口示例8080与Vite代理一致。node db/init.js会建表，只允许明确指定开发库后使用，不能对生产库盲目执行。
开发网页：在SkyAsk执行pnpm dev。正式访问建议同源/api/v1反向代理，保留现有Cookie/CSRF/来源校验。
源代码中的原生产域名仅是兼容默认值，不代表已授予平台AI修改生产环境的权限。不要使用现有域名访问真实学生数据做测试。

练习服务：生产启动需要服务端私有题目标识密钥文件与持久化目录，沿用已有部署时不得换密钥，否则旧题目可能失效；本包不含密钥和练习状态。
MCP和档案服务：各自package.json定义启动方式，正式接入优先复用现有HTTPS服务，具体见女娲配置/现有服务.md。

测试：保留后端测试，但旧run-all依赖独立MySQL测试库及未打包的旧导入数据，不能直接宣称全量可运行或用生产库替代。可先按测试声明运行不依赖数据库的node --test测试；完整集成数据由隔离测试夹具准备，不得写入正常产品流程。
本包不包含历史Flutter、独立agent框架、整套知识库、部署SSH脚本、旧发布包和后台批处理，不需要拿它们重搭第二套产品。
''')
write('女娲配置/现有服务.md', '''
# 保留兼容的真实服务

生产地址用于核对既有配置，不是自动修改/部署授权。

教学计算MCP：https://flyaskagent.cn/flight-principles/mcp
工具：calculate_mach、calculate_lift、calculate_stall_speed_ratio。
学习诊断MCP：https://flyaskagent.cn/learning-diagnosis/mcp
工具：diagnose_learning，只收合格匿名统计，不直接读取学生数据库。
截图曾把计算MCP接成诊断URL；请核对当前组件，优先在原组件修正并保存部署，不删除重建。

多题型基址：https://flyaskagent.cn/plugins/original-practice/aviation
GET /catalog；POST /start、/respond、/assess、/status。直接返回业务对象，没有data包装。
原生插件、OpenAPI和源码一并提供。sources_json/question_json/review_json在知识库命题工作流中必须真实绑定，不能省略后落到旧数值模板。
个人档案：以学习档案只读_OpenAPI.json为准，保留当前本人短期授权方式，不能让模型任选userId。
旧数值契约仍由tools/original-practice-plugin保留，不能破坏飞问现有调用。

包内没有实际女娲Agent ID、空间组件ID或API密钥。应在当前空间发现和配置，不要编造。
''')

# Detect literal production secrets against local environment values without printing them.
secrets = set()
for envfile in [ROOT/'SkyAsk/server/.env', ROOT/'SkyAsk/.env']:
    if envfile.exists():
        for line in envfile.read_text(encoding='utf-8-sig').splitlines():
            m = re.match(r'\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)', line)
            if m and re.search(r'(PASSWORD|SECRET|API_KEY|ACCESS_KEY|SERVICE_TOKEN)', m[1]):
                value = m[2].strip().strip('"\'')
                if len(value) >= 8 and value not in {'replace_me', 'your_password'}:
                    secrets.add(value.encode())

hits = []
for p in DEST.rglob('*'):
    if p.is_file():
        raw = p.read_bytes()
        if any(s in raw for s in secrets) or re.search(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----', raw):
            hits.append(str(p.relative_to(DEST)))
if hits:
    raise SystemExit('Sensitive content detected in copied files; package not created. Files: ' + ', '.join(hits))

manifest = []
for p in sorted(DEST.rglob('*')):
    if p.is_file():
        raw = p.read_bytes()
        manifest.append({'path': p.relative_to(DEST).as_posix(), 'bytes': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()})
write('文件清单.json', json.dumps(manifest, ensure_ascii=False, indent=2))
with zipfile.ZipFile(ARCHIVE, 'x', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for p in sorted(DEST.rglob('*')):
        if p.is_file():
            z.write(p, Path(DEST.name) / p.relative_to(DEST))
with zipfile.ZipFile(ARCHIVE) as z:
    if z.testzip() is not None:
        raise RuntimeError('ZIP integrity failed')
print(json.dumps({'folder': str(DEST), 'zip': str(ARCHIVE), 'files': len(manifest)+1,
                  'zip_bytes': ARCHIVE.stat().st_size, 'secret_scan': 'passed', 'zip_integrity': 'passed'}, ensure_ascii=True))
