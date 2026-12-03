# Learning Analytics Engine 学习分析引擎

`AnalyticsEngineKernel` 位于 `packages/core/analytics-engine/`，负责多源教学数据的采集、规格归一化、高阶指标计算与学习洞察生成。全部模型与指标类型定义在 `packages/core/analytics-engine/types.ts`；该包的 `index.ts` 只是 `export *` 的 barrel，不重复定义。

---

## 核心数据流

```mermaid
graph LR
    A["Raw Events (Whiteboard, Code, Quiz, AI Chat)"] --> B["NormalizedAnalyticsEvent"]
    B --> C["AnalyticsEngineKernel"]
    C --> D["HighLevelIndicators"]
    C --> E["AnalyticsInsight & Prediction"]
```

---

## 模型与指标 Schema (`analytics-engine/types.ts`)

平台定义了多维度的分析模型：

- **StudentAnalyticsModel**: 学生个人的参与度、正确率与学习曲线。
- **GroupAnalyticsModel**: 小组协作密度、对象锁定频次与讨论活跃度。
- **LessonAnalyticsModel**: 课程各阶段的时间消耗与互动比例。
- **AnalyticsInsight**: 学习预警与个性化教学建议。

`HighLevelIndicators` 含 **8 个指标字段 + 1 个 `timestamp`**，全部为 `readonly`：

```typescript
export interface HighLevelIndicators {
  readonly participationIndex: number; // 课堂参与度指数 (0~100)
  readonly focusIndex: number; // 专注度指数 (0~100)
  readonly paceIndex: number; // 课堂节奏指数 (0~100)
  readonly collaborationIndex: number; // 协作指数 (0~100)
  readonly thinkingActivityIndex: number; // 思维活动指数 (0~100)
  readonly knowledgeMasteryIndex: number; // 知识掌握度指数 (0~100)
  readonly teacherPatrolIndex: number; // 教师巡查指数 (0~100)
  readonly aiAssistanceIndex: number; // AI 辅助指数 (0~100)
  readonly timestamp: number; // 采样时间戳
}
```

> 同文件另有 `StudentTrajectoryPoint`（学习轨迹点）、`WhiteboardAnalyticsModel`（白板热力图模型）、`PredictionResult`（预测结果）等类型。
> 完整定义见 `packages/core/analytics-engine/types.ts` 的 `HighLevelIndicators`。

## 插件扩展与回收（Issue IKZWW7 · P1）

插件通过 `ctx.resolve(ILearningAnalyticsServiceToken)` 拿到类型化的 `IAnalyticsEngine`，
不再需要把 `Promise<unknown>` 自行断言：

| 方法                              | 说明                                                            |
| --------------------------------- | --------------------------------------------------------------- |
| `registerMetric(def)`             | 注册自定义指标（`{ name, description, computeFn(events) }`）    |
| `registerIndicator(def)`          | 注册自定义指标项（`{ name, description, computeFn(metrics) }`） |
| `registerInsight(rule)`           | 注册洞察规则（`{ id, evaluateFn(metrics, indicators) }`）       |
| `registerCollector(id, instance)` | 挂载自定义采集器                                                |

对应四个 `unregister*` 幂等撤销方法（返回是否真的删掉一条）：插件停用时由宿主调用，
避免「停用后指标仍在算」。名称是回收键 —— 同一插件重复注册同名项会覆盖，跨插件请用
`<manifest.id>:` 前缀命名。

> 边界：`unregister*` 只撤销插件注册项，内置指标与指标项不可撤销；`dispose()` 仍是整引擎清空。
