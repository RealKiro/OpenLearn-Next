# Repository Guidelines

## Project Structure & Module Organization

```
├── server.ts              # Express + Socket.IO backend (API routes, AI agent, auth)
├── server/                # Server-side modules (server modular split)
│   ├── middleware/        # Auth and security middleware
│   ├── routes/            # Express route handlers
│   └── utils/             # Server utilities
│       └── bridge-sdk.ts  # AUTO-GENERATED from packages/bridge-sdk/src/bridge.js via scripts/build-bridge-sdk.mjs — do not edit directly
├── src/                   # React 19 frontend
│   ├── App.tsx            # Main application shell
│   ├── components/        # Shared UI components (PascalCase)
│   ├── features/          # Domain feature modules (courseware, teacher, whiteboard, modals)
│   ├── services/          # API client layer
│   ├── hooks/             # Shared React hooks
│   ├── store/             # Zustand stores
│   └── types/             # TypeScript type definitions
├── packages/
│   ├── core/              # OS kernel subsystems (command-bus, event-bus, plugin-runtime, db, DI)
│   ├── plugin-sdk/        # Plugin development types and tokens
│   ├── plugin-test-kit/   # Mock context factory for plugin testing
│   ├── plugins/           # Built-in plugins (builtin, vfs, process, management, ai-planner, assignment-eval, courseware-score, ai-submit-injector, score-monitor-script)
│   └── bridge-sdk/        # LMS Bridge iframe SDK source (packages/bridge-sdk/src/bridge.js)
├── docs/                  # Architecture reports and plugin development tutorials
├── assets/                # Static resources (plugin ZIPs)
├── migrations/            # SQLite schema migrations
└── storage/               # Runtime file storage (courseware uploads)
```

## Tech Stack & Runtime Architecture

- **Frontend**: React 19, Vite, Tailwind CSS 4, Zustand stores in `src/store/`, TypeScript
- **Backend**: Express 4, better-sqlite3, Socket.IO; `tsx` in dev, esbuild bundling `server.ts` → `dist/server.cjs` in production
- **AI**: OpenAI-compatible providers configured in the admin UI with encrypted credentials — no static API-key environment variables

The kernel (`kernelContainer`, a global singleton in `packages/core/`) assembles seven subsystems:

1. **EventBus** — pub/sub; every event is persisted to the `events` audit table
2. **CommandBus** — handler registration plus an execution pipeline with capability and high-risk-approval interceptors
3. **ActionRegistry** — the tools exposed to the AI agent (`commandType` + `description` + `inputSchema`)
4. **CapabilityGuard** — string capabilities such as `lesson:write` / `management:read`
5. **WorkerRuntime / PluginHost** — Worker Thread isolation + ESM dynamic import; plugins reach the kernel through a wrapper
6. **ProcessManager** — background processes and scheduled jobs
7. **BackupManager** — SQLite online hot backup, integrity pre-check and safe restore

AI agent loop: `POST /api/agent/chat` → provider call → `functionCall` → CommandBus action → result back to the model, at most 5 rounds.

Auth & data:

- Cookie session (`edu_os_token`); roles `student` / `teacher` / `administrator`; middleware at `server/middleware/auth.ts`. Admin sessions bypass high-risk approval when calling AI tools.
- SQLite lives at `packages/core/db/educational_os.db` (30+ tables). Backup / restore CLIs: `pnpm exec tsx scripts/backup-db.ts` and `scripts/restore-db.ts`.

## Build, Test, and Development Commands

| Command            | Purpose                                                    |
| ------------------ | ---------------------------------------------------------- |
| `pnpm dev`         | Start dev server (Express + Vite HMR) on port 9000         |
| `pnpm build`       | Vite frontend build → plugin build → esbuild server bundle |
| `pnpm start`       | Run production server from `dist/server.cjs`               |
| `pnpm lint`        | TypeScript type check (`tsc --noEmit`)                     |
| `pnpm lint:eslint` | ESLint across all `.ts`/`.tsx` files                       |
| `pnpm format`      | Prettier auto-format                                       |
| `pnpm test`        | Run Vitest test suite                                      |

## Coding Style & Naming Conventions

- **Formatting**: Prettier — 2-space indent, single quotes, trailing commas, 120 char width
- **Linting**: ESLint with `@typescript-eslint` and `react-hooks` plugins; `no-explicit-any` is a warning
- **Frontend**: PascalCase components, camelCase hooks/utils, default exports for components
- **Backend**: kebab-case package directories with `index.ts` barrel files; ESM imports use `.js` extensions
- **Command types**: dot-separated namespacing — `lesson.create`, `whiteboard.draw`, `vfs.write_file`
- **Events**: past-tense names — `lesson.created`, `assignment.graded`
- **Plugin IDs**: snake_case — `ext-homework-hub`, `prov_openai`
- **Constants**: UPPER_SNAKE_CASE

## Frontend & Web Standards (`modern-web-guidance`)

所有在本仓库从事前端与客户端 Web 开发的 AI Agent，**统一约定优先以 [GoogleChrome/modern-web-guidance](https://github.com/GoogleChrome/modern-web-guidance)（仓库内置 Skill：[`.agents/skills/modern-web-guidance/SKILL.md`](.agents/skills/modern-web-guidance/SKILL.md)）作为 HTML / CSS / 浏览器原生 API / 客户端交互的唯一标准指南**，避免沿用过时 Hack 或臆测实现。

- **强制触发场景**：凡涉及前端 HTML/CSS/DOM 交互与浏览器能力的新增、重构或修复——包括模态框/Popover/Dialog、表格、暗黑模式、锚点定位、容器查询、View Transitions、滚动驱动动画、表单与校验、无障碍（Accessibility）、加载与进度反馈（`spinner` / `progress`）、HTML 安全消毒、日期/时区、Web Components、Core Web Vitals（LCP/INP/CLS）等——**必须在编写实现代码前先检索并阅读对应指南**。
- **豁免场景**：纯后端逻辑（SQL、ORM、Express API 路由）、CI/CD 与基础设施脚本（Docker、Git、Actions）、以及构建配置/纯测试文件调整无需触发。
- **标准工作流（先查后写）**：
  1. **Search**：使用 2–5 个英文能力动作词检索指南（描述 `<verb> + <UI/platform capability>`，不带 `React`/`Tailwind` 等框架名或业务名词）：
     ```bash
     pnpx modern-web-guidance@latest search "<query>"
     ```
  2. **Retrieve**：命中后拉取完整指南并按其中的语义标签、ARIA、样式边界条件与回退策略实现（不可凭记忆补写，也不要对单点需求误跑 `legacy-scan`）：
     ```bash
     pnpx modern-web-guidance@latest retrieve "<guide-id>"
     ```
     （无 Skill 环境可通过 `npx modern-web-guidance@latest install` 安装集成；离线时追加 `--offline`。）
  3. **React / Tailwind 适配**：指南以原生 HTML/CSS/JS 描述规范；在 React 19 + Tailwind CSS v4 中应通过 ref（如 `showModal()`/`moveBefore()`）、`useId()` 生成独立 ID / `anchor-name`、顶层 CSS 规则及属性扩展保留现代原生特性，不得因类型或旧习惯降级移除。
- **浏览器支持与回退（Baseline Policy）**：
  - **Baseline Widely available** 特性可直接使用；
  - 非 Widely available（Newly available / Limited availability）特性**必须**落实对应指南给出的 Fallback（如 `@supports` 降级、特性检测、`prefers-reduced-motion` 降速或静默适配、`forced-colors` 适配等），除非维护者另有明确声明。
- **交付说明**：依据 `modern-web-guidance` 完成或调整前端代码时，应在回复末尾补充 `### Modern Web Guidance` 小节，写明所采用的 `<guide-id>`、关键 API/回退处理及规避的陷阱。

## Testing Guidelines

- **Framework**: Vitest with jsdom environment
- **Test location**: `__tests__/` directories co-located with source, files ending in `.test.ts` or `.test.tsx`
- **Config**: Defined in `vitest.config.ts` — `fileParallelism: true`; each worker has a PID-scoped SQLite database in `/tmp/openlearn_test_dbs/` and a run/pool/PID-scoped data/plugins directory under `/tmp/openlearn-test-runs/`; 60s timeout for integration tests
- **Plugin testing**: Use `createMockContext()` from `@openlearn/plugin-test-kit` to isolate plugin tests
- Run a subset with `pnpm vitest run path/to/test.test.ts` or `pnpm test -- path/to/test.test.ts`; `-t` only filters test names and still collects all files

### Full-suite concurrency rule (multi-worktree)

`pnpm test` / `pnpm test:coverage` go through `scripts/run-vitest.mjs`: they acquire a machine-wide `/tmp/openlearn-vitest-<uid>.lock` before a full run, print the current holder/worktree, and report queue time separately from Vitest duration.

- **Only one full Vitest run per machine at a time**, including main checkout, `.worktrees/*`, and `.codebuddy/worktrees/*`. Do not bypass the lock with `OPENLEARN_TEST_NO_LOCK=1` unless you have explicitly verified no other full run is active.
- The runner lowers workers under low available memory, nearly exhausted Swap, or high load. `VITEST_MAX_FORKS=1|2 pnpm test` can force a conservative value; explicit values override the automatic decision.
- Default lock wait is 1800s; use `OPENLEARN_TEST_LOCK_TIMEOUT_SECONDS` to adjust. A timeout means Vitest did **not** start; do not mistake it for a test failure.
- During normal iteration, run only affected files. Before PR/push, run the full suite once. For baseline comparison against `origin/main`, run only the failing file/test in a clean baseline worktree — do **not** stash the current tree and rerun the whole suite by default.
- Direct `pnpm vitest run <file>` remains lock-free for fast iteration; do not use it as a loophole for concurrent full-suite runs.

## Commit & Pull Request Guidelines

- **Commit format**: [Conventional Commits](https://www.conventionalcommits.org/) — `type(scope): message`
- **Types used**: `feat`, `fix`, `docs`, `refactor`, `tool`, `test`, `chore`
- **Scopes**: Component or domain — `plugin`, `kernel`, `worker`, `whiteboard`, `PluginCenter`, `db`, `release`, `auth`, `ai`, etc.
- **PR descriptions**: Describe what changed and why, link related issues, include screenshots for UI changes.

## AI Agent Collaboration & Development Workflow (AI Agent 协作与开发规范)

All AI coding agents (including Antigravity, CodeBuddy, Cursor, Claude Code, Copilot, etc.) working in this repository MUST strictly abide by the following collaboration lifecycle:

> 🔁 **仓库托管平台（Gitee 单平台）**
>
> | 平台                | 地址                                        | 用途                                                        |
> | ------------------- | ------------------------------------------- | ----------------------------------------------------------- |
> | **Gitee（主平台）** | https://gitee.com/aymwoo/openlearn-next     | **Issue / PR / 分支 / 合并 / Release / npm 发布的唯一入口** |
> | GitHub（归档副本）  | https://github.com/aymwoo/OpenLearn-Next-V2 | 历史快照；其自带 CI 仍在运行，但**不参与本仓库的协作流程**  |
>
> 规则：
>
> - **一切 Issue / PR / 合并只在 Gitee 完成**：命令行统一用 `gitee` CLI（`gitee issue create` / `gitee pr create` / `gitee pr merge`），不再使用 `gh`。
> - 本地克隆的 `origin` 即 Gitee：`git fetch origin` / `git push origin <branch>`；主干跟踪 `origin/main`。
> - **Issue / PR 仍只开在 Gitee**：Agent 不在 GitHub 开 Issue / PR，也不向 GitHub 推功能分支。`main` 由两条只快进的 Actions 对齐（SHA 相同则空操作，历史分叉则两边都停），说明见 `docs/ops/gitee-github-main-sync.md`。不要启用 Gitee 仓库设置里的「镜像推送」。
> - Issue / PR 编号沿用 Gitee 形式：Issue 为 `I...` 字符串、PR 为 `!N` 整数。
> - **Issue / PR 模板**：`.gitee/ISSUE_TEMPLATE/`（缺陷报告 / 功能建议，Gitee 原生 YAML 表单）与 `.gitee/PULL_REQUEST_TEMPLATE.zh-CN.md`（PR 正文骨架）；新开单、新提 PR 直接用模板。
>
> ⚠️ **CI 现状（合并前必读）**：Gitee 侧合并**不会**触发 GitHub Actions，Gitee 不执行 `.github/workflows` 下的工作流。已接入的 Gitee Go 流水线（`.workflow/`，PR 与 `main` 直推双触发）只覆盖**文档一致性**（`scripts/check-docs-toctree.py` + `audit-tools/run.sh` + Node 步骤的 `scripts/check-doc-version.mjs`）——托管 runner 装不了 `sphinx>=9`，完整文档构建仍由 Read the Docs（`fail_on_warning`）与本地承担。因此**合并前的本地全套质量门禁（第 3 节）仍是完整构建、类型与测试的唯一防线**，缺一不可；不要因为「反正有 CI 跑」而跳过本地门禁。

### 1. Issue-First 驱动流程 (Issue-Driven Workflow)

- **推荐优先提 Issue**：当发现系统缺陷（Bug）、潜在安全漏洞、性能退化、代码坏味道或构想新功能时，**推荐首先通过 Gitee Issue（命令行 `gitee issue create -R aymwoo/openlearn-next`，或 Web 端 `gitee.com/aymwoo/openlearn-next/issues`）进行完整记录与方案对齐**；注意 Gitee 的 Issue 编号是 `I...` 字符串。**只在这一处提，不再向其他平台重复开单。**
- **Issue 结构要素**：
  - 清晰准确的标题（如 `fix(whiteboard): ...` 或 `feat(ai-provider): ...`）；
  - 问题背景与复现步骤（Reproduction Steps / Impact Scope）；
  - 预期表现与实际异常行为对比；
  - 根因分析（Root Cause）与建议技术方案设计。
- **方案对齐再编码**：对于复杂改动或架构调整，建议先在 Issue 或会话中向人类维护者提供设计方案/工件（Artifact-First），达成一致后再切入代码编写。

### 2. PR-Driven 协作与分支隔离 (Branch Isolation & Pull Requests)

- **严禁直接推送到主干**：AI Agent **绝对不得**直接向 `main` / `master` 分支执行 `git commit` 或 `git push`。
- **专用特性分支**：每次改动必须基于最新的主干（`origin/main`）创建独立的工作分支，分支命名遵循规范：
  - 格式：`<agent-or-tool>/<issue-id>-<slug>` 或 `<agent-or-tool>/<slug>`
  - 示例：`codebuddy/issue-383-ai-provider-isolation`、`cursor/fix-whiteboard-loop`、`codebuddy/release-v0.7.11`。
- **只在一个平台创建分支与 PR**：同一变更的分支与 PR **只在 Gitee 创建**（`gitee pr create`）；不再向其他平台推送同名分支或开同名 PR。
- **常规提交规范**：提交信息必须严格遵循 Conventional Commits 格式。
- **规范化 PR 交付（`gitee pr create`）**：
  - PR 标题使用 Conventional Commits 格式；
  - 关联 Issue 关键词：在正文中通过 `Closes: https://gitee.com/aymwoo/openlearn-next/issues/<issue-id>` 绑定问题跟踪。**Gitee 用完整 URL 关闭 Issue，不识别 GitHub 的 `Fixes #123` 简写**（实测写完整 URL 后合并即自动关闭对应 Issue）；
  - 阐述改动要点：简要罗列变更内容（What）与设计取舍（Why）；
  - 完整的测试计划（Test Plan）：列出执行并通过的单元测试、集成测试或端到端验证；

### 3. 本地全套质量门禁 (Pre-PR Quality Gates)

在发起 PR 或推送代码前，AI Agent 必须在本地按顺序完整运行并通过以下质量门禁，**严禁带错提交**：

1. **代码格式**：`pnpm format:check`（Prettier 格式化检查，必要时运行 `pnpm format`）；
2. **类型检查**：`pnpm lint`（`tsc --noEmit`；`tsconfig.json` 已开启 `strict` / `noImplicitAny` / `strictNullChecks`，无需再跑 `lint:strict` —— 它与 `lint` 等价，仅 CI 侧保留）；
3. **Lint 预算守卫**：`node scripts/check-lint-budget.mjs`（ESLint 告警数严禁超出预算基线）；
4. **单元与集成测试**：`pnpm test`（Vitest 测试套件必须全绿通过；全量入口自动使用跨 worktree 全局锁，禁止多个 Agent 同时跑全量或用 `pnpm vitest run` 绕过）；
5. **文档与代码一致性（若修改了文档）**：`bash scripts/build-docs.sh`（Sphinx 严格构建，禁止任何警告）及 `bash audit-tools/run.sh`（一致性审计）。

### 4. 人类授权合并与闭环守卫 (Human-Authorized Merge & Close)

- **严禁擅自合并**：AI Agent **绝对不得自主合并（Merge）任何 Pull Request**。所有 PR 的合并必须等待人类开发者/维护者的明确授权指令（如「确认合并」、「合并这个 PR」）。
- **合并策略**：在获得人类明确授权后，推荐采用 Squash Merge 方式合并入 `main`（`gitee pr merge <pr-number> --method squash --delete-branch`），保持主干历史线性清晰。
- **双闸门禁（审查 + 测试）**：Gitee 仓库开启了审查与测试两道合并闸，未通过时 `gitee pr merge` 只回一句 405（两道闸的文案不同，可据此判断卡在哪）。完整命令序列、CLI 误报陷阱（`HTTP 200: … 已成功合并` 实际是成功、`--delete-branch` 在误报路径上不执行）与「为什么不把闸门自动化」见 [`docs/ops/gitee-pr-merge-gates.md`](docs/ops/gitee-pr-merge-gates.md)。**授权规则不因闸门存在而放宽**：置位 `force` 属于管理员能力，仍需人类指令。
- **分支生命周期闭环**：合并完成后，切回本地 `main` 分支，执行 `git pull` 对齐最新代码，并清理已合入的本地及远程临时分支。注意 `--delete-branch` 在 CLI 的「已成功合并」误报路径上不会执行，需要手动 `git push origin --delete <branch>` 兜底。

## Release & CHANGELOG Workflow

- **Keep a Changelog Standard**: All platform changes are recorded in [CHANGELOG.md](CHANGELOG.md) under SemVer headings (`## [X.Y.Z] - YYYY-MM-DD`) with standard subsections (`### Features`, `### Fixes`, `### Refactor / Performance`, `### Docs`, `### Breaking Changes`).
- **Unreleased Draft Buffer**: Maintain an `## [Unreleased]` section at the top of `CHANGELOG.md` during ongoing development. Move items to `## [X.Y.Z]` when cutting a release.
- **Version Alignment**: When releasing a new version, bump `"version"` in `package.json`, update `CHANGELOG.md`, and create a git tag `vX.Y.Z`.
- **Multi-tier Scope Boundaries**:
  - `CHANGELOG.md`: Platform host (`openlearn-next`).
  - `packages/plugin-sdk/CHANGELOG.md`: Plugin SDK types & DI tokens (`@openlearn/plugin-sdk`).
  - `packages/plugins/<plugin-id>/CHANGELOG.md`: Individual built-in plugins (no `v2_plugins/` directory in this repo).

## Environment

**Node 版本：用 24（见 `.nvmrc`）**。`pnpm dev` / `pnpm test` / `pnpm test:e2e` 都请在同一版本上跑 —— 换主版本会连带触发两类问题：

1. **原生模块 ABI 不匹配**：`better-sqlite3` 是按主版本编译的（Node 22 → ABI 127、24 → 137、26 → 147）。换版本后不重编就会启动即崩，报 `ERR_DLOPEN_FAILED` / `NODE_MODULE_VERSION` 不匹配。修法：在当前 Node 下执行 `pnpm rebuild better-sqlite3`。
2. **Node 26 无法跑测试**：Node 26 内置了实验性的 Web Storage，`globalThis.localStorage` **存在但值为 `undefined`**（需要 `--localstorage-file` 才可用，否则访问会打 `ExperimentalWarning`）。vitest 的 jsdom 环境会跳过 Node 已经定义过的全局，于是留下那个坏掉的 `localStorage`，表现为大量用例报 `Cannot read properties of undefined (reading 'clear')`（实测：213 个测试文件 / 298 条用例全红；换回 22 或 24 即恢复）。

CI 也钉在 `node-version: 24`，本地对齐它就是对齐合并门禁。

Copy `.env.example` to `.env`. AI features are configured via **AI Providers** in the admin dashboard ("AI Provider Management") with any OpenAI-compatible model provider (such as DeepSeek, Qwen, Ollama, OpenAI, etc.). Seed usernames are `admin` (administrator) and `teacher` (teacher); passwords come from `OPENLEARN_ADMIN_PASSWORD` / `OPENLEARN_TEACHER_PASSWORD`, otherwise **default to the username itself** (`admin`/`admin`, `teacher`/`teacher`) with a forced password change on first login. Set `OPENLEARN_SEED_PASSWORD_MODE=random` to get the old behavior (random value written once to `storage/bootstrap-credentials.txt`). Do not set `PLAYWRIGHT_TEST` in production. `TRUST_PROXY` defaults to off; set it explicitly behind a reverse proxy. The SQLite database is at `packages/core/db/educational_os.db`.

> 跑测试时如果 shell 里导出了 `BACKUP_DIR` / `OPENLEARN_DB_PATH`，请注意 `vitest.setup.ts` 会主动清除它们（防止测试把快照/数据写进真实目录）。这是预期行为，不是配置失效。

## Plugin Development

See [docs/tutorials/plugin-development-tutorial.md](docs/tutorials/plugin-development-tutorial.md) for the full guide. Plugins are ESM modules registered via the `@openlearn/plugin-sdk` types. Use the mock context from `@openlearn/plugin-test-kit` for isolated testing. Installed plugin source lives at `plugins/{uuid}/index.js` with metadata in the SQLite `plugins` table; registrations made during `activate` are cleaned up automatically by ResourceTracker on `deactivate`.

Documentation map (read the one that matches your goal; the whole tree is published at https://openlearn-next-v2.readthedocs.io/zh-cn/latest/):

| Goal                                          | Read                                                                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Write a third-party plugin (server side)      | [tutorial](docs/tutorials/plugin-development-tutorial.md) → [manifest spec](docs/plugin/plugin-manifest-spec.md)                      |
| Add a frontend to a third-party plugin        | [frontend guide](docs/tutorials/plugin-frontend-guide.md) + [sandbox boundaries](docs/plugin/frontend-sandbox-capability-boundary.md) |
| Extend courseware / palette / segment types   | [courseware extensions](docs/tutorials/plugin-courseware-extensions.md)                                                               |
| Generate a project from scratch               | [scaffold CLI](docs/sdk/scaffold-cli.md)                                                                                              |
| Understand the kernel / plugin host internals | [docs/index.md](docs/index.md) → `architecture/`, `plugin/`                                                                           |
| Deploy or operate                             | [production guide](docs/deployment/production-guide.md)                                                                               |

> Do not trust an audit/report page inside `docs/` as current fact — they are dated snapshots (e.g. `docs/audit/AUDIT_REPORT.md` describes 0.6.0). Archived snapshots live in `docs/audit/`.

## Cursor Cloud specific instructions

- Install with Corepack pnpm `10.33.4` and `pnpm install --frozen-lockfile`. This is a pnpm workspace; `npm install` builds a second tree and skips the `better-sqlite3` build allow-list. Node 24 and `build-essential` are enough to compile that native module.
- `pnpm dev` listens on port 9000 (`GET /health`, `GET /health/ready`). The Cloud Agent start script points `OPENLEARN_DATA_DIR`, `OPENLEARN_DB_PATH`, `LOG_DIR`, and `BACKUP_DIR` at `$HOME/openlearn-data` so the dev database and `storage/encryption-key` stay outside the checkout. Vitest sets its own `ENCRYPTION_KEY`; a key file left in the repo `storage/` directory fails the suite with `EncryptionKeyMismatchError`.
- Seed usernames are `admin` and `teacher`, and their initial password equals the username (`must_change_password = 1`), so the login page can show a first-run hint from `GET /api/auth/seed-status` (public, read-only, reports only whether the default password is still active). With `OPENLEARN_SEED_PASSWORD_MODE=random` the generated password is written once to `$HOME/openlearn-data/storage/bootstrap-credentials.txt` instead. Staff login uses `entrance: "teacher"`. The first session must `POST /api/auth/change-password` (at least 8 characters, letters and numbers, different from the username) before other writes are accepted. Do not set `PLAYWRIGHT_TEST` outside Playwright.
- AI provider API keys are configured in the admin UI and are not required to boot, log in, manage classes, or run `pnpm lint` and `pnpm test`.

## Security & Architecture Constraints

- **CSP & iframe sandboxing**: Interactive courseware runs in `<iframe>` instances with strict sandboxing (`sandbox="allow-scripts allow-forms allow-downloads"`) and no `allow-same-origin`.
- **Bridge SDK**: Because of the sandbox constraints, cross-origin communication requires the Bridge SDK. It uses `Object.defineProperty` and a JavaScript `Proxy` to intercept `.postMessage()` calls, normalizing `targetOrigin: 'null'` to `'*'` so that the courseware can communicate with the platform.
- **CSP frame-src**: The Express server's Helmet middleware enforces `frame-src` directives to govern where iframe content can be loaded from.
