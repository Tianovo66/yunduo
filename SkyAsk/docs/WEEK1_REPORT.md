# Week 1 验收报告 ｜ 红线安全 + 判分权威

> 范围：`SkyAsk` 三端（React Web / Node Express 后端 / Flutter `hangyi_quiz`）
> 验收时间：2026-08-07
> 验收口径：所有条目必须有可复跑的自动化测试断言，不接受"人工看过没问题"

## 目录

- [一、任务完成度总览](#一任务完成度总览)
- [二、W1-1 令牌治理](#二w1-1-令牌治理)
- [三、W1-2 AI 边界](#三w1-2-ai-边界)
- [四、W1-3 判分权威](#四w1-3-判分权威)
- [五、W1-4 基础加固](#五w1-4-基础加固)
- [六、过程中发现并修复的真实缺陷](#六过程中发现并修复的真实缺陷)
- [七、验证结果](#七验证结果)
- [八、变更文件清单](#八变更文件清单)
- [九、遗留与下一步](#九遗留与下一步)

---

## 一、任务完成度总览

| 编号 | 任务 | 状态 | 测试覆盖 |
|:--|:--|:--:|:--|
| W1-1 | access token 内存化 + refresh httpOnly Cookie | ✅ | `web-session-flow` / `week1-regression` |
| W1-1 | refresh token jti + `revoked_tokens` 黑名单 | ✅ | `week1-regression` §4 |
| W1-1 | `/logout` 吊销 access + refresh | ✅ | `week1-regression` §6 |
| W1-2 | AI `message` 2000 字上限 | ✅ | `week1-regression` §7 |
| W1-2 | 按用户 AI 日 token 预算 | ✅ | 配置 `AI_DAILY_MAX=60` |
| W1-2 | 输出护栏拦截"答案是X" | ✅ | `ai-guardrail` 30 例 |
| W1-2 | 越狱提示 → `flagged` | ✅ | `ai-guardrail` |
| W1-3 | 后端唯一判分权威 | ✅ | `scoring-authority` 61 例 |
| W1-3 | 删除三端各自 `normalizeAnswer` | ✅ | 同上 |
| W1-3 | 三端消费后端 `is_correct` | ✅ | 同上 |
| W1-4 | CORS 白名单（取消 `*`） | ✅ | `week1-regression` §1 |
| W1-4 | `JWT_SECRET` < 32 字符启动即抛 | ✅ | `week1-regression` §1 |
| W1-4 | 登录按 IP 限流 + 失败锁定 | ✅ | `week1-regression` §9 |

---

## 二、W1-1 令牌治理

### 改动要点

**access token 不再落 localStorage**，改为 `apiClient` 私有字段：

```ts
// src/lib/api.ts
private accessToken: string | null = null;   // 曾经是 localStorage.getItem('token')
```

XSS 拿不到内存变量，这是这次改动的核心收益。代价是刷新页面即丢失，因此配套引入
`bootstrapSession()` —— 页面加载时用 httpOnly Cookie 里的 refresh token 静默换发。

**refresh token 走 httpOnly Cookie**（`sky_refresh`，`SameSite=Lax`），JS 完全读不到。
`/auth/refresh` 同时兼容 Cookie 与 body 两条路径，Flutter 端可继续走 body。

**吊销机制**：每个 token 签发时带 `jti`，`/logout` 把 refresh jti 与 access jti
双双写入 `revoked_tokens` 表。

### 关键取舍

SSE 流式对话用原生 `fetch`（axios 不支持 SSE），绕开了 401 拦截器，
因此在 `services.ts` 里单独补了一次 401 重试：

```ts
// src/lib/services.ts —— sendChat()
let res = await doFetch(apiClient.getToken());
if (res.status === 401) {
  await apiClient.forceRefreshToken();
  res = await doFetch(apiClient.getToken());   // 只重试一次，避免死循环
}
```

---

## 三、W1-2 AI 边界

- `message` 加 `isLength({ max: 2000 })`，超长直接 400，不进模型。
- 按用户日预算 `AI_DAILY_MAX=60`，超额拒绝。
- 输出护栏在 SSE 缓冲后统一过滤，命中即替换为引导性话术。
- 越狱检测命中后落 `flagged` 标记，便于后续审计。

护栏正则原本写成共享后缀的形式，导致"选 A 就正确"这类句式漏网（详见第六节），
现已拆成 6 条独立 pattern。

---

## 四、W1-3 判分权威

这是本周改动面最大的一项，涉及三端。

### 4.1 后端：单一判分源

新建 `server/utils/scoring.js`，`examController`（整卷）与
`questionController`（单题）共同引用，杜绝两套口径漂移：

```js
function isAnswerCorrect(questionType, userAnswer, correctAnswer) {
  return normalizeAnswer(questionType, userAnswer)
      === normalizeAnswer(questionType, correctAnswer);
}
```

### 4.2 后端：答案不再提前下发

`GET /questions/:id` 现在按"是否已作答"分流：

| 场景 | `correct_answer` | `explanation` | 附加字段 |
|:--|:--:|:--:|:--|
| 未作答 | ❌ 剥离 | ❌ 剥离 | `answered: false` |
| 已作答 | ✅ 下发 | ✅ 下发 | `answered: true` / `last_answer` / `last_is_correct` |

同样的门控补到了**列表接口**与**收藏列表**（两处此前都在泄露，见第六节）。

### 4.3 后端：新增单题判分接口

```
POST /questions/:id/answer
body: { user_answer, used_time?, client_uuid? }
resp: { question_id, is_correct, correct_answer, explanation }
```

`client_uuid` 是幂等键，配合 `INSERT OR IGNORE ... info.changes > 0`
门控错题本累加，离线队列重发不会重复计数。

### 4.4 三端客户端迁移

| 端 | 文件 | 改动 |
|:--|:--|:--|
| Web | `src/pages/QuestionDetailPage.tsx` | `handleSubmit` 改 async，调 `questionService.answer()`，消费 `result.isCorrect` |
| Web | `src/lib/quiz.ts` | `isAnswerCorrect` 标记 `@deprecated`，已无调用方 |
| Flutter | `lib/screens/question_detail_screen.dart` | `_submitAnswer` 改 async，调 `answerQuestion()` |
| Flutter | `lib/widgets/common_widgets.dart` | `isQuizAnswerCorrect` 加 `@Deprecated` 注解 |

两端都新增了 `_submitting` / `submitting` 状态位，网络往返期间禁用提交按钮，
按钮文案切到"判分中…"。判分请求失败时**保持未提交态让用户重试，绝不本地兜底判分** ——
本地兜底会重新引入客户端判分，等于白改。

已作答的题（错题复盘、收藏回看）在 `loadQuestion` 阶段直接还原作答态：

```ts
if (q.answered) {
  setSubmitted(true);
  setSelectedAnswer(q.lastAnswer ?? null);
  setIsCorrect(q.lastIsCorrect === true);
  setRevealedAnswer(q.correctAnswer || '');
}
```

---

## 五、W1-4 基础加固

```dotenv
# server/.env
CORS_ORIGIN=http://localhost:3456,http://localhost:4173,http://localhost:5173
JWT_SECRET=<40 字符>          # < 32 字符时启动直接 throw
LOGIN_WINDOW_MS=900000        # 15 分钟窗口
LOGIN_MAX=10                  # 同 IP 失败 10 次锁定
REFRESH_COOKIE_NAME=sky_refresh
COOKIE_SECURE=false           # 生产环境须置 true
AI_DAILY_MAX=60
```

`CORS_ORIGIN` 原值是 `*`，白名单代码写了但被通配符架空，属于"看起来做了实际没做"。

---

## 六、过程中发现并修复的真实缺陷

这一节记录的都是**原计划外、由测试暴露出来的实际 Bug**。

### 6.1 🔴 令牌吊销被完全绕过（严重）

`/auth/refresh` 与 `/auth/logout` 是公开路由，不经过 `auth` 中间件，
因此 `revoked_tokens` 黑名单**从未被检查**。已登出的旧 refresh token
重放依然返回 200 并换发新令牌 —— 吊销机制形同虚设。

修复：两个 handler 内部显式调用 `isTokenRevoked(decoded.jti)`。

### 6.2 🔴 幂等只做了一半

`INSERT OR IGNORE` 确实拦住了 `user_records` 重复写入，
但 `upsertMistakeBook` 在 IGNORE 之后**仍然无条件执行**。
HTTP 响应看起来完全一致，DB 里 `mistake_book.wrong_count` 却从 1 涨到 2。

这个 Bug 靠 HTTP 层断言永远发现不了，是加了 DB 层断言才暴露的：

```js
const isFirstWrite = !info || info.changes > 0;
if (isFirstWrite) { /* 副作用只在首次写入时执行 */ }
```

**教训已固化进测试**：幂等类断言必须落到 DB，不能只看响应体。

### 6.3 🔴 列表接口泄露答案

`queryQuestions` 用的是 `SELECT q.*`，把 `correct_answer` 一并带出。
详情接口做了剥离，列表接口没做 —— 而列表一次能拉 100 条，泄露面反而更大。
直接 `GET /questions?size=100` 就能把整个题库的答案拖走。

修复在控制器出口统一 `map(stripAnswer)`，不改 `queryQuestions` 本身，
避免影响组卷等内部调用方。

### 6.4 🟠 收藏列表是答案旁路

收藏 ≠ 已作答。用户完全可以先收藏一道没做过的题，
再从收藏列表读 `explanation`，绕开详情接口的答案屏蔽。

修复：`favoriteController` 按"是否已作答"逐条门控。
顺带补齐了 `getFavorites` 缺失的 `correct_answer` 字段 ——
此前已作答题目的收藏复盘看得到解析却看不到正确选项，信息是残缺的。

### 6.5 🟠 多选题判分恒错（三端同源）

`normalizeAnswer` 只剔除空白，没有剔除分隔符：

```js
'A,B,C'.replace(/\s+/g,'').split('').sort().join()  // → ",,ABC"  ≠ "ABC"
```

客户端只要用 `A,B` / `A、B` / `A|B` 任一写法提交，多选题就**永远判错**。
Web `quiz.ts`、Flutter `common_widgets.dart`、后端 `scoring.js` 三处同源同错。

修复：统一改为剔除一切非字母数字字符后再排序。

> 当前题库只有 6 道单选 + 1 道判断，尚无多选题，所以线上没暴露。
> 这属于"题库一导入多选题就立刻炸"的定时炸弹。

### 6.6 🟡 AI 护栏正则漏网

```js
/(选\s*[A-Da-d]\s*(就|即|正确|对)|答案是)\s*[：:]?\s*[A-Da-d]\b/i
```

共享后缀 `\s*[A-Da-d]\b` 要求**再出现一个字母**，
所以"选 A 就正确"（只有一个 A）匹配失败。拆成 6 条独立 pattern 后修复。

### 6.7 🟡 迁移顺序错误导致启动崩溃

`initSchema()` 里的索引引用了 `client_uuid` 等新列，
但对已存在的库，这些列要等 `migrate()` 的 ALTER 才出现，
于是启动即 `SqliteError: no such column: client_uuid`。

修复：索引全部移入 `migrate()`，每条独立 try/catch。
顺带加了 `_initialized` 幂等锁，消除重复的"数据库初始化完成"日志。

---

## 七、验证结果

```
██████ AI 护栏单元测试 ██████                    30 / 30
██████ Web 会话流程集成测试 ██████                通过
██████ W1-3 判分权威一致性测试 ██████             61 / 0
██████ Week 1 回归测试 ██████                    41 / 41

✅ PASS  AI 护栏单元测试
✅ PASS  Web 会话流程集成测试
✅ PASS  W1-3 判分权威一致性测试
✅ PASS  Week 1 回归测试（含限流锁定，必须最后跑）

套件通过 4 / 4
```

前端构建：

```
tsc --noEmit    → 0 error
vite build      → 194 modules, built in 4.09s
```

### 复跑方式

```bash
cd SkyAsk/server && node index.js        # 终端 A
cd SkyAsk/server && node tests/run-all.js # 终端 B
```

> ⚠️ `week1-regression` 最后一节会故意触发登录限流锁定（15 分钟内存窗口）。
> 重复运行前需重启后端重置计数，`run-all.js` 已把它固定排在最后。

### `scoring-authority` 覆盖的 10 个断言组

1. 未作答时详情接口不下发答案（含列表接口）
2. 后端判分并回传 `is_correct`
3. 已作答后才回传答案 + `last_answer` 回显
4. 客户端伪造 `is_correct: true` 被覆盖为后端判定值
5. `client_uuid` 幂等（HTTP + DB 双层断言）
6. **单题判分 与 整卷判分 结果逐题比对完全一致**
7. 格式扰动（小写 / 首尾空格 / 多选乱序）不影响判分
8. `utils/scoring` 边界口径 16 例
9. 参数校验（缺参 / 超长 / 非法 ID / 404 / 401）
10. 收藏列表不构成答案泄露旁路

---

## 八、变更文件清单

### 后端

| 文件 | 类型 | 说明 |
|:--|:--:|:--|
| `server/utils/scoring.js` | 🆕 | 判分单一权威 |
| `server/controllers/questionController.js` | ♻️ 重写 | `stripAnswer` / `detail` 门控 / 新增 `answer()` |
| `server/controllers/authController.js` | ✏️ | `refresh`/`logout` 补黑名单校验 |
| `server/controllers/examController.js` | ✏️ | 改用 `utils/scoring`；副作用按 `changes` 门控 |
| `server/controllers/aiController.js` | ✏️ | `LEAK_PATTERNS` 拆分 |
| `server/controllers/favoriteController.js` | ✏️ | 收藏列表答案门控 |
| `server/routes/questions.js` | ✏️ | 注册 `POST /:id/answer` |
| `server/routes/auth.js` | ✏️ | `/refresh` 兼容 Cookie / body |
| `server/db/init.js` | ✏️ | 迁移顺序修复 + `_initialized` 幂等锁 |
| `server/db/queries.js` | ✏️ | `getFavorites` 补 `correct_answer` |
| `server/.env` | ✏️ | CORS 白名单 + W1 配置项 |

### 测试

| 文件 | 说明 |
|:--|:--|
| `server/tests/scoring-authority.test.js` | 🆕 61 断言 |
| `server/tests/week1-regression.js` | 🆕 41 断言，9 节 |
| `server/tests/ai-guardrail.test.js` | 🆕 30 例 |
| `server/tests/web-session-flow.test.js` | 🆕 CookieJar 模拟浏览器会话 |
| `server/tests/run-all.js` | 🆕 顺序编排器 |

### Web

| 文件 | 说明 |
|:--|:--|
| `src/lib/api.ts` | token 内存化 / `bootstrapSession` / `forceRefreshToken` / `logout` |
| `src/lib/auth-context.tsx` | 初始化改走 Cookie 静默续期 |
| `src/lib/services.ts` | 新增 `questionService.answer()`；SSE 401 重试 |
| `src/lib/types.ts` | `Question.answered/lastAnswer/lastIsCorrect`；新增 `AnswerResult` |
| `src/lib/quiz.ts` | 多选归一修复；`isAnswerCorrect` 标 `@deprecated` |
| `src/pages/QuestionDetailPage.tsx` | 改为消费后端判分 |

### Flutter

| 文件 | 说明 |
|:--|:--|
| `lib/models/question.dart` | 补 `answered` / `lastAnswer` / `lastIsCorrect` |
| `lib/services/api_service.dart` | 新增 `answerQuestion()` |
| `lib/screens/question_detail_screen.dart` | 改为消费后端判分 |
| `lib/widgets/common_widgets.dart` | 多选归一修复；`isQuizAnswerCorrect` 标 `@Deprecated` |

> 所有被替换的旧逻辑均以注释形式保留，未做物理删除；变量名一律未改动。

---

## 九、遗留与下一步

### 本周遗留

| 项 | 说明 | 影响 |
|:--|:--|:--|
| Flutter 静态分析未跑 | 本机 PATH 无 Flutter/Dart SDK，仅做了括号平衡自检 | 需在有 SDK 的环境补 `flutter analyze` |
| 多选题无端到端样本 | 题库仅 6 单选 + 1 判断 | 口径已由 `scoring-authority` §8 单测覆盖 |
| `COOKIE_SECURE=false` | 本地开发值 | **上生产必须改 true** |
| 限流为进程内存态 | `express-rate-limit` 默认内存存储 | 多实例部署时失效，需换 Redis store |

### Week 2 待办

- **W2-1** SQLite 单实例约束写入 `.project.md` + Litestream 备份配置示例
- **W2-2** 仓储层抽象（`repository/` 接口化，为后续换库留出口）
- **W2-3** 后端统一 camelCase 输出、移除 `camelizeKeys`
  - ⚠️ 风险：Flutter `question.dart` 读的是 snake_case，须三端协同改
- **W2-2** 随机偏移 + 批量 `IN` —— `queries.js: getRandomQuestions` 已完成，待复核

### Week 3 待办

- **W3-1** 统计缓存 300s → 60s；合并双 DB 句柄（SIGTERM 优雅退出已完成）
- **W3-2** 清理：统一 Lint 工具、删除 `fileValidator.js` 死代码 `fileMagicCheck`、
  移除 `.claude/skills/*` 插件、云朵资产抽为共享 JSON

### ITER 待办

- `mistake_book` SM-2（`next_review_at` / `ease` 字段已建，算法待接）
- IndexedDB / sqflite 离线作答队列 + `client_uuid` 去重
  （后端幂等侧已就绪，客户端队列未实现）
