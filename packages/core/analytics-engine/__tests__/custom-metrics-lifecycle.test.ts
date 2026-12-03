import { describe, it, expect } from 'vitest';
import { AnalyticsEngineKernel } from '../analytics-engine-kernel.js';

/**
 * Issue IKZWW7 · P1：自定义指标 / 指标项 / 洞察规则必须能按 owner 回收，
 * 否则插件停用后仍在参与计算（此前只有 `dispose()` 清空全部）。
 */
describe('学习分析自定义扩展的注册与回收', () => {
  it('register → unregister 指标，重复撤销返回 false', () => {
    const kernel = new AnalyticsEngineKernel();
    kernel.registerMetric({ name: 'plugin:engagement', description: '参与度', computeFn: () => 42 });

    const events = kernel.eventStream.replay();
    expect(kernel.metricsEngine.computeCustomMetrics(events)['plugin:engagement']).toBe(42);

    expect(kernel.unregisterMetric('plugin:engagement')).toBe(true);
    expect(kernel.unregisterMetric('plugin:engagement')).toBe(false);
    expect(kernel.metricsEngine.computeCustomMetrics(events)['plugin:engagement']).toBeUndefined();
  });

  it('register → unregister 指标项', () => {
    const kernel = new AnalyticsEngineKernel();
    kernel.registerIndicator({
      name: 'plugin:focus',
      description: '专注度',
      computeFn: () => 88,
    });

    const metrics = Object.freeze({
      onlineCount: 0,
      activeCount: 0,
      participationRate: 0,
      totalInteractions: 0,
      quizAnswerRate: 0,
      quizAccuracyRate: 0,
      averageTimeSeconds: 0,
      completionRate: 0,
      codeExecutionCount: 0,
      whiteboardEditCount: 0,
      aiInvocationCount: 0,
      timestamp: Date.now(),
    });
    expect(kernel.indicatorEngine.computeCustomIndicators(metrics)['plugin:focus']).toBe(88);

    expect(kernel.unregisterIndicator('plugin:focus')).toBe(true);
    expect(kernel.indicatorEngine.computeCustomIndicators(metrics)['plugin:focus']).toBeUndefined();
  });

  it('register → unregister 洞察规则与采集器', () => {
    const kernel = new AnalyticsEngineKernel();
    kernel.registerInsight({ id: 'plugin:rule', evaluateFn: () => null });
    expect(kernel.unregisterInsight('plugin:rule')).toBe(true);
    expect(kernel.unregisterInsight('plugin:rule')).toBe(false);

    kernel.registerCollector('plugin:collector', {});
    expect(kernel.unregisterCollector('plugin:collector')).toBe(true);
    expect(kernel.unregisterCollector('plugin:collector')).toBe(false);
  });
});
