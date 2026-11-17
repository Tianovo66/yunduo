# 飞问SkyAsk 项目总结报告

> 民航专业学生刷题系统 · 智能体「云朵」  
> 生成时间：2026-08-07 ｜ 基于 `D:\yun_duo\SkyAsk` 全量目录遍历

---

## 0. 一句话概览

SkyAsk 是一个**前后端一体的民航刷题学习应用**，采用「单仓库多端」结构：**React Web 前端** + **Node/Express + SQLite 后端** + **Flutter 移动端**（平行实现），三者共享同一套后端 API 与数据模型。智能体品牌名为「云朵」，UI 采用天空蓝（primary）+ 暖黄（warm）+ 云朵 IP 的卡通风格。

---

## 1. 项目整体架构概述

### 1.1 顶层目录职责划分

```
SkyAsk/
├── src/                 ★ Web 前端（React + Vite + TS）—— 用户主界面
├── server/              ★ 后端 API（Node + Express + SQLite）—— 业务逻辑与数据持久化
├── hangyi_quiz/         ★ Flutter 移动端（Dart）—— 与 Web 平行的移动实现
├── .claude/skills/       Claude 智能体技能（datatable-for-page-api / nuwax-pay）
├── public/               静态资源（favicon.svg 云朵吉祥物）
├── docs/                 本文档
└── *.json/*.js/*.yaml    根级配置（见 §4）
```

### 1.2 三大代码库关系

| 代码库                  | 技术栈                      | 入口                | 部署/运行                                                          | 职责                     |
| -------------------- | ------------------------ | ----------------- | -------------------------------------------------------------- | ---------------------- |
| `src/` (Web)         | React 18 + Vite          | `src/main.tsx`    | `pnpm dev`(5173) / `pnpm build`→`dist/` / `pnpm preview`(4173) | 浏览器答题、AI 答疑、错题/收藏/统计   |
| `server/` (API)      | Express + better-sqlite3 | `server/index.js` | `node index.js`(3456)                                          | 鉴权、题库、组卷判分、AI 流式、上传、统计 |
| `hangyi_quiz/` (App) | Flutter/Dart             | `lib/main.dart`   | `flutter run`                                                  | 移动端答题，复用同一后端 API       |

**关键耦合点**：Web 与 Flutter 都通过 `/api/*` 调用 `server/`，并严格保持**判分逻辑、字段命名、刷新 token 策略三端一致**（见 `.project.md` 变更记录）。

### 1.3 后端「单服务自包含」部署特性

`server/index.js` 在检测到 `dist/` 构建产物存在时，会同时托管前端静态资源并处理 SPA 回退路由（`* → index.html`），实现前后端同一端口（3456）部署。开发期则由 Vite 的 `server.proxy` / `preview.proxy` 把 `/api` 转发到 3456。

---

## 2. 核心技术栈识别

### 2.1 Web 前端（`src/` + `package.json`）

| 类别    | 技术                                                 | 说明                                                                              |
| ----- | -------------------------------------------------- | ------------------------------------------------------------------------------- |
| 框架    | React 18.2 + react-dom                             | 函数组件 + Hooks                                                                    |
| 构建    | Vite 5.4 + `@vitejs/plugin-react`                  | 含 `@xagi/vite-plugin-design-mode` 设计模式插件                                        |
| 语言    | TypeScript 5.2（strict 模式）                          | 路径别名 `@/* → src/*`                                                              |
| 路由    | react-router-dom 7.9                               | **Hash 模式** `createHashRouter`，全量 `React.lazy` 懒加载                              |
| 样式    | Tailwind CSS 3.4 + 自定义令牌                           | postcss + autoprefixer；`darkMode: 'class'`                                      |
| UI 组件 | Radix UI 全套（20+ 组件）                                | accordion/dialog/dropdown-menu/toast 等，shadcn 风格（`components.json` 标注 new-york） |
| 表单    | react-hook-form 7 + zod 3                          | 登录页等表单校验                                                                        |
| 图标    | lucide-react + 自绘 SVG（`CloudIcons.tsx`）            |                                                                                 |
| HTTP  | axios 1.6                                          | 单例封装，含拦截器                                                                       |
| SSE   | `@microsoft/fetch-event-source`（备用）+ 原生 `fetch` 流式 | AI 答疑流式输出用原生 fetch 读 stream                                                     |
| 工具    | clsx + tailwind-merge + cva                        | `cn()` 合并类名                                                                     |

### 2.2 后端（`server/` + `server/package.json`）

| 类别     | 技术                                     | 说明                                |
| ------ | -------------------------------------- | --------------------------------- |
| 运行     | Node ≥18（CommonJS）                     | `type: commonjs`                  |
| Web 框架 | Express 4.18                           | 路由 + 中间件                          |
| 数据库    | better-sqlite3 11（SQLite，WAL 模式）       | 文件库 `server/data/hangyi_quiz.db`  |
| 鉴权     | jsonwebtoken 9 + bcryptjs 2            | Access(15m) + Refresh(7d) 双 Token |
| 安全     | helmet 7 + cors 2 + express-rate-limit | 全局限流 + 认证路由                       |
| 上传     | multer 1                               | 文件上传（`/api/upload`）               |
| 缓存     | node-cache 5                           | 科目树等热点缓存（120s）                    |
| 日志     | pino 9 + pino-pretty                   | 结构化日志                             |
| 对象存储   | `@aws-sdk/client-s3`                   | Cloudflare R2（题目配图等）              |
| AI     | 女娲（Nuwa）流式 API（`utils/nuwaClient.js`）  | SSE 回传前端                          |

### 2.3 移动端（`hangyi_quiz/`）

Flutter（Dart），`pubspec.yaml` 管理依赖；`lib/` 下按 `models / providers / screens / services / widgets` 分层，通过 `services/api_service.dart` 调同一后端。

---

## 3. 入口文件及主要模块说明

### 3.1 Web 前端启动链路

```
src/main.tsx → <App/>
   └─ src/App.tsx 组合四层 Provider：
        ErrorBoundary → AuthProvider → ConfirmProvider → ToastProvider → <RouterProvider/>
```

- **`src/main.tsx`**：挂载 React 根，注入 `index.css`，`StrictMode` 包裹。
- **`src/App.tsx`**：顶层组合 `ErrorBoundary`（全局兜底）+ `AuthProvider`（会话）+ `ConfirmProvider`（Radix 确认框）+ `ToastProvider`（全局提示）+ `RouterProvider`。
- **`src/router/index.tsx`**：`createHashRouter` 路由表，所有页面 `lazy` 加载，公共页面用 `SuspenseBoundary`（云朵 thinking 加载态）包裹；`AuthGuard` 守卫需登录路由。

### 3.2 路由与页面（`src/pages/`，共 10 个）

| 路由                    | 页面                   | 说明                           |
| --------------------- | -------------------- | ---------------------------- |
| `/login`              | `LoginPage`          | 登录/注册（react-hook-form + zod） |
| `/`                   | `HomePage`           | 首页：科目网格、今日已刷/连续打卡            |
| `/subject/:subjectId` | `QuestionListPage`   | 题目列表 + 题型/难度筛选 + 搜索          |
| `/questions/:id`      | `QuestionDetailPage` | 题目详情 + 判分 + 「问云朵」按钮          |
| `/exam`               | `ExamPage`           | 组卷考试 + 30min 倒计时自动交卷         |
| `/mistakes`           | `MistakesPage`       | 错题本                          |
| `/favorites`          | `FavoritesPage`      | 收藏夹                          |
| `/ai/:id`             | `AIChatPage`         | AI 答疑（SSE 流式，`id=0` 为通用答疑）   |
| `/profile`            | `ProfilePage`        | 我的 + 正确率趋势                   |
| `*`                   | `NotFound`           | 404 中文页                      |

### 3.3 核心库模块（`src/lib/`）

| 文件                                   | 职责                                                                                                                                          |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `api.ts`                             | **Axios 单例 + 拦截器**：请求注入 JWT；响应做 `snake_case → camelCase` 深层转换（**跳过 `/auth/`**）；401 单飞刷新 + 失败回登录页                                            |
| `services.ts`                        | 按业务封装 API：`authService / subjectService / questionService / examService / mistakeService / favoriteService / aiService(SSE) / statsService` |
| `types.ts`                           | TS 数据模型：`User / Question / Option / MistakeItem / Subject(科目树) / SseEvent / ExamResult` 等                                                   |
| `quiz.ts`                            | **前端判分逻辑**（与 `examController.normalizeAnswer` 保持一致）                                                                                         |
| `utils.ts`                           | `cn()` 类名合并、日期/数字格式化、防抖/节流、暗色模式切换                                                                                                           |
| `cloudAssets.ts` / `growthLevels.ts` | 云朵资产映射 / 成长等级体系                                                                                                                             |
| `auth-context.tsx`                   | `AuthProvider` + `useAuth` + `AuthGuard` 路由守卫                                                                                               |

### 3.4 后端模块（`server/`）

- **`index.js`**：装配 helmet/compression/全局限流/cors/json 解析/`pino` 日志 → 注册路由 → 可选托管 `dist/` → 404 + 全局错误处理。
- **`routes/*`**（8 个）：auth / questions(含 `/subjects`) / exam / mistakes / favorites / ai / upload / stats，均用 `express-validator` 做参数校验。
- **`controllers/*`**（8 个）：对应路由的业务逻辑；`aiController` 调女娲流式并 SSE 返回；`examController` 负责组卷与判分。
- **`db/queries.js`**：全部 SQL 集中在 `better-sqlite3` 实例上（WAL + 外键开启）。
- **`middleware/auth.js`**：JWT 校验，挂载 `req.user`。
- **`utils/nuwaClient.js` + `aiSystemPrompt.js`**：女娲流式封装 + 苏格拉底引导式系统提示（**上下文不含正确答案**）。

---

## 4. 配置文件分析

| 文件                                                 | 作用            | 关键点                                                                                                            |
| -------------------------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------- |
| `package.json`                                     | Web 依赖与脚本     | `build: tsc && vite build`；强制 `pnpm`；React/Vite/Radix 全套                                                       |
| `vite.config.ts`                                   | Vite 配置       | `@ → src` 别名；`server` **与** `preview` 均代理 `/api → 3456`；含 xagi dev-inject 监控脚本与设计模式插件                          |
| `tsconfig.json` / `tsconfig.node.json`             | TS 编译         | `strict: true`；`noUnusedLocals/Parameters`；`paths @/*`                                                         |
| `tailwind.config.js`                               | 设计令牌          | 自定义色板 `primary/warm/ink/line/mist/cloud`；`boxShadow.soft`；动画；**全量 safelist** 防止动态类名被 purge；`darkMode: 'class'` |
| `postcss.config.js`                                | PostCSS       | tailwindcss + autoprefixer                                                                                     |
| `components.json`                                  | shadcn 配置     | style=new-york，baseColor=slate，iconLibrary=lucide，别名映射                                                         |
| `biome.json`                                       | 替代/补充 Lint    | 仅启用 correctness/suspicious，formatter 关闭（与 eslint/prettier 并存）                                                  |
| `.eslintrc.json` / `.prettierrc` / `.editorconfig` | 代码规范          | ESLint 8 + TS/React 插件；Prettier + tailwind 插件                                                                  |
| `.env.example` / `server/.env`                     | 环境变量          | `PORT/JWT_SECRET/CORS/R2_*/NUWA_*/AI_RATE_*`                                                                   |
| `server/config/env.js`                             | 环境变量校验        | 启动即校验 `JWT_SECRET`；生产环境强制 `R2/NUWA`；集中导出配置对象                                                                   |
| `cpage_config.json`                                | 应用元信息         | 名称「飞问SkyAsk」、icon/cover、`needLogin: true`                                                                      |
| `meta.json`                                        | 模板元信息         | XAGI React+Vite 模板版本                                                                                           |
| `pnpm-workspace.yaml`                              | pnpm 工作区      | 根级 monorepo 配置                                                                                                 |
| `.project.md`                                      | **项目记忆（最重要）** | 三端架构说明、数据表清单、SQL API 清单、前端调用约定、23+ 项历史修复记录                                                                     |
| `README.md` / `AGENTS.md` / `CLAUDE.md`            | 模板说明          | 均为 XAGI React-Vite 模板的通用 Agent 契约（非本项目专属文档）                                                                    |

---

## 5. 数据流向与模块依赖关系

### 5.1 一次「答题 → 判分」的完整链路

```
[Web] QuestionDetailPage
   │  user selects answer
   ▼
quiz.ts (前端判分)  ── 仅做即时反馈
   ▼
src/lib/services.ts  →  examService.submit(answers)
   ▼
src/lib/api.ts (axios)  ── 注入 Bearer Token；响应 snake→camel
   ▼  /api/exam/submit  (Vite proxy /api → 3456)
[Server] middleware/auth.js  ── 校验 JWT → req.user
   ▼
routes/exam.js (express-validator)  →  controllers/examController.js
   ▼
examController.normalizeAnswer() + db/queries.js (better-sqlite3)
   ▼
写入 mistakes / favorites（如有）/ 使 stats 缓存失效
   ▼  { code:0, data:{ total, correct_count, score, details } }
[Web] services.unwrap() → 页面渲染结果
```

### 5.2 依赖层次（自上而下）

```
┌─ 表现层 ──────────────┐   pages/*  →  components/ui/* + CloudIP/CloudIcons
│  (React 组件/Hooks)   │   hooks/* (useToast/useConfirm)
└──────────┬────────────┘
           │ 调用
┌─ 服务层 ──────────────┐   lib/services.ts（按业务分组 API）
│  (API 封装)           │   lib/types.ts（类型契约）
└──────────┬────────────┘
           │ 依赖
┌─ 传输层 ──────────────┐   lib/api.ts（axios 单例 + 拦截器）
└──────────┬────────────┘
           │ HTTP /api → proxy
┌─ 后端 ────────────────┐   middleware → routes(validator) → controllers
│  (Express)            │   controllers → db/queries.js → better-sqlite3
│                       │   aiController → utils/nuwaClient → 女娲 SSE
└──────────┬────────────┘
           │ 持久化
┌─ 存储 ────────────────┐   data/hangyi_quiz.db (SQLite WAL)
│  (SQLite)             │   users / subjects / chapters / knowledge_points
│                       │   questions / options / mistakes / favorites / ai_conversations
└──────────────────────┘
```

### 5.3 数据库核心表（来自 `server/db/init.js`）

- `users`（id, username, password_hash）
- `subjects`（id, name, icon）— 科目
- `chapters`（id, subject_id, name, parent_id）— **自引用**支持多级章节树
- `knowledge_points`（id, chapter_id, name）— 知识点
- `questions`（id, stem, question_type∈{single,multiple,judge,fill}, difficulty 1-5, **correct_answer**, explanation, knowledge_point_id）
- `options`（题支，与 question 关联）
- `mistakes` / `favorites` / `ai_conversations`（AI 对话历史，按 `question_id IS NULL` 存通用答疑）

> 字段命名约定：**后端返回 snake_case，前端模型 camelCase**，差异由 `api.ts` 的 `camelizeKeys` 拦截器在响应层统一转换（鉴权接口除外）。

### 5.4 关键设计约束（来自 `.project.md`，三端必须一致）

1. **判分归一化**：多选忽略顺序、填空大小写/空格不敏感；逻辑在 `examController.normalizeAnswer`、`src/lib/quiz.ts`、`hangyi_quiz/.../common_widgets.dart` 三处保持一致。
2. **AI 答疑**：`/api/ai/chat` 的 `question_id` 可缺省（通用答疑）；上下文**不含正确答案**（苏格拉底引导式）；历史按 `question_id IS NULL` 存取。
3. **Token 刷新**：认证接口（login/register/refresh）的 401 不触发刷新；并发 401 单飞共享同一 refresh；`__retried` 防重试死循环（Web 与 Flutter 同步实现）。

---

## 6. 小结与快速上手

- **启动后端**：`cd server && node index.js`（默认 3456；需 `server/.env` 配置 JWT_SECRET）
- **启动前端（开发）**：`pnpm install && pnpm dev`（5173，自动代理 `/api`）
- **构建预览**：`pnpm build && pnpm preview`（4173，已配置 `/api` 代理）
- **质量门禁**：`pnpm check`（type-check + lint）
- **最该读的 3 个文件**：`.project.md`（项目记忆/变更）、`src/lib/api.ts`（前后端契约核心）、`server/db/init.js`（数据模型真相源）

> 注：README/AGENTS/CLAUDE.md 为 XAGI 模板通用文档，非本项目专属；`.claude/skills/` 为 Claude 智能体技能，与本仓库业务代码解耦。
