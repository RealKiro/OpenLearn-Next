# Gitee PR 的「审查 + 测试」双闸与合并流程

本仓库在 Gitee 上开启了 **审查（review）** 与 **测试（test）** 两道合并门禁。`gitee pr merge` 被拒时不会告诉你「还差哪一道」，只回一句 405，因此把完整流程固定在这里，避免每次现猜。

> 本文只描述**操作手法**。合并的**授权规则**仍在仓库根目录的 [`AGENTS.md`](https://gitee.com/aymwoo/openlearn-next/blob/main/AGENTS.md) 第 4 节：AI Agent 不得自主合并 PR，必须拿到人类维护者的明确指令（如「确认合并」「按 !99 → !98 的顺序合并」）。

## 两道闸分别是什么

| 闸   | 含义                                       | 打开方式                                                           | 权限             |
| ---- | ------------------------------------------ | ------------------------------------------------------------------ | ---------------- |
| 审查 | 至少一位审查人批准该 PR                    | `gitee pr review <n>`（`--force` 仅管理员）                        | 仓库成员         |
| 测试 | PR 指派的测试人（`testers`）接受了测试结果 | `POST /repos/{owner}/{repo}/pulls/<n>/test`，表单字段 `force=true` | `force` 仅管理员 |

两道闸的 405 文案不同，可以据此判断卡在哪：

```
gitee: HTTP 405: 此 Pull Request 未通过设置的审查     ← 先过审查
gitee: HTTP 405: 此 Pull Request 未通过设置的测试     ← 审查已过后卡在测试
```

## 标准合并流程

```bash
# 0) 先确认 main 没有前进，避免验证过的内容与实际合并的内容不一致
git fetch origin main
cd <PR 的工作树> && git merge origin/main      # 若 main 前进过，重跑门禁再推

# 1) 审查（带 -b 会同时留一条评论，适合把门禁结论写进 PR）
gitee pr review <n> -R aymwoo/openlearn-next -b "本地门禁：format:check / lint / lint:strict / lint-budget / pnpm test / build-docs / audit-tools 全绿。"

# 2) 测试闸（管理员 force 置位）
gitee api /repos/aymwoo/openlearn-next/pulls/<n>/test -X POST -f force=true

# 3) 合并：squash 保持主干线性
gitee pr merge <n> -R aymwoo/openlearn-next --method squash --delete-branch

# 4) 以 API 状态为准，不要看上一步的退出码（见「已知 CLI 坑」）
gitee pr view <n> -R aymwoo/openlearn-next --json | grep -o '"state":"[^"]*"'

# 5) 本地对齐 + 清理
git checkout main && git pull --ff-only
git ls-remote --heads origin | grep '<head-branch>'   # 若还在，手动删
git push origin --delete <head-branch>
git worktree remove <path>                            # 若用了独立工作树
git branch -D <head-branch>
```

## 已知 CLI 坑

| 现象                                                              | 真相                              | 应对                                                        |
| ----------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------- |
| `failed to merge PR #N: gitee: HTTP 200: Pull Request 已成功合并` | 合并**成功**了，CLI 把 200 当异常 | 用 `gitee pr view <n> --json` 的 `state` / `merged_at` 判定 |
| `--delete-branch` 没生效                                          | 同一条误报路径上后续清理被跳过    | 手动 `git push origin --delete <branch>`                    |
| `gitee pr review` 无 `-b` 时没有任何输出/提示                     | 已批准，但不留痕迹                | 想留证据就带 `-b`                                           |
| `gitee issue view` / `gitee pr view` 加 `--json` 偶发解析失败     | CLI 在 JSON 后追加了升级提示      | 管道里用 `python3 -c` 取字段，别直接 `jq`                   |
| PR 正文要整段替换                                                 | `--body` 只接受一整段             | 先写到文件，再 `--body "$(cat file)"`                       |

## 合并前的门禁（与 AGENTS.md 第 3 节一致）

按顺序跑完并在 PR 正文里贴实测数字：

```bash
pnpm format:check
pnpm lint && pnpm lint:strict
node scripts/check-lint-budget.mjs
pnpm test
bash scripts/build-docs.sh && bash audit-tools/run.sh && python3 scripts/check-docs-toctree.py
```

注意 Node 版本必须是 `.nvmrc` 里的 **24**：`better-sqlite3` 的 ABI 与主版本绑定，换到 26 会 `ERR_DLOPEN_FAILED`，且 Node 26 的 Web Storage 会让 jsdom 用例成片报 `Cannot read properties of undefined (reading 'clear')`。用 fnm 时执行 `fnm exec --using=24 -- pnpm test`。

`node scripts/check-lint-budget.mjs` 的基线在 [`config/lint-budget.json`](../../config/lint-budget.json)。**基线不得为了过一个 PR 而上调**：先清告警再 `--update` 收紧；若赤字来自 main 自身（PR 净增 0），另开一个小 PR 在 main 上收口，不要记到功能 PR 账上。

## 为什么没有把闸门自动化

可行路线是让 Gitee Go 流水线在检查通过后调 `POST /pulls/<n>/test` 自动置位，但**当前不启用**，原因按重要性排列：

1. **权限边界**：`force` 是管理员能力。把它放进流水线意味着仓库里存一个管理员 token（Secret），**任何能改工作流文件的人**都能通过 PR 拿到「批准并合并任意 PR」的能力。审查闸的意义正是拦住这种自转闭环。
2. **触发时机不对**：Gitee Go 的触发器是 PR 事件与 `main` 直推，它无法在「别人的 PR 合并前那一刻」按需置位；要覆盖就得对每个 PR 常驻一条流水线，成本高于收益。
3. **可审计性**：人工置位会在 PR 上留下批准记录与评论（谁批的、依据哪次门禁跑）。自动置位把这些证据合并成一条「机器人通过」，出问题时无法回溯。
4. **本仓 CI 覆盖面本就有限**：Gitee Go 只跑文档一致性（`scripts/check-docs-toctree.py` + `audit-tools/run.sh` + Node 步骤的 `scripts/check-doc-version.mjs` 与 `scripts/generate-slot-contracts.mjs --check`），完整构建与测试在本地与 Read the Docs 上。让一个覆盖面这么窄的流水线去置位合并闸，等于给「没验过的内容」发通行证。

若将来要自动化，前置条件是：① 单独的机器人账号 + 最小权限 token（只用 `pull_requests` 写）；② 流水线必须跑完与本地同口径的门禁（含 `pnpm test`）；③ 置位日志与 PR 评论双写留痕；④ 仍保留人类对 `main` 的最终合并动作。

## 相关文档

- [`AGENTS.md`](https://gitee.com/aymwoo/openlearn-next/blob/main/AGENTS.md) 第 3 节（本地质量门禁）、第 4 节（人类授权合并）
- [`docs/ops/gitee-github-main-sync.md`](gitee-github-main-sync.md)：合并后 `main` 如何快进到 GitHub 归档副本
- [`docs/ops/gitee-mirror-sync-verification.md`](gitee-mirror-sync-verification.md)：镜像对齐的核对方法
