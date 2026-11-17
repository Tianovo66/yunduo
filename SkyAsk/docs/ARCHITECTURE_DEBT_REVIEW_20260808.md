# 飞问 SkyAsk · 架构债务复查报告（2026-08-08）

> 视角：**架构坏味敏感审查**——"每一段单独看都合理，但合在一起破坏系统一致性"
> 依据：对 `server/`、`src/`、`hangyi_quiz/lib/`、`agent/` 的实读 + 与 `CLAUDE.md`、`docs/ARCHITECTURE_AUDIT.md`、`docs/ARCHITECTURE_AUDIT_FIXES.md` 逐条对照
> 重点：最近 3 个月新增/修改的代码（本次 R2/R3/R4 修复 + 安全加固、Web 路由/鉴权重构）

## 0. 基线：显式约定文件与本次改动正面清单

**已存在的显式约定**：
| 文件 | 性质 |
|---|---|
| `SkyAsk/CLAUDE.md` | 前端模板 Agent 契约（强制 `pnpm`、目录映射、`pnpm check` 门槛） |
| `docs/ARCHITECTURE_AUDIT.md` | 2026-08-07 对抗式审计（17 项，M1-M12/A1-A6/R1-R6/P1-P4/C1-C6） |
| `docs/ARCHITECTURE_AUDIT_FIXES.md` | 对应修复动作清单（红/高/中/低四档） |

**本次改动中已确认修复的审计项（正面，不再重复报告）**：
- M1（token 落盘）→ Web 端已改 **httpOnly Cookie + 内存 token**（`src/lib/api.ts` 旧 localStorage 代码已注释）
- M2（refresh 不可撤销）→ `revoked_tokens` 黑名单 + `POST /api/auth/logout`
- M3/M4（AI 长度上限 + 越狱护栏）→ `message 1-2000` + `detectJailbreak`/`guardAnswerLeak` + **先缓冲后下发**
- M5/M6（CORS/密钥）→ 白名单数组 + `JWT_SECRET≥32` 启动即 throw
- M7/M8（注册/登录限流）→ `loginLimiter` per-IP 失败锁定
- A2（双 DB 句柄）→ `initDatabase()+getDb()` 单例（`db/queries.js:1-5`）
- A3 部分（随机抽题）→ `getRandomQuestions` 改随机偏移窗口 + 批量 IN
- A4（统计缓存）→ `config/cache.js` + 按用户失效
- M10（空函数）→ `fileMagicCheck` 已消失
- C3（Flutter 刷新单飞）→ `hangyi_quiz/lib/services/api_service.dart:24-31` `_refreshing` 去重已实现
- R4 due 分支 P0、多空填空 `[0,1]` 误判、删除影响面 data 通道（`config/response.js` 第 5 参）

> ⚠️ 以下报告聚焦**修复本身引入/残留的一致性破坏**与**只修了 Web 没修 App** 的部分。

---

## 一、立即需要修正的破坏性问题

### D1 🔴 高 —— 「今天」三重时间口径并存
**文件/片段**：
- 签到/连击/每日题按**本地日**：`server/db/learningQueries.js`（`todayStr()` 本地日期、`checked_in_today: p.last_checkin_date === today` L38）
- 统计「今日答题」按 **UTC 日**：`server/db/queries.js:781` `date(created_at)=date('now')`
- AI 每日预算按 **UTC 日**：`server/middleware/aiBudget.js:16` `new Date().toISOString().slice(0,10)`

**违反约定**：库内统一存 UTC、展示层转本地（`learningQueries.js:31` 的 `utcToLocalStr` 注释明确"库内历史字段统一是 UTC"）——stats 与 aiBudget 没有遵守这条自己写下的约定。
**风险**：北京时间 00:00–08:00 之间，`/api/stats/mine` 的 `todayCount` 显示的是**昨天**的数据；AI 额度到 08:00 才重置；而签到/每日题按本地日。首页"今日答题 X"与打卡日界对不上，用户可感知，且一旦做"今日完成度"联动即出错。
**修正方向**：统一日界。建议 `learningQueries.js` 导出一个 `localTodayStr()` 共用，stats/aiBudget 复用；或显式声明"全部按 UTC 日"并同步前端展示。加 `TZ=Asia/Shanghai` 注入测试。

### D2 🔴 高 —— AI SSE 链路无服务端超时 + 「流式」实际是单块
**文件/片段**：
- `server/utils/nuwaClient.js`：`fetch(url, { signal })` —— `signal` 永远无人传入，**无任何超时**；女娲挂起则连接永久占用
- `server/controllers/aiController.js:88`：`onChunk: (chunk) => { fullReply += chunk; }` —— 只累积不下发，`onDone` 才一次性 `res.write`（伪流式）
- `src/lib/services.ts:292`：Web 用原生 `fetch` 调 SSE，**无 AbortController 超时**（axios 的 60s 超时覆盖不到这条通道）
- `hangyi_quiz/lib/services/api_service.dart:106`：Flutter `receiveTimeout 30s`，长回复可能被**截断**

**违反约定**：外层 Web/Flutter 都有超时配置（`api.ts timeout:60000`），唯独外部 AI 调用这条最长、最贵的链路没有；且"流式"被护栏缓冲改成了"等全文再发"，与前端 `SseEvent.type==='chunk'` 的逐块渲染约定名存实亡。
**风险**：女娲无响应 → 用户挂起无反馈；Flutter 30s 截断 → 半截回复；服务端连接泄漏。
**修正方向**：`nuwaStreamChat` 内置 `AbortSignal.timeout(60000)`（或由 aiController 传入，随 `req.close` 联动 abort）；流式下可改为「分块护栏」（对已累积文本做前缀泄露检测，安全前缀先发），或明确接受伪流式并缩短 `maxTokens`。

### D3 🟡 中高 —— 同一规则两处维护已漂移（admin 字段上限）
**文件/片段**：
- 路由层：`server/routes/admin.js:81` `stem max 2000`；`:83` `correct_answer max 5000`
- 控制器层：`server/controllers/adminQuestionController.js:123` `stem > 5000`；`:130` `ca > 10000`

**违反约定**：`routes/admin.js` 头注释明确"两层职责不重叠（格式级 / 语义级）"，但长度上限在两个层都出现且**数值不一致**——格式级反而比语义级更严。
**风险**：20 空的多空填空，正确答案 JSON 超 5000 字被路由拒绝（控制器本意允许 10000）；题干 2001–5000 同理。管理员创建合法长题会莫名 400，且两侧注释都会让人觉得"自己是对的"。
**修正方向**：上限收敛为单一常量（如 `constants/limits.js`），路由与控制器同源 import；或按 FIXES 文档"格式级/语义级"彻底分层——长度归一处，另一处删除。

### D4 🟡 中高 —— 幂等约束形同虚设（无 client_uuid 即重复计数）
**文件/片段**：
- `server/db/init.js:142` `UNIQUE(user_id, question_id, client_uuid)`
- `server/controllers/questionController.js` answer：`client_uuid: client_uuid || null`
- SQLite 语义：UNIQUE 索引中 NULL 互不相等（init.js:470 注释自认）

**违反约定**：FIXES 文档 M12 设计意图是"离线队列幂等去重"，但 Web/Flutter 单题作答**默认不传 client_uuid**（`questionController.answer`、`examController.submit` 均 `|| null`），于是同一题重复作答会插入多条 `user_records`：`stats.todayCount` 虚增、`scheduleMistakeReview`/`upsertMistakeBook` 副作用每次重跑。
**风险**：用户从收藏/错题本反复作答同一题 → 统计与 SM-2 调度失真。
**修正方向**：客户端作答固定生成 `client_uuid`（或服务端改为 `UNIQUE(user_id, question_id)` 语义 + `answered_at` 覆盖）；至少在 `answer()` 对同题重复作答做"更新而非插入"。

### D5 🟡 中高 —— 两套「云朵」产品一致性（领域级，未拍板）
**文件/片段**：
- `agent/prompts/cloud-assistant.md`：**直接给正确答案 + 变式题**（DeepSeek）
- `server/utils/aiSystemPrompt.js`：**严格不泄露答案**（女娲）；`server/controllers/aiController.js` 加护栏强制不泄露
- 全仓无任何 import/HTTP 关联（`agent/` 本次未动）

**违反约定**：同一产品同一 IP「云朵」，两种相反行为、两个 LLM 来源、零连线——`ARCHITECTURE_AUDIT.md` P4 已点出"云朵"缺 RAG 与统一调度，本项是它的延伸。
**风险**：任一渠道上线即出现"同一个云朵，一个给答案一个不给"的品牌与合规事故；Agent 侧答案无护栏（无 `guardAnswerLeak`）。
**修正方向**：定调二选一（并存为内部分工，或收敛为后端统一调度）。见 `项目结构与模块总览.md` §6.1。

---

## 二、正在累积的架构债务

### E1 🟡 中 —— 错误处理三套样式 + `validate()` 死助手
**文件/片段**：`server/config/response.js` 的 `validate()` **全仓零调用**（死代码）；`routes/admin.js:31` 自写 `check` 包装；其余 14 处路由内联 `validationResult` 样板（`routes/{auth,ai,questions,exam,mistakes,favorites,learning,stats,upload}.js`）。
**违反约定**：刚新增的"统一响应封装"只有 `ok/fail` 被采纳，`validate` 被绕过；校验失败响应是直连 `res.status(400).json`（旧样式），与控制器 `fail()` 并存。
**风险**：新代码不知道跟哪个风格；错误响应体字段（是否含 `data`）不一致。
**修正方向**：二选一——路由全部改走 `validate()`（删内联样板），或删除 `validate()`（承认它没被采纳），并把 `check` 提升为共享中间件。

### E2 🟡 中高 —— 填空「线格式」三端重复实现（契约无护栏）
**文件/片段**：`server/utils/scoring.js` `parseFillUserAnswer` / `src/lib/quiz.ts:59,79` `encodeFillAnswer/decodeFillAnswer` / `hangyi_quiz/lib/widgets/common_widgets.dart:289,299` `encodeFillAnswer/decodeFillAnswer`。三份实现仅靠注释"与后端 parseFillUserAnswer 口径一致"同步。
**违反约定**：R1/C1（判分单一事实源）只收回了"判分结论"，**线格式编码仍是三端各写一份**；后端测试看不到 Dart/TS 代码，无法断言一致。
**风险**：R3 的 `[0,1]` 单空误拆就是这一类；任一端微调（trim、补齐、半角）即静默漂移。
**修正方向**：抽出"线格式规范"为共享文档 + 三端各自实现同组 golden 用例（含 `[0,1]`、空串、多空补齐、半角），CI 互比输出。

### E3 🟡 中 —— 死双胞胎判分函数（注释弃用但未删）
**文件/片段**：`src/lib/quiz.ts:133,157` `normalizeAnswer/isAnswerCorrect`（`QuestionDetailPage.tsx:6-8` 导入已注释）；`hangyi_quiz/lib/widgets/common_widgets.dart:243,268` `normalizeQuizAnswer/isQuizAnswerCorrect`（`question_detail_screen.dart:102` 调用已注释）。
**违反约定**：项目约束"仅注释不删除"（USER 档案）导致旧实现以注释形态**永久驻留**；且 `quiz.ts:382` 注释仍声称"与后端 normalizeAnswer 口径保持一致"——行为契约并未真正废除。
**风险**：后人误以为还在用而复活；或按注释口径修改后端后两端再次漂移。
**修正方向**：接受"不删除"约束的前提下，加 `@deprecated` JSDoc + lint 规则（被调用即 fail）；文档化"判分权威=后端"作为唯一行为契约。

### E4 🟡 中 —— 命名双轨 + 适配器扩散（同一概念三种叫法）
**文件/片段**：后端下发 `records/mistakes`（snake）；`src/lib/api.ts:14-33` `camelizeKeys` 转 `records/mistakes`；`src/lib/services.ts:440-457` 再适配成前端类型 `userRecords/mistakeBook`（双重 `??` 兜底）。SSE 事件在 `services.ts:332-339` 又手动做一次 `session_key→sessionKey`。
**违反约定**：C2（snake/camel 双轨）未用 codegen/schema 解决，而是靠"拦截器 + 手动映射 + 适配层"三件套补丁；每新增一个非 axios 通道（fetch/SSE/上传）都要手工记得映射。
**风险**：新字段漏映射 → 静默 `undefined`（历史已发生过全盘判错）。
**修正方向**：删除适配层，让后端影响面字段直接与前端类型对齐（或前端类型改名），消灭"第三套命名"；SSE 事件改用 camelCase 下发。

### E5 🟡 中 —— 题型元信息三处手工同步
**文件/片段**：`server/constants/questionTypes.js` ↔ `src/lib/questionTypes.ts`（注释自认"新增题型时，前后端各改一处 + Flutter question.dart"）↔ `hangyi_quiz/lib/models/question.dart`（`questionType` 无枚举、默认 `'single'`）。
**违反约定**：FIXES 文档第 9 条（契约统一）未落地；靠注释纪律维持三处同步。
**风险**：essay 已经咬过一次（审计 R3 历史）；Flutter 端无枚举，新题型（如 `blank`）在 App 上静默按字符串透传。
**修正方向**：后端 `GET /api/admin/meta` 已有题型枚举——C 端下拉/渲染改为消费 `meta`，前端只留展示层；Flutter 建枚举 + 反序列化白名单校验。

### E6 🟡 中低 —— `growthLevels.ts` 死副本
**文件/片段**：`src/lib/growthLevels.ts:26-32` `getLevelByPoints` 阈值 0/200/600/1200，**全仓零调用**；后端 `server/utils/growth.js:11-15` `LEVELS` 才是权威（且带 `min`、前端副本没有）。
**违反约定**：权威在后端（`learningQueries` 已算好 `level` 并落库），前端仍留一份"示例值，待产品确认"的副本。
**风险**：某天被拿去渲染 → 与后端等级不同步。
**修正方向**：删除前端 `getLevelByPoints`（或改为消费后端返回的 `level` 字段），并在 lint 中禁止前端出现阈值常量。

### E7 🟢 低 —— `/api/subjects` 双路径
**文件/片段**：`server/index.js:74` `app.get('/api/subjects', ...)` 与 `server/routes/questions.js:9` `router.get('/subjects', ...)`（即 `/api/questions/subjects`）都注册了同一个处理器。Web（`services.ts:91`）与 Flutter（`api_service.dart:146`）均用 `/api/subjects`。
**违反约定**：同一资源两个入口，无路由表单一来源。
**风险**：未来在 `/api/questions/subjects` 上加了不同缓存/权限 → 两端行为分叉。
**修正方向**：删掉其一（建议保留 index 层 `/api/subjects`），并加一条"同一 controller 不得注册两条路径"的评审项。

### E8 🟢 低 —— `getWeaknessQuestions` 仍 N+1
**文件/片段**：`server/db/queries.js:775` `rows.map(r => db.prepare('SELECT ... WHERE id = ?').get(r.id))` 逐题单查（A3 只修了 `getRandomQuestions`）。
**风险**：题量上万后弱点专练延迟上升。
**修正方向**：复用批量 `IN` + options 批量加载（`getRandomQuestions` 已有现成写法）。

### E9 🟡 中低 —— aiBudget 三宗小账
**文件/片段**：`server/middleware/aiBudget.js`：内存 `Map`（多实例即失效）；UTC 日界（同 D1）；`budgetGate` 在 `res.on('finish')` 后 `consume`——**SSE 失败（statusCode 仍 200）也扣一次**。
**修正方向**：日界随 D1 统一；`consume` 改为在 `onDone` 成功路径扣减；多实例部署时换 Redis/DB 计数（与 A1 单实例约束绑定）。

### E10 🟢 低 —— AI 会话全文入库 + 参数不透传
**文件/片段**：`server/controllers/aiController.js:93` `saveAiMessage({content: userContext})` 存完整上下文（题干+选项+薄弱点），FIXES 文档建议"存脱敏摘要"未执行；`aiController.js:86` 调 `nuwaStreamChat({messages})` 不传 `model/maxTokens` → 走 nuwaClient 默认 `maxTokens:2048`，长答疑被**静默截断**。
**修正方向**：入库改存 `{question_id, user_message}` 摘要；按题型给 maxTokens 覆盖（essay 答疑 4096+）。

### E11 🟢 低 —— `getDueMistakes` SQL 冗余取答案列
**文件/片段**：`server/db/queries.js:276` SELECT 仍带 `q.correct_answer, q.explanation`（映射时剥掉，有测试守护）。
**风险**：映射层一旦漏剥即整库答案泄露（靠测试兜底，属"隐性地雷"）。
**修正方向**：直接从 SELECT 移除这两列（FIXES 文档反作弊项的彻底版）。

### E12 🟢 低 —— 约定文件与实际不符
**文件/片段**：`CLAUDE.md` 强制 `pnpm`，仓库实际为 `package-lock.json`（npm）；`biome.json` 与 `.eslintrc.json` 并存（R2 未二选一）。
**风险**：Agent 按 CLAUDE.md 跑 `pnpm` 会与现状冲突；Lint 双配置职责重叠。
**修正方向**：裁决并同步（改 CLAUDE.md 认 npm，或切回 pnpm）；Lint 二选一。

---

## 三、防御建议（自动化检查规则）

| # | 规则 | 防住的问题 | 落地方式 |
|---|---|---|---|
| C1 | **三端契约同步测试**：题型枚举 / 成长阈值 / 填空线格式，三端实现跑同一组 golden 用例互比 | E2/E5/E6 | node 脚本读三个源文件 diff；填空用共享用例集（`[0,1]`、空串、多空、半角） |
| C2 | **长度上限单一来源**：所有 `isLength` 上限抽到 `constants/limits.js`，路由与控制器同源 import | D3 | lint：禁止路由/控制器出现裸数字上限 |
| C3 | **时区注入测试**：`TZ=Asia/Shanghai` + UTC 双跑，断言 stats/checkin/aiBudget 同一日界 | D1/E9 | 测试固定 `new Date(2026-08-08T00:30:00+08:00)`，断言三处口径 |
| C4 | **响应样式统一闸门**：禁止 `res.status(x).json` 直连（`fail()` 例外）；`validate()` 二选一 | E1 | eslint no-restricted-syntax + 评审 checklist |
| C5 | **外部调用强制超时**：lint 禁止 `fetch` 不带 `AbortSignal.timeout`；SSE 前端通道必须带 AbortController | D2 | eslint rule + 代码评审闸门 |
| C6 | **死代码守卫**：已注释弃用的函数加 `@deprecated`，被调用即 lint fail；禁复活 | E3 | eslint `deprecation/deprecation` 插件 |
| C7 | **命名单一**：后端响应字段与前端类型同源（删除 `services.ts` 键名适配层，改由后端对齐或前端类型改名） | E4 | 代码评审 + api-e2e 断言字段名 |
| C8 | **幂等测试**：同一 user+question 无 client_uuid 重复提交，断言统计/SM-2 只算一次 | D4 | 扩展 `scoring-authority.test.js` |
| C9 | **AI 预算测试**：跨日界、失败不扣、超限 429 | E9 | 扩展 `ai-guardrail.test.js` |
| C10 | **部署基线检查**：`localhost` 不得出现在 Flutter 非 debug 构建；单实例 SQLite 约束写入 CLAUDE.md | D4(Flutter 配置) | 构建脚本 grep + 文档 |
| C11 | **题库答案字段静态审计**：grep 所有 `SELECT q.*` / `correct_answer` 出现处，白名单化 | E11/反作弊 | CI 脚本 + 代码评审 |
| C12 | **约定文件同步**：CLAUDE.md(pnpm) ↔ 实际锁文件；Lint 二选一 | E12 | 一次性裁决 + 文档更新 |

---

## 附：原初约定推断（代码主流模式，标注"推测"）

以下约定无显式 ADR，从代码推断，**请确认**：
1. **线协议 = snake_case，Web 端统一 camelize，Flutter 直读 snake**（`api.ts` 注释确认，但无 schema 支撑）→ 新增通道需手工映射。
2. **响应信封 `{code,message,data}`；校验错误允许旧式 `res.status().json` 并存**（推测这是过渡态，非本意）。
3. **库内统一 UTC、展示层转本地**（`utcToLocalStr` 注释）→ D1 正是对它的违反。
4. **「仅注释不删除、不改变量名」**（USER 档案）→ E3/E11 的"考古式保留"是其直接代价，需用 `@deprecated`+lint 对冲。
5. **better-sqlite3 单实例为硬约束**（FIXES 文档 A1）→ aiBudget 内存 Map 依赖该约束成立。
6. **判分/成长/SM-2 均为后端单一权威**（scoring.js、growth.js、queries.js）→ 前端任何同类逻辑都应视为违规（E3/E6）。

**一句话结论**：本次修复把 17 项审计的红线几乎全部落地（安全与判分权威已立），但**修复过程本身制造了三处新的一致性裂缝**——时间口径三定义（D1）、AI 链路超时与伪流式（D2）、字段上限双头治理（D3），外加"只修 Web 不修 App"的安全基线差（D4 相关）与未裁决的两套云朵（D5）。这三处不修，会在 0 点-8 点、AI 高峰、管理员建长题三个场景逐一爆雷。
