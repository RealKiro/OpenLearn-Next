// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  ANSWER_DETAIL_FIELDS,
  ANSWER_DETAIL_PROBE_ID,
  ANSWER_DETAIL_PROBE_OWNER,
  ANSWER_DETAIL_PROBE_SCRIPT,
  ANSWER_DETAIL_SCHEMA,
} from '../answer-detail-probe.js';

/**
 * 平台原生逐题作答明细探针（Issue IL07DM）行为测试。
 *
 * 该脚本会被原样嵌进课件 HTML 的 `<script>` 标签，因此除行为正确外还必须保证
 * 「字面量安全」：不含反斜杠转义序列（历史上曾因模板字符串双重转义出过事故），
 * 也不含会提前闭合标签的 `</script` 文本。
 */

/** 探针在课件 iframe 里挂的全局量（测试只需读写这几个键）。 */
interface ProbeGlobal {
  LMS?: { log: (event: string, payload: unknown) => void };
  __LMS_STUDENT__?: { attempt_id: string };
  __LMS_ADAPTER_MANAGED__?: boolean;
  __LMS_ANSWER_PROBE_DISABLED__?: boolean;
  __LMS_ANSWER_DETAIL_PROBE_READY__?: boolean;
  __LMS_ANSWER_PROBE_HANDLES__?: Array<{ stop: () => void }>;
}

type ProbeItem = Record<string, unknown>;
interface ProbePayload {
  schema: string;
  collector: string;
  items: ProbeItem[];
}
interface ProbeCall {
  event: string;
  payload: ProbePayload;
}

/** 课件 window 上的探针全局量（jsdom 的 window 没有这些自定义属性声明）。 */
function globals(): ProbeGlobal {
  return window as unknown as ProbeGlobal;
}

function install(
  options: { withLms?: boolean; student?: boolean; disabled?: boolean; adapterManaged?: boolean } = {},
): ProbeCall[] {
  const calls: ProbeCall[] = [];
  const g = globals();
  g.__LMS_ANSWER_DETAIL_PROBE_READY__ = false;
  delete g.__LMS_ANSWER_PROBE_DISABLED__;
  if (options.disabled) g.__LMS_ANSWER_PROBE_DISABLED__ = true;
  delete g.__LMS_ADAPTER_MANAGED__;
  if (options.adapterManaged) g.__LMS_ADAPTER_MANAGED__ = true;
  delete g.LMS;
  if (options.withLms !== false) {
    g.LMS = {
      log: (event: string, payload: unknown) => calls.push({ event, payload: payload as ProbePayload }),
    };
  }
  delete g.__LMS_STUDENT__;
  if (options.student !== false) g.__LMS_STUDENT__ = { attempt_id: 'att_test' };
  new Function(ANSWER_DETAIL_PROBE_SCRIPT)();
  return calls;
}

function fire(el: Element, type = 'change') {
  el.dispatchEvent(new Event(type, { bubbles: true }));
}

describe('平台原生逐题作答明细探针', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
  });

  afterEach(() => {
    // 显式停掉此前各用例遗留的探针（脚本暴露 __LMS_ANSWER_PROBE_HANDLES__ 停靠口），用例互不干扰
    const g = globals();
    for (const handle of g.__LMS_ANSWER_PROBE_HANDLES__ ?? []) {
      try {
        handle.stop();
      } catch {
        /* noop */
      }
    }
    delete g.__LMS_ANSWER_PROBE_HANDLES__;
    g.__LMS_ANSWER_PROBE_DISABLED__ = true;
    vi.clearAllTimers();
    vi.useRealTimers();
    document.body.innerHTML = '';
    delete g.LMS;
    delete g.__LMS_STUDENT__;
    delete g.__LMS_ADAPTER_MANAGED__;
  });

  it('字面量安全：不含反斜杠转义序列，也不含提前闭合标签的文本', () => {
    expect(ANSWER_DETAIL_PROBE_SCRIPT.includes('\\')).toBe(false);
    expect(ANSWER_DETAIL_PROBE_SCRIPT.includes('</' + 'script')).toBe(false);
  });

  it('单选：按 name 分组，记录选中值、题号与题干，并以 answer_detail 事件上报', () => {
    document.body.innerHTML = `
      <fieldset data-lms-question data-lms-stem="二进制 1010 等于十进制多少？">
        <label><input type="radio" name="q1" value="A" />8</label>
        <label><input type="radio" name="q1" value="B" />10</label>
      </fieldset>`;
    const calls = install();
    const radios = document.querySelectorAll<HTMLInputElement>('input[name="q1"]');
    radios[1].checked = true;
    fire(radios[1]);

    vi.advanceTimersByTime(1000);

    expect(calls).toHaveLength(1);
    expect(calls[0].event).toBe('answer_detail');
    expect(calls[0].payload.schema).toBe(ANSWER_DETAIL_SCHEMA);
    expect(calls[0].payload.collector).toBe(`${ANSWER_DETAIL_PROBE_OWNER}:${ANSWER_DETAIL_PROBE_ID}`);
    const item = calls[0].payload.items[0];
    expect(item[ANSWER_DETAIL_FIELDS.qid]).toBe('q1');
    expect(item[ANSWER_DETAIL_FIELDS.response]).toBe('B');
    expect(item[ANSWER_DETAIL_FIELDS.kind]).toBe('single');
    expect(item[ANSWER_DETAIL_FIELDS.stem]).toBe('二进制 1010 等于十进制多少？');
    // 课件没有标注对错 → 平台不猜，必须为 null
    expect(item[ANSWER_DETAIL_FIELDS.isCorrect]).toBeNull();
  });

  it('多选：response 为该题所有选中值，改答次数被累计', () => {
    document.body.innerHTML = `
      <div class="question"><h3>选出所有偶数</h3>
        <input type="checkbox" name="q2" value="1" />
        <input type="checkbox" name="q2" value="2" />
      </div>`;
    const calls = install();
    const boxes = document.querySelectorAll<HTMLInputElement>('input[name="q2"]');
    boxes[1].checked = true;
    fire(boxes[1]);
    vi.advanceTimersByTime(1000);
    boxes[0].checked = true;
    fire(boxes[0]);
    vi.advanceTimersByTime(1000);

    const last = calls[calls.length - 1].payload.items[0];
    expect(last[ANSWER_DETAIL_FIELDS.kind]).toBe('multiple');
    // 顺序按 DOM 原始顺序（而非点击顺序），保证同一份选择题的报告可比
    expect(last[ANSWER_DETAIL_FIELDS.response]).toEqual(['1', '2']);
    expect(last[ANSWER_DETAIL_FIELDS.changes]).toBe(2);
  });

  it('课件标注了正确答案时给出 isCorrect；选错为 false', () => {
    document.body.innerHTML = `
      <fieldset data-lms-qid="q3" data-lms-stem="1KB 等于多少字节">
        <label><input type="radio" name="q3" value="A" data-lms-correct="false" />1000</label>
        <label><input type="radio" name="q3" value="B" data-lms-correct="true" />1024</label>
      </fieldset>`;
    const calls = install();
    const radios = document.querySelectorAll<HTMLInputElement>('input[name="q3"]');
    radios[0].checked = true;
    fire(radios[0]);
    vi.advanceTimersByTime(1000);

    expect(calls[0].payload.items[0][ANSWER_DETAIL_FIELDS.isCorrect]).toBe(false);
  });

  it('载荷不含成绩/评语词表里的键（防止被成绩管道吸走）', () => {
    document.body.innerHTML = `<fieldset data-lms-qid="q4"><input type="text" name="q4" /></fieldset>`;
    const calls = install();
    const input = document.querySelector<HTMLInputElement>('input[name="q4"]')!;
    input.value = 'hello';
    fire(input);
    vi.advanceTimersByTime(1000);

    const forbidden = [
      'score',
      'points',
      'point',
      'grade',
      'mark',
      'correct',
      'comment',
      'feedback',
      'text',
      'note',
      'completion',
      'progress',
    ];
    const serialized = JSON.stringify(calls[0].payload).toLowerCase();
    for (const key of forbidden) {
      // 只断言「键名」不出现，题干文本可能天然包含这些英文词，故按 `"key":` 形态判断。
      expect(serialized.includes(`"${key}":`), `载荷不应含键 ${key}`).toBe(false);
    }
  });

  it('没有 attempt_id 时不上报（避免产生孤儿明细）', () => {
    document.body.innerHTML = `<fieldset data-lms-qid="q5"><input type="text" name="q5" /></fieldset>`;
    const calls = install({ student: false });
    const input = document.querySelector<HTMLInputElement>('input[name="q5"]')!;
    input.value = 'x';
    fire(input);
    vi.advanceTimersByTime(1000);

    expect(calls).toHaveLength(0);
  });

  it('__LMS_ANSWER_PROBE_DISABLED__ 为 true 时不挂监听、不上报', () => {
    document.body.innerHTML = `<fieldset data-lms-qid="q6"><input type="text" name="q6" /></fieldset>`;
    const calls = install({ disabled: true });
    const input = document.querySelector<HTMLInputElement>('input[name="q6"]')!;
    input.value = 'x';
    fire(input);
    vi.advanceTimersByTime(1000);

    expect(calls).toHaveLength(0);
  });

  it('协议适配器接管时让位（不重复采集）', () => {
    document.body.innerHTML = `<fieldset data-lms-qid="q7"><input type="text" name="q7" /></fieldset>`;
    const calls = install({ adapterManaged: true });
    const input = document.querySelector<HTMLInputElement>('input[name="q7"]')!;
    input.value = 'x';
    fire(input);
    vi.advanceTimersByTime(1000);

    expect(calls).toHaveLength(0);
  });

  it('重复注入是幂等的（同一个 iframe 只装一次）', () => {
    document.body.innerHTML = `<fieldset data-lms-qid="q8"><input type="text" name="q8" /></fieldset>`;
    const calls = install();
    new Function(ANSWER_DETAIL_PROBE_SCRIPT)();
    const input = document.querySelector<HTMLInputElement>('input[name="q8"]')!;
    input.value = 'x';
    fire(input);
    vi.advanceTimersByTime(1000);

    expect(calls).toHaveLength(1);
    expect(globals().__LMS_ANSWER_PROBE_HANDLES__ ?? []).toHaveLength(1);
  });
});
