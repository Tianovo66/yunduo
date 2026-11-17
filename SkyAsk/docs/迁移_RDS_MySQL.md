# SkyAsk 后端迁移：SQLite → 阿里云 RDS MySQL（操作手册）

> 2026-10-08。配套《运维_阿里云资源交接.md》。本文档覆盖：本地隧道 → 首次导入 → 联调验收 → 测试 → 回滚 → 未来 ECS 部署草案。

## 0. 一句话背景

后端已从 better-sqlite3（同步、单文件）迁移到 mysql2（异步连接池、RDS MySQL 8.0 库 `flyask`）：

- 全部 SQL 已按 MySQL 方言改写（时间统一 UTC：`UTC_TIMESTAMP()` / `DATETIME` / 连接固定 `+00:00`）；
- 数据访问层函数全部 async，控制器经 `utils/asyncHandler.js` 统一兜底错误；
- API 前缀：`/api/v1/*` 与 `/api/*` 等价（URL 重写，见 `index.js`），前端已切 `/api/v1`；
- 本地开发经 SSH 隧道连 RDS（RDS 白名单仅 VPC `172.16.0.0/12`）。

## 1. 本地开发环境准备

### 1.1 建 SSH 隧道

```bash
# <user> 为 ECS 的 SSH 用户名（root / ubuntu 以实际为准）；保持该终端窗口常开
ssh -N -L 3307:rm-bp1165vncu6tt93a0.rwlb.rds.aliyuncs.com:3306 <user>@120.26.122.250
```

### 1.2 填 `.env`（server/.env）

```ini
DB_HOST=127.0.0.1
DB_PORT=3307
DB_USER=flyaskuser
DB_PASSWORD=<flyaskuser 密码，见密码库>
DB_NAME=flyask
```

### 1.3 连通自检

```bash
cd server
node scripts/db-probe.js     # 探针：连接/时区/字符集/方言事实（见 §5）
# 或
node db/init.js              # ping + 建表（幂等）；失败会给出隧道提示
```

## 2. 首次数据导入（本地 SQLite → RDS）

> 源数据：`server/data/hangyi_quiz.db`（连同 `-wal`/`-shm` 一起保留最新已提交数据；脚本只读打开）。

```bash
cd server
node db/import-sqlite.js --dry-run    # 先空跑：列交集 + 时间归一化检查
node db/import-sqlite.js              # 正式导入（目标库非空会拒绝，防误跑）
```

脚本自动完成：建表（21 张，InnoDB + utf8mb4）→ 关 FK 检查批量导入 → 逐表行数比对 → 外键悬挂抽查。
全部 ✅ 即完成。已知的存量脏值（脚本已处理）：

- `revoked_tokens.expires_at`：149 行是 `toISOString()` 的 ISO 串（带 T/Z）→ 统一转 `YYYY-MM-DD HH:MM:SS`；
- `user_records.created_at`：个别行是纯日期 → 补 `00:00:00`。

**重导**（清空重来）：`node db/import-sqlite.js --reset`。

## 3. 测试库（flyask_test）

测试套件与被测服务都会被注入 `DB_NAME=flyask_test`（见 `tests/run-all.js`），**不会碰生产库**。

1）创建并授权（在阿里云 DMS 控制台执行，或用 pmralqroot 经隧道执行）：

```sql
CREATE DATABASE IF NOT EXISTS flyask_test
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
GRANT ALL PRIVILEGES ON flyask_test.* TO 'flyaskuser'@'%';
FLUSH PRIVILEGES;
```

2）灌入测试数据（与生产同源）：

```bash
cd server
DB_NAME=flyask_test node db/import-sqlite.js --reset
```

3）跑全量测试：

```bash
cd server
node tests/run-all.js
# 8 个套件：2 单元 + 6 集成（对 flyask_test）
```

## 4. 联调验收（新旧对照）

1. 建好隧道、填好 `.env` 后启动：`npm run dev`（默认 PORT=8080，可被 .env 覆盖）；
2. 冒烟序列：注册 → 登录 → 刷新 → 登出（吊销）→ 题库浏览 → 单题作答（含填空/大题）→ 每日题
   （幂等生成、重答不覆盖首答）→ 错题本 SM-2（`next_review_at` 推进）→ 收藏 → 社区发帖/点赞 →
   打卡与成长 → stats；
3. **格式对照**：`created_at` 等时间字段仍为 `'YYYY-MM-DD HH:MM:SS'` 字符串、数值字段仍为 number
   （mysql2 已配 `dateStrings:true` / `decimalNumbers:true`）；可与迁移前版本对同一操作 diff 响应。

## 5. 探针与方言事实表

`scripts/db-probe.js` 一键验证迁移依赖的关键事实（连库即跑，2026-10-08 已对 RDS 实测 9/9 通过）：

| # | 事实 | 期望 |
|---|---|---|
| 1 | 会话时区 | `SELECT @@time_zone` = `+00:00` |
| 2 | 连接字符集 | utf8mb4（`utf8mb4_0900_ai_ci`） |
| 3 | 服务端版本 | ≥ 8.0.16（实测 8.0.36：表达式默认值 + CHECK 强制均可用） |
| 4 | `CREATE TABLE (t DATETIME DEFAULT (UTC_TIMESTAMP()))` | 可用（MySQL 8.0.13+ 表达式默认值） |
| 5 | DATE/DATETIME 读出类型 | 字符串（`dateStrings:true` 生效） |
| 6 | 值不变的 UPDATE affectedRows | ≥1（mysql2 默认 CLIENT_FOUND_ROWS，与原 SQLite `changes` 语义一致） |
| 7 | INSERT IGNORE 重复行 | affectedRows = 0（幂等门控语义） |
| 8 | 保留字列 `interval` | 反引号可读写 |
| 9 | `LIMIT ?`（整数 vs 字符串） | 整数可用（query 文本协议）；字符串会 1064，故数据层统一 `toInt()` |

## 6. 回滚

- **数据层**：目标库可随时 `--reset` 重导（幂等）；代码层回滚 = 切回迁移前版本（SQLite 文件仍在 `server/data/`，未删）；
- 迁移期间生产尚未切换，无线上风险；ECS 部署完成后如需回滚，切回旧镜像/旧代码 + 旧库文件即可。

## 7. ECS 生产部署（✅ 2026-10-08 已上线）

### 当前生产实例事实

| 项目 | 值 |
|---|---|
| 访问地址 | **http://120.26.122.250**（Nginx 80 → Node 8080） |
| 代码位置 | `/opt/skyask/{server, dist}` |
| 运行方式 | systemd 服务 `skyask`（`Restart=always`，开机自启） |
| 生产配置 | `/opt/skyask/server/.env`（chmod 600；JWT/SERVICE_TOKEN 均现场生成） |
| 数据库 | RDS **内网直连** `rm-bp1165vncu6tt93a0.rwlb.rds.aliyuncs.com:3306/flyask`（无隧道） |
| Node | v20.20.2（NodeSource） |
| Nginx | `/etc/nginx/sites-available/skyask`（默认站点已禁用；`/api/ai/` 关闭缓冲支持 SSE） |
| Cookie | `COOKIE_SECURE=false`（http 直连的过渡形态；**上域名+HTTPS 后改回 true**） |
| 日志 | `journalctl -u skyask -f`（pino 结构化输出） |

常见运维命令：

```bash
systemctl status skyask     # 状态
systemctl restart skyask    # 重启
journalctl -u skyask -n 50 --no-pager   # 看日志
```

### 发布新版本（部署更新流程）

```bash
# 本机（开发机）打包并上传（排除 node_modules/.env/本地数据）
cd D:/yun_duo/SkyAsk
tar czf - --exclude='server/node_modules' --exclude='server/.env' \
  --exclude='server/.server*.log' --exclude='server/data' server dist | \
  ssh root@120.26.122.250 'tar xzf - -C /opt/skyask'
# （前端有改动时先在本机 npx vite build 生成新 dist）

# 服务器：依赖有变化时重装，然后重启
ssh root@120.26.122.250 'cd /opt/skyask/server && npm ci --omit=dev --no-audit --no-fund && systemctl restart skyask && systemctl is-active skyask'
```

### 待办（按优先级）

- [ ] **HTTPS**：域名 + ICP 备案 + 证书后，改两处——`.env` 的 `COOKIE_SECURE=true`、`CORS_ORIGIN` 换正式域名；Nginx 加 443 + 证书
- [ ] **RDS 自动备份**：控制台确认已开启（登录数据不可再生）
- [x] **AI模型接入（2026-10-09）**：已接入中国移动tokenplan网关的DeepSeek-V4-Flash，采用本地极速/引导提示词，重启skyask并完成公网双模式及历史读取复测。
- [ ] **OSS 迁移**：上传从 R2/本地切到 OSS `pmralq`（另立任务）
- [ ] SSH 免密：部署时给开发机公钥做过授权（`~/.ssh/authorized_keys`），如需收紧可删除该行（部署/发布将改回密码方式或重新授权）

## 8. 常见问题

| 现象 | 原因/处理 |
|---|---|
| 启动报「无法连接 MySQL …」带隧道提示 | 隧道没开 / 白名单不含本机出口 IP / DB_* 填错 |
| 测试「后端启动超时」并打印子进程输出 | 子进程输出里有真实原因（连库失败、端口占用等） |
| `Unknown charset` 或 emoji 报 1366 | 连接字符集问题：本项目已用 `utf8mb4_0900_ai_ci` + `SET NAMES` 双保险，如遇请跑探针 #2 |
| 时间差 8 小时 | 有人绕过了 `UTC_TIMESTAMP()` 写了 `NOW()`；检查 SQL 与本手册第 0 节口径 |
| `Incorrect arguments to mysqld_stmt_execute` | LIMIT 占位符配了 `execute()`；本项目统一 `query()` + `toInt()`，新代码勿用 execute 传分页参数 |

## 9. 关联文档

- 《运维_阿里云资源交接.md》—— 资源清单 / 权限 / 连接信息速查
- `db/schema.js` —— 21 张表 DDL 单一事实源（含"与旧 SQLite 版的差异"注释）
- `db/pool.js` —— 连接池与事务（AsyncLocalStorage）说明
- `utils/dateTime.js` —— 时间口径工具（`toUtcSqlStr` / `utcNowStr`）

---

## 附：个人博客（self_website / D:\self_website）部署记录（2026-10-08）

同一台 ECS 与 SkyAsk **并存**（互不影响）：

| 项目 | 值 |
|---|---|
| 访问地址 | **http://120.26.122.250/blog**（Nuxt SSR 动态服务，非静态） |
| 代码 / 产物 | `/opt/blog`（源码 + `.output`，在服务器上构建：`npm ci && NUXT_APP_BASE_URL=/blog/ npm run build`） |
| 运行方式 | systemd 服务 **`blog`**（端口 3000，仅本机监听） |
| 部署配置 | `/opt/blog/.env`（部署副本：`NUXT_APP_BASE_URL=/blog/`、`NUXT_PUBLIC_SITE_URL=http://120.26.122.250/blog`；仓库里本地 .env 不受影响） |
| Nginx | 同一 server 块内：`/blog/` → 3000；另有 `/images/`、`/cursors/`、`/__nuxt_content/`、`/api/photos` 四条兜底（博客源码按根绝对路径引用这些资源，GitHub Pages 根部署无感，子路径部署需兜底） |

**两个踩坑记录**：① systemd 中 `EnvironmentFile=` 的变量**优先于** `Environment=`（与直觉相反），NUXT_* 一律只写在 `.env` 里；② 博客 `nuxt.config.ts` 的 `'/blog' → '/archive'` 旧链接兼容规则在子路径部署下会自撞，已改为「仅 baseURL='/' 时生效」（对 GitHub Pages 行为无影响）。

**发布更新**：本地改源码 → tar 上传覆盖 `/opt/blog`（排除 node_modules/.output/.data/.nuxt/.git）→ 服务器 `npm ci`（依赖变化时）→ `NUXT_APP_BASE_URL=/blog/ NUXT_PUBLIC_SITE_URL=http://120.26.122.250/blog npm run build` → `systemctl restart blog`。

**待办**：② 期「登录后台 + Markdown 编辑发布」（文章将迁至 RDS `self_website` 库）；博客页面 favicon 目前显示为 SkyAsk 的（两站共用根 `/favicon.svg`），属已知表面瑕疵。


### 2026-10-09 AI定向更新发布记录

本轮沿用SSH发布方式，仅更新server/utils/nuwaClient.js、server/utils/aiConnection.js、server/controllers/aiController.js、server/db/queries.js和NUWA配置；不覆盖整个本地.env，不修改数据库结构或依赖。线上文件SHA256与本地一致，服务健康HTTP 200。旧版备份位于/root/skyask-ai-20261009-2145/backup，包含旧代码及受保护配置，禁止随源码包公开。

公网极速与引导复测耗时8.782秒、9.527秒，历史读取和临时账号注销通过。早期另有一次75秒测试等待超时，完整记录保存在output/aic2026/tests，不能声称请求全部成功。工作空间不是Git仓库，本轮为直接部署，没有Git提交或推送。

### 2026-10-15 安全版本发布更新

现有 SSH 通道已重新核验并完成安全版本正式发布。最新连接方法、服务器 pnpm 版本与隧道方式见 [远程发布入口与安全验证_20261015.md](远程发布入口与安全验证_20261015.md)；发布结果、已验证范围和回滚说明见 [安全加固发布记录_20261015.md](安全加固发布记录_20261015.md)。本页旧 npm 发布片段仅保留为历史记录，新发布须按项目 pnpm 约定执行。

