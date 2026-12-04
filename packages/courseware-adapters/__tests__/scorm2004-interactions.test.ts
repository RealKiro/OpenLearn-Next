// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SCORM2004_ADAPTER_SCRIPT } from '../scorm2004.js';

/**
 * SCORM 2004 适配器的逐题交互上报（Issue IL07DM · P3）。
 *
 * `cmi.interactions.N.*` 是 SCORM 2004 标准的作答明细来源。适配器把它翻译成平台统一的
 * `answer_detail` 事件（与 `packages/plugins/answer-detail-probe.ts` 同一契约），
 * 这样「协议课件」与「普通 HTML 课件」的逐题数据落到同一张表。
 *
 * 两个不能退让的点：
 *   1. 对错只认 `result` 的 `correct` / `incorrect`，其余一律 `null`（平台不猜判分）；
 *   2. 明细上报失败不得影响成绩链路（`LMS.submit` / `saveProgress`）。
 */

interface LmsStub {
  log: ReturnType<typeof vi.fn>;
  submit: ReturnType<typeof vi.fn>;
  saveProgress: ReturnType<typeof vi.fn>;
  finish: ReturnType<typeof vi.fn>;
}

interface ScormApi {
  Initialize: () => string;
  GetValue: (key: string) => string;
  SetValue: (key: string, value: string) => string;
  Commit: () => string;
  Terminate: () => string;
}

function bootstrap(): { api: ScormApi; lms: LmsStub } {
  const lms: LmsStub = {
    log: vi.fn(),
    submit: vi.fn(),
    saveProgress: vi.fn(),
    finish: vi.fn(),
  };
  (window as unknown as Record<string, unknown>).LMS = lms;
  delete (window as unknown as Record<string, unknown>).__LMS_SCORM2004_READY__;
  delete (window as unknown as Record<string, unknown>).__LMS_ADAPTER_MANAGED__;
  delete (window as unknown as Record<string, unknown>).API_1484_11;
  new Function(SCORM2004_ADAPTER_SCRIPT)();
  const api = (window as unknown as Record<string, unknown>).API_1484_11 as ScormApi;
  api.Initialize();
  return { api, lms };
}

function answerDetailCalls(lms: LmsStub): Array<{ collector: string; items: Array<Record<string, unknown>> }> {
  return lms.log.mock.calls
    .filter((call) => call[0] === 'answer_detail')
    .map((call) => call[1] as { collector: string; items: Array<Record<string, unknown>> });
}

describe('SCORM 2004 适配器：cmi.interactions → answer_detail', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    const w = window as unknown as Record<string, unknown>;
    delete w.LMS;
    delete w.API_1484_11;
    delete w.__LMS_SCORM2004_READY__;
    delete w.__LMS_ADAPTER_MANAGED__;
  });

  it('写入交互后立即上报（不等成绩终态），collector 标注为协议来源', () => {
    const { api, lms } = bootstrap();

    api.SetValue('cmi.interactions.0.id', 'q1');
    api.SetValue('cmi.interactions.0.type', 'choice');
    api.SetValue('cmi.interactions.0.learner_response', 'b');
    api.SetValue('cmi.interactions.0.result', 'correct');

    const calls = answerDetailCalls(lms);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[calls.length - 1].collector).toBe('protocol:scorm-2004');
    const item = calls[calls.length - 1].items[0];
    expect(item).toMatchObject({ qid: 'q1', kind: 'choice', response: 'b', isCorrect: true });
  });

  it('result 只认 correct / incorrect，其余一律 null（不猜判分）', () => {
    const { api, lms } = bootstrap();

    api.SetValue('cmi.interactions.0.id', 'q1');
    api.SetValue('cmi.interactions.0.result', 'incorrect');
    api.SetValue('cmi.interactions.1.id', 'q2');
    api.SetValue('cmi.interactions.1.result', 'neutral');
    api.SetValue('cmi.interactions.2.id', 'q3');
    // 不写 result
    api.SetValue('cmi.interactions.2.learner_response', 'x');

    const last = answerDetailCalls(lms).pop()!;
    const byQid = new Map(last.items.map((item) => [item.qid, item]));
    expect(byQid.get('q1')?.isCorrect).toBe(false);
    expect(byQid.get('q2')?.isCorrect).toBeNull();
    expect(byQid.get('q3')?.isCorrect).toBeNull();
  });

  it('description 作为题干上报', () => {
    const { api, lms } = bootstrap();
    api.SetValue('cmi.interactions.0.id', 'q1');
    api.SetValue('cmi.interactions.0.description', '二进制 1010 等于十进制多少？');

    const last = answerDetailCalls(lms).pop()!;
    expect(last.items[0].stem).toBe('二进制 1010 等于十进制多少？');
  });

  it('GetValue 能读回交互字段（SCORM 语义不破坏）', () => {
    const { api } = bootstrap();
    api.SetValue('cmi.interactions.0.id', 'q1');
    api.SetValue('cmi.interactions.0.learner_response', 'b');
    expect(api.GetValue('cmi.interactions.0.id')).toBe('q1');
    expect(api.GetValue('cmi.interactions.0.learner_response')).toBe('b');
  });

  it('明细内容未变时不重复上报（避免抖动刷屏）', () => {
    const { api, lms } = bootstrap();
    api.SetValue('cmi.interactions.0.id', 'q1');
    api.SetValue('cmi.interactions.0.result', 'correct');
    const countAfterFirst = answerDetailCalls(lms).length;

    // 同样的写入再来一次（课件常见：反复 Commit/SetValue 同一值）
    api.SetValue('cmi.interactions.0.result', 'correct');
    expect(answerDetailCalls(lms).length).toBe(countAfterFirst);
  });

  it('LMS.log 抛错不影响成绩链路（submit 仍然发生）', () => {
    const { api, lms } = bootstrap();
    lms.log.mockImplementation(() => {
      throw new Error('bridge down');
    });

    api.SetValue('cmi.interactions.0.id', 'q1');
    api.SetValue('cmi.score.raw', '88');
    api.SetValue('cmi.completion_status', 'completed');
    api.Commit();

    expect(lms.submit).toHaveBeenCalled();
    const payload = lms.submit.mock.calls[0][0] as Record<string, unknown>;
    expect(payload.score).toBe(88);
  });

  it('没有交互时不上报 answer_detail（普通课件零噪音）', () => {
    const { api, lms } = bootstrap();
    api.SetValue('cmi.score.raw', '50');
    api.Commit();
    expect(answerDetailCalls(lms)).toHaveLength(0);
  });
});
