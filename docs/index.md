# OpenLearn V2 官方文档中心 (Official Documentation Center)

欢迎使用 **OpenLearn V2** 官方技术文档中心。OpenLearn V2 是一套全栈、分布式、基于插件沙箱隔离（inline / worker_threads / 子进程三档执行模式）架构的智能教育操作系统（Educational OS）。

> 🚀 **第一次使用？** 先读 [快速上手手册](getting-started/quickstart-handbook.md)：安装 → 运行 → 上一节课 → 写第一个插件，一页走完，关键步骤配截图。
>
> 🔁 **仓库单平台（Gitee）**：[gitee.com/aymwoo/openlearn-next](https://gitee.com/aymwoo/openlearn-next) 是 **Issue / PR / 分支 / 合并 的唯一入口**；自动化 CI 目前仍只在 GitHub 归档副本上运行，合并前的本地质量门禁是唯一防线。

---

```{toctree}
:maxdepth: 2
:caption: 🚀 快速入门 (Getting Started)

getting-started/quickstart-handbook
getting-started/overview
getting-started/installation-guide
getting-started/quickstart
```

```{toctree}
:maxdepth: 2
:caption: 🏛️ 平台架构 (Architecture)

architecture/system-overview
architecture/platform-kernel
architecture/composition-root
architecture/bootstrap-pipeline
architecture/layer-topology
architecture/capability-gateway
architecture/command-event-bus
architecture/configuration
architecture/observability
architecture/dependency-injection
architecture/presence-collaboration
architecture/security-permissions
architecture/student-ui-policy
architecture/database-and-migrations
architecture/adr-001-tenant-and-db-abstraction
architecture/theming-system
architecture/service-registry
architecture/whiteboard-subsystems
architecture/classroom-runtime
architecture/activity-contract
architecture/xuean-activities
architecture/progress-plugin-extension-contract
architecture/progress-write-debounce-proposal
architecture/extension-points
architecture/resource-runtime
architecture/learning-surface
architecture/assignment
architecture/assessment-model
architecture/assessment-extension-slots-proposal
architecture/skills
architecture/plugin-worker-isolation-l1-proposal
architecture/file-storage-extension-design
```

```{toctree}
:maxdepth: 2
:caption: 🧩 插件生态与宿主 (Plugin)

plugin/plugin-architecture
plugin/plugin-lifecycle
plugin/plugin-manifest-spec
plugin/plugin-platform-compatibility
plugin/plugin-registry
plugin/community-plugin-registry
plugin/extension-registry
plugin/anchor-slots
plugin/frontend-sandbox-capability-boundary
plugin/plugin-security-migration
```

```{toctree}
:maxdepth: 2
:caption: 📦 SDK & 开发者工具 (SDK)

sdk/plugin-sdk
sdk/plugin-test-kit
sdk/scaffold-cli
```

```{toctree}
:maxdepth: 2
:caption: 🤖 AI 平台与智能体 (AI)

ai/ai-runtime
ai/ai-capability
ai/ai-teacher-workspace
```

```{toctree}
:maxdepth: 2
:caption: 🖥️ 工作区引擎 (Workspace)

workspace/workspace-runtime
workspace/layout-manager
workspace/student-home-layout
```

```{toctree}
:maxdepth: 2
:caption: 📚 课程引擎 (Lesson)

lesson/lesson-runtime
lesson/lesson-lifecycle
reference/course-package-spec
```

```{toctree}
:maxdepth: 2
:caption: 🎨 白板与画布 (Whiteboard)

whiteboard/whiteboard-runtime
whiteboard/canvas-object-model
```

```{toctree}
:maxdepth: 2
:caption: 📊 学习分析引擎 (Analytics)

analytics/learning-analytics-engine
```

```{toctree}
:maxdepth: 2
:caption: 🚢 部署与运维 (Deployment)

deployment/production-guide
deployment/docker-nginx
deployment/multi-school
ops/sqlite-capacity
ops/gitee-github-main-sync
ops/gitee-mirror-sync-verification
ops/gitee-pr-merge-gates
beta/README
beta/announcement
beta/known-issues
beta/feedback
beta/privacy
beta/operations
```

```{toctree}
:maxdepth: 2
:caption: 🔧 系统配置规范 (Configuration)

configuration/system-configuration
```

```{toctree}
:maxdepth: 2
:caption: 📖 API 参考手册 (API Reference)

api/typescript-interfaces
api/di-tokens
api/api-coverage-report
api/courseware-attempts-contract
api/whiteboard-event-slot-contract
```

```{toctree}
:maxdepth: 2
:caption: 💻 开发者指南 (Developer Guide)

developer-guide/developer-guide
developer-guide/testing-strategy
developer-guide/upgrade-regression
developer-guide/docs-drift-audit
experimental-modules
feature-sweep
```

```{toctree}
:maxdepth: 2
:caption: 🛡️ 管理员手册 (Administrator Guide)

administrator-guide/admin-manual
administrator-guide/demo-data
```

```{toctree}
:maxdepth: 2
:caption: 🎓 完全教程 (Tutorials)

tutorials/plugin-development-tutorial
tutorials/plugin-frontend-guide
tutorials/plugin-courseware-extensions
tutorials/mode-pack-third-party
```

```{toctree}
:maxdepth: 2
:caption: 🤖 AI 插件开发手册 (Agent Plugin Handbook)

agent/agent-handbook
```

```{toctree}
:maxdepth: 2
:caption: 💡 编译示例 (Examples)

examples/verifiable-examples
examples/existing-plugins-guide
```

```{toctree}
:maxdepth: 2
:caption: 🗺️ 产品路线图 (Roadmap)

roadmap/v0.4.0-roadmap
roadmap/v0.3.0-roadmap
roadmap/documentation-roadmap
```

```{toctree}
:maxdepth: 2
:caption: 📋 发布日志 (Release Notes)

release-notes/v0.8.1
release-notes/v0.8.0
release-notes/v0.7.17
release-notes/v0.7.16
release-notes/v0.7.15
release-notes/v0.7.14
release-notes/v0.7.13
release-notes/v0.7.12
release-notes/v0.7.11
release-notes/v0.7.10
release-notes/v0.7.9
release-notes/v0.7.8
release-notes/v0.7.7
release-notes/v0.7.6
release-notes/v0.7.5
release-notes/v0.7.4
release-notes/v0.7.3
release-notes/v0.7.2
release-notes/v0.7.1
release-notes/v0.7.0
release-notes/v0.6.1
release-notes/v0.6.0
release-notes/v0.5.0
release-notes/v0.4.2
release-notes/v0.4.1
release-notes/v0.4.0
release-notes/v0.3.23
release-notes/v0.3.22
release-notes/v0.3.21
release-notes/v0.3.18
release-notes/v0.3.17
release-notes/v0.3.16
release-notes/v0.3.15
release-notes/v0.3.14
release-notes/v0.3.13
release-notes/v0.3.12
release-notes/v0.3.11
release-notes/v0.3.10
release-notes/v0.3.8
release-notes/v0.3.7
release-notes/v0.3.6
release-notes/v0.3.5
release-notes/v0.3.4
release-notes/v0.3.3
release-notes/v0.3.2
release-notes/v0.3.1
release-notes/v0.3.0
release-notes/v0.2.9
release-notes/v0.2.8
release-notes/v0.2.7
release-notes/v0.2.6
release-notes/v0.2.5
release-notes/v0.2.4
release-notes/v0.2.3
release-notes/v0.2.1
release-notes/v0.2.0
release-notes/v0.1.12
release-notes/v0.1.11
release-notes/v0.1.10
```

```{toctree}
:maxdepth: 2
:caption: 🔄 迁移指南 (Migration)

migration/version-migration
student-workspace-migration
```

```{toctree}
:maxdepth: 2
:caption: 🎯 插件精准开发参考 (Plugin Dev Reference)

reference/plugin-capability-matrix
reference/plugin-trust-boundary
reference/plugin-architecture-contracts
reference/plugin-ui-extension-slots
reference/plugin-database-api
reference/platform-data-tables
reference/activity-ecosystem
reference/classroom-flow-server
reference/capability-provider-framework
reference/plugin-host-shared-deps
reference/plugin-update-distribution
```

```{toctree}
:maxdepth: 2
:caption: 🤝 社区与贡献 (Contributing)

contributing/contributing
```

```{toctree}
:maxdepth: 2
:caption: 🔍 故障排查 (Troubleshooting)

troubleshooting/troubleshooting-faq
```

```{toctree}
:maxdepth: 2
:caption: ⚖️ 架构治理 (Governance)

governance/architecture-governance
```

```{toctree}
:maxdepth: 2
:caption: 📑 审计归档 (Audit Archive)

audit/audit-index
```

---

## 全局模块速查

### 核心子系统导览

- **[Platform Kernel](architecture/platform-kernel.md)**: 4 层递进初始化 (Layer 0~3)，零依赖基础设施到 Worker 宿主管理器。
- **[Composition Root](architecture/composition-root.md)**: `server.ts` 统一组装根，Express API 路由与 Socket.IO 服务整合。
- **[Bootstrap Pipeline](architecture/bootstrap-pipeline.md)**: 5 阶段启动流水线（Startup -> Registration -> Initialization -> Activation -> Ready）。
- **[Plugin Host & Sandbox](plugin/plugin-architecture.md)**: Worker Thread 进程隔离、ESM 加载器与完整生命周期状态机。
- **[Plugin SDK](sdk/plugin-sdk.md)**: `@openlearn/plugin-sdk`（版本随平台 release 同步，发布流程统一重写，勿在文档中写死）强类型定义、`Token<T>` DI 支持与 `ctx.provide()` 服务共享。
- **[AI Runtime & Tools](ai/ai-runtime.md)**: OpenAI 兼容大模型接入网关、多 Provider 动态切换与 Function Calling 工具调用。
- **[CLI & Operations](getting-started/installation-guide.md)**: `npx openlearn-next` 命令行自检 (`doctor`)、在线冷备 (`backup`)、数据还原 (`restore`)、沙盒演示 (`--demo`) 与缓存治理 (`clean`)。

> 最后更新：2026-12-04 (v0.8.1)

---

## 给 AI Agent 的另一套文档

本站是**面向人**的叙述式文档。仓库里还有一套**面向 AI 编程 Agent** 的技术参考层：

```text
docs/ai-reference/INDEX.md
```

它按「结论 → 源码坐标（路径 → 符号 → 行号）→ 约束」组织，覆盖全平台分层、内核子系统、
HTTP 端点、命令描述符、实时路由、扩展槽位与环境变量全表，
并对每条结论标注 `已验证 / 推断 / 待确认`。

该目录**不加入本 Sphinx 构建**（`conf.py` 的 `exclude_patterns` 已排除），
因为它按符号名高频增删，纳入构建会持续产生 toctree 告警。
需要让 AI 定位代码、核对签名、查错误码时读它；需要给人讲架构时读本站。
