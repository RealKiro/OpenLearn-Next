import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  processLmsMessage,
  registerManagedIframe,
  markManagedIframeLoaded,
  sendCommandToCourseware,
  clearManagedIframes,
} from '../lms-bridge';

/**
 * 迁移 086：宿主把课件侧自检与自身失败转成诊断事件。
 * 服务端只收白名单事件名（见 server/services/courseware-bridge-events.ts）。
 */

function createManagedIframe(coursewareUuid?: string): HTMLIFrameElement {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('data-lms-bridge', 'true');
  if (coursewareUuid) iframe.setAttribute('data-courseware-uuid', coursewareUuid);
  document.body.appendChild(iframe);
  return iframe;
}

function makeEvent(data: unknown, source: MessageEventSource | null): MessageEvent {
  return new MessageEvent('message', { data, source } as MessageEventInit);
}

function bridgeEventCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).includes('/api/courseware/bridge-events'))
    .map(([, init]) => JSON.parse(String((init as RequestInit)?.body ?? '{}')));
}

describe('lms-bridge diagnostics telemetry', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
    clearManagedIframes();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('课件侧 LMS_BRIDGE_EVENT 由宿主转发到诊断 API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    const iframe = createManagedIframe('cw-telemetry-1');
    registerManagedIframe(iframe);

    const result = await processLmsMessage(
      makeEvent(
        {
          type: 'LMS_BRIDGE_EVENT',
          eventType: 'ack_timeout',
          attempt_id: 'att-telemetry-1',
          uuid: 'cw-telemetry-1',
          errorCode: 'LMS_SUBMIT',
          detail: { action: 'submit' },
        },
        iframe.contentWindow,
      ),
    );

    expect(result.handled).toBe(true);
    const calls = bridgeEventCalls(fetchMock);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      eventType: 'ack_timeout',
      coursewareId: 'cw-telemetry-1',
      attemptId: 'att-telemetry-1',
      errorCode: 'LMS_SUBMIT',
    });
  });

  it('非白名单事件名不转发', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    const iframe = createManagedIframe('cw-telemetry-2');
    registerManagedIframe(iframe);

    await processLmsMessage(
      makeEvent({ type: 'LMS_BRIDGE_EVENT', eventType: 'answer_leak', attempt_id: 'att-t2' }, iframe.contentWindow),
    );
    expect(bridgeEventCalls(fetchMock)).toHaveLength(0);
  });

  it('未握手宽限期后按旧协议回落，legacy_fallback 每 iframe 只报一次', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    const iframe = createManagedIframe('cw-telemetry-legacy');
    registerManagedIframe(iframe);

    markManagedIframeLoaded(iframe);
    await vi.advanceTimersByTimeAsync(1000);
    markManagedIframeLoaded(iframe);
    await vi.advanceTimersByTimeAsync(1000);

    const calls = bridgeEventCalls(fetchMock).filter((body) => body.eventType === 'legacy_fallback');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ coursewareId: 'cw-telemetry-legacy', errorCode: 'no_ready' });
  });

  it('下行指令超时上报 host_command_timeout', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(new Response('{}', { status: 202 }));
    vi.stubGlobal('fetch', fetchMock);
    const iframe = createManagedIframe('cw-telemetry-timeout');
    registerManagedIframe(iframe);
    markManagedIframeLoaded(iframe);

    const pending = sendCommandToCourseware(iframe, 'timer:start', { seconds: 10 });
    await vi.advanceTimersByTimeAsync(6000);
    expect(await pending).toMatchObject({ ok: false, error: 'timeout' });

    const calls = bridgeEventCalls(fetchMock).filter((body) => body.eventType === 'host_command_timeout');
    expect(calls).toHaveLength(1);
    expect(calls[0].detail).toMatchObject({ event: 'timer:start' });
  });

  it('提交失败上报 submit_failed，409 额外上报 idempotency_conflict', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const target = String(url);
      if (target.includes('/adopt')) {
        return new Response(JSON.stringify({ attemptId: 'att-telemetry-submit' }), { status: 200 });
      }
      if (target.includes('/bridge-events')) return new Response('{}', { status: 202 });
      return new Response('idempotency_conflict', { status: 409 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const iframe = createManagedIframe('cw-telemetry-submit');
    registerManagedIframe(iframe);

    await processLmsMessage(
      makeEvent(
        { type: 'LMS_SUBMIT', attempt_id: 'att-telemetry-submit', payload: { score: 80 } },
        iframe.contentWindow,
      ),
    );

    const calls = bridgeEventCalls(fetchMock);
    expect(calls.map((body) => body.eventType)).toEqual(['submit_failed', 'idempotency_conflict']);
    expect(calls[0]).toMatchObject({ attemptId: 'att-telemetry-submit', errorCode: 'http_409' });
  });
});
