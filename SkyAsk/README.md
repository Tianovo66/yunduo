# React + Vite + TypeScript Template

> 飞问软件著作权申请材料入口：[工作区软著目录](../软著/README.md)。2026-10-14用户确认申请整个飞问软件（含云朵），个人申请。技术材料、源程序候选件及缺项核查集中维护于该目录；本文件历史模板名称和package版本不是已确认的软著名称或登记版本。当前申请尚未提交。

A modern React 18 + Vite + TypeScript project template, optimized for AI-assisted development.

> ## 后端（`server/`）—— 2026-10 起使用阿里云 RDS MySQL
>
> 前端 API 前缀已切 `/api/v1`（后端同时等价支持 `/api`）。本地跑通前后端需先：
>
> 1. 建 SSH 隧道连 RDS（白名单仅 VPC 内网）：
>    `ssh -N -L 3307:rm-bp1165vncu6tt93a0.rwlb.rds.aliyuncs.com:3306 <user>@120.26.122.250`
> 2. `server/.env` 填 `DB_HOST=127.0.0.1 DB_PORT=3307 DB_USER=flyaskuser DB_PASSWORD=... DB_NAME=flyask`
> 3. `cd server && npm install && npm run dev`
>
> 完整操作手册：`docs/迁移_RDS_MySQL.md`；资源清单：`docs/运维_阿里云资源交接.md`。

## Quick Start

### Prerequisites

- **Node.js** >= 18.0.0
- **pnpm** >= 8.0.0 (required)

### Setup

```bash
pnpm install
pnpm dev
```

## Command Contract

Use this command set consistently (same contract as `vue3-vite`).

```bash
# Development
pnpm dev         # Dev server
pnpm build       # Production build
pnpm preview     # Preview production build

# Quality gate
pnpm type-check  # TypeScript check
pnpm lint        # ESLint
pnpm check       # Required gate: type-check + lint

# Formatting (optional)
pnpm format
pnpm format:check
```

Workspace-level checks (run from monorepo root):

```bash
pnpm check:templates  # Runs pnpm check for vue3-vite + react-vite
pnpm check:versions   # Verifies package.json/meta.json/templates.json version alignment
```

## Project Layout (Isomorphic with Vue template)

```text
src/
├── components/        # Shared components
│   └── ui/           # Radix-based UI primitives
├── examples/         # Reference only, never copy directly to production
│   ├── api-example.ts
│   ├── form-example.tsx
│   └── list-page-example.tsx
├── lib/              # API and utilities
│   ├── api.ts
│   ├── services.ts
│   └── utils.ts
├── pages/            # Route-level pages
│   ├── Home.tsx
│   ├── ExamplesPage.tsx
│   └── NotFound.tsx
├── router/
│   └── index.tsx     # Hash router (includes /examples)
├── App.tsx
├── main.tsx
└── index.css
```

## Examples Policy

- `src/examples/*` is pattern reference only.
- Re-implement the pattern in real feature files.
- Do not paste example files into production code.

## AI Agent Workflow (minimum path)

### New page (5 steps)

1. Add page in `src/pages/<FeatureName>.tsx`.
2. Register route in `src/router/index.tsx`.
3. Use existing UI primitives from `src/components/ui`.
4. Add service calls through `src/lib/services.ts` when needed.
5. Run `pnpm check`.

### New API flow (4 steps)

1. Define API call in `src/lib/api.ts` or service module.
2. Add typed wrapper in `src/lib/services.ts`.
3. Consume from page/component through the service wrapper.
4. Run `pnpm check`.

## Stack

- React 18
- Vite
- TypeScript (strict)
- Tailwind CSS
- Radix UI primitives
- React Hook Form + Zod
- Axios

## License

MIT License
