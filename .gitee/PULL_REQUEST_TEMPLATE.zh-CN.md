## 改动摘要

<!-- 一到三句话说明这次改了什么、为什么改。 -->

Closes: https://gitee.com/aymwoo/openlearn-next/issues/<issue-id>

## 改动要点（What）

-

## 设计取舍（Why）

<!-- 为什么选这个方案、放弃了哪些替代方案、有什么已知限制。 -->

## 测试计划

<!-- 列出实际执行并通过的验证项；UI 变更必须附截图或录屏证据。 -->

- [ ] `pnpm format:check`
- [ ] `pnpm lint`（CI 另跑等价的 `lint:strict`，本地无需重复）
- [ ] `node scripts/check-lint-budget.mjs`
- [ ] `pnpm test`
- [ ] （涉及文档时）`bash scripts/build-docs.sh` + `bash audit-tools/run.sh`
- [ ] 浏览器端实测（复现路径 → 预期 → 实际）

## 截图 / 录屏

<!-- UI 变更必填；非 UI 变更可删除本节。 -->
