# 插件平台版本适配 (Plugin Platform Version Compatibility)

<!-- doc-version: sdk=3.8.0 -->

> **适用范围**：`@openlearn/plugin-sdk@3.8.0`

第三方插件可以在清单里声明自己适配的 OpenLearn-Next 平台版本区间。平台在**安装、升级、启用、热重载、重启恢复**五条路径上用同一份判定校验这份声明，并把结论下发给插件中心：当前平台版本超出声明范围时，插件中心给出醒目警告，启用操作被直接拒绝。

本页描述**判定语义、行为矩阵、接口字段与排查方法**。清单字段的完整定义见[插件 Manifest 规范](plugin-manifest-spec.md)，注册表字段见[社区插件市场](community-plugin-registry.md)。

---

## 1. 声明适配范围

清单片段：

```json
{
  "engines": {
    "openlearn": ">=0.8.0 <0.9.0"
  }
}
```

- `engines` 是**可选**字段；宿主只读 `engines.openlearn` 这一个键。
- 值是 **semver 区间**（`semver.validRange` 语法）：`>=0.2.5`（仅下限）、`^0.8.0`（同 minor 内）、`>=0.7.0 <1.0.0`（双边界）。
- 声明只表达**作者声明的适用范围**，不代表平台已经验证过：未声明的插件同样能安装与启用，只是没有任何校验依据。

## 2. 判定模型（四态）

判定只有一份实现：`packages/core/plugin-host/platform-compat.ts`。

| `reason`                   | 触发条件                                       | `compatible` | 是否拦截              | 插件中心表现                    |
| :------------------------- | :--------------------------------------------- | :----------- | :-------------------- | :------------------------------ |
| （无）                     | 声明了，且当前平台版本落在区间内               | `true`       | 否                    | 常规徽标，显示声明的区间        |
| `incompatible`             | 声明了，但当前平台版本不在区间内               | `false`      | **是**                | 红色徽标 + `role="alert"` 横幅  |
| `undeclared`               | 未声明 `engines.openlearn`                     | `null`       | 否                    | 中性徽标 + `role="status"` 提示 |
| `invalid-range`            | 声明值不是合法 semver 区间（类型不对、空串等） | `false`      | **是**（fail-closed） | 红色横幅，文案指向区间本身      |
| `invalid-platform-version` | 平台版本号解析不出来                           | `false`      | **是**（fail-closed） | 红色横幅，文案指向平台版本      |

两个容易踩的点：

1. `compatible` 是**三态**。`null` 表示「没有可判定的依据」，**不等于兼容** —— 把未声明与已验证兼容混为一谈，正是这套机制要消除的歧义。
2. **坏配置不能当通配**。声明写错（`invalid-range`）与平台版本号异常（`invalid-platform-version`）一律按不兼容处理，而不是「放行再说」。

判定只在服务端进行：浏览器端不引入 `semver`，也不自己调 `satisfies` —— 否则会出现第二套语义不一致的实现。前端只按 `reason` 本地化文案。

## 3. 校验时机与行为矩阵

| 路径               | 触发点                                                          | 不兼容时的行为                             |
| :----------------- | :-------------------------------------------------------------- | :----------------------------------------- |
| 安装（源码 / ZIP） | `packages/core/plugin-host/install.ts`                          | 抛 `PlatformIncompatibleError`（HTTP 400） |
| 升级               | `packages/core/plugin-host/install.ts`                          | 同上                                       |
| 启用（开关）       | `packages/core/plugin-host/lifecycle.ts` 的 `togglePlugin`      | 同上；插件保持 `disabled`，不会进入运行态  |
| 热重载             | `packages/core/plugin-host/reload.ts` 的 `reloadPlugin`         | 同上                                       |
| 重启恢复           | `packages/core/plugin-host/reload.ts` 的 `restoreActivePlugins` | 不激活，状态置 ERROR 并持久化，不抛异常    |

未声明（`undeclared`）在所有路径上**都不拦截**：存量第三方插件包大量没有该字段，强制要求会直接打断安装。

## 4. 错误码

不兼容时抛出的类型化错误（`packages/core/plugin-host/errors.ts`）：

| 项       | 值                                                        |
| :------- | :-------------------------------------------------------- |
| 类       | `PlatformIncompatibleError`（继承 `PluginHostError`）     |
| `code`   | `PLUGIN_ENGINE_INCOMPATIBLE`                              |
| `status` | `400`                                                     |
| 携带字段 | `pluginId` / `requiredRange` / `actualVersion` / `reason` |

消息文本：

| 情形         | 消息                                                                   |
| :----------- | :--------------------------------------------------------------------- |
| 版本不在区间 | `Plugin "<id>" requires OpenLearn <range>, but host is running <ver>.` |
| 区间非法     | `Plugin "<id>" declares an invalid engines.openlearn range "<range>".` |
| 平台版本非法 | `Plugin "<id>" cannot be checked against platform version "<ver>".`    |

前端按 `code` / `reason` 分支处理，**不要对消息文本做字符串嗅探**。

## 5. 接口

### 5.1 `platformCompat` 字段

```json
{
  "declared": true,
  "range": ">=0.8.0",
  "platformVersion": "0.8.1",
  "compatible": false,
  "reason": "incompatible",
  "message": "当前平台版本 (0.8.1) 不在插件声明的适配范围 (>=0.8.0) 内"
}
```

出现在：

| 接口 / 响应                  | 说明                                                                          |
| :--------------------------- | :---------------------------------------------------------------------------- |
| `GET /api/plugins`           | 列表每一项附加 `platformCompat`                                               |
| `GET /api/plugins/:id`       | `plugin.info` 附加 `platformCompat`；清单解析失败时返回 `null`                |
| `GET /api/plugins/community` | 社区列表每一项附加 `platformCompat`（按注册表的 `platformVersionRange` 判定） |
| 安装 / 升级响应              | `installationSecurityFields` 附加 `platformCompat`                            |

清单解析失败按「未声明」处理（`compatible = null`）：读不出清单不等于不兼容，不能因此把插件误判成不兼容而拦死管理员。

### 5.2 预检端点

```bash
GET /api/plugins/platform-compat?range=%3E%3D0.8.0
```

仅管理员可访问（`requireAuth('administrator')`），只读，不落库；`range` 省略时只返回当前平台版本。

```json
{
  "success": true,
  "platformVersion": "0.8.1",
  "declared": true,
  "range": ">=0.8.0",
  "compatible": false,
  "reason": "incompatible",
  "message": "当前平台版本 (0.8.1) 不在插件声明的适配范围 (>=0.8.0) 内"
}
```

安装向导用它做预检。该路由注册在 `/api/plugins/:id(*)` 通配路由**之前**，否则会被通配路由吃掉。前端对该接口的任何失败一律按「无法判定」处理，不阻断安装。

## 6. 社区注册表字段

社区注册表用 `platformVersionRange` 声明适配区间（与清单同词汇），归一化规则：

| 注册表原始字段                     | 归一化结果                                |
| :--------------------------------- | :---------------------------------------- |
| `platformVersionRange`（合法区间） | 采用该区间                                |
| 无区间，但有 `minPlatformVersion`  | 派生为 `>=x.y.z`                          |
| 两者都无                           | `null`（未声明）                          |
| 区间非法                           | 降级为 `null`（未声明），**不丢整条记录** |

也接受别名：`platform_version_range` / `openlearnVersionRange` / `openlearn_version_range`。

注册表字段只用于**展示**；真正的拦截发生在安装期 —— 宿主读的是插件包自己的清单，注册表写错不会让不兼容的包装进来。

## 7. 插件中心的展示

组件 `src/components/plugin-center/PlatformCompatBadge.tsx` 提供两种形态：

| 形态     | 位置                         | 作用                             |
| :------- | :--------------------------- | :------------------------------- |
| `badge`  | 已安装卡片与社区卡片的徽标行 | 回答「这个插件适配哪些平台版本」 |
| `banner` | 卡片内横幅                   | 回答「现在能不能用它」           |

- 超范围时卡片内出现**不可关闭**的横幅（`role="alert"`），避免「关掉就忘」。
- 未声明时给出中性提示（`role="status"`），而不是让插件看起来「没问题」。
- 安装向导（`src/components/PluginInstallWizard.tsx`）在解析清单后并行预检，步骤 0 与步骤 4 都展示结论；超范围时安装按钮禁用，**一键极速安装通道同样不能绕过**。
- 无障碍：严重信息用 `role="alert"`（assertive）立即播报，常规信息用 `role="status"`（polite），徽标本身不设 live region。

## 8. 排查指引

| 现象                                     | 原因                                                                                         | 处理                                                     |
| :--------------------------------------- | :------------------------------------------------------------------------------------------- | :------------------------------------------------------- |
| 启用插件报 `PLUGIN_ENGINE_INCOMPATIBLE`  | 当前平台版本不在声明区间内                                                                   | 升级插件到适配版本，或由插件作者放宽区间                 |
| `reason = invalid-range`                 | `engines.openlearn` 不是合法 semver 区间（常见写法：`>=`、空串，或把版本写成数字而非字符串） | 由插件作者修正声明                                       |
| `reason = invalid-platform-version`      | 平台版本号解析不出来                                                                         | 检查平台构建产物与 `packages/core/version.ts` 的版本来源 |
| 插件页显示「未声明适配平台版本」         | 插件作者没写 `engines.openlearn`                                                             | 提示插件作者补声明；不影响安装与启用                     |
| 社区卡片显示「未声明」但包实际声明了区间 | 注册表没写 `platformVersionRange` 且没有 `minPlatformVersion`                                | 由注册表运营方补字段；安装后以插件包自身清单为准         |

## 9. 设计取舍

- **为什么启用期硬拒绝**：可选做法是「只警告、仍允许启用」，但那等于保留原来的隐患 —— 平台升级后管理员仍能点开一个必然出错的插件，而错误现场离病因很远。硬拒绝与重启恢复行为一致。
- **为什么未声明不拦截**：存量第三方插件大量没有该字段，强制要求等于打断安装。折中是「放行 + 显式中性提示」，并用三态 `compatible` 把「未声明」与「已验证兼容」区分开。
- **为什么判定不在前端**：浏览器端再实现一遍 `satisfies` 就会出现两套语义不一致的判定，还要把 `semver` 打进前端包。结论由服务端算好下发。
- **为什么不新建插件详情页**：插件中心本来就没有详情页，只有已安装卡片、社区卡片与若干模态框。新建详情视图是另一个量级的改动；徽标 + 横幅已经覆盖已安装、社区、安装向导三个入口。
- **为什么零数据库迁移**：`plugins.manifest` 已经是 JSON TEXT，判定是读时计算，不加列、不加索引。

## 10. 相关文档

- [插件 Manifest 规范](plugin-manifest-spec.md) —— `engines.openlearn` 字段定义与完整清单结构
- [社区插件市场](community-plugin-registry.md) —— 注册表 JSON 格式与 `platformVersionRange` 字段
- [插件生命周期](plugin-lifecycle.md) —— 插件状态机与启停流程
- [版本与迁移参考](../agent/reference/versioning-and-migration.md) —— 平台版本号语义与升级约定
