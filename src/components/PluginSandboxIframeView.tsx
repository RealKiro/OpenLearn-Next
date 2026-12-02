import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { AlertCircle, ChevronUp, Loader2 } from 'lucide-react';
import { PLUGIN_VIEW_CHANNEL } from '../plugin-host/sandbox-frame';
import { useAppStore, appStore } from '../store/appStore';
import { useThemeStore } from '../store/themeStore';

export interface PluginSandboxIframeViewProps {
  pluginId: string;
  view: string;
  label?: string;
  slot?: string;
  lessonId?: string | null;
  classId?: string | null;
  /**
   * 当前视图的使用者身份（学生端槽位才有）。
   * 沙箱 iframe 无法访问宿主会话，插件只能通过该字段拿到「我是谁」，
   * 用于在共享数据（如便签、投票）中标注作者。
   */
  studentId?: string | null;
  studentName?: string | null;
  /**
   * 槽位上下文快照（JSON 安全子集）。
   *
   * 远程 view 插件此前只能拿到 lessonId/classId/studentId；测评类槽位需要
   * assessmentId / attemptId / itemId 等标识才能取数。这里只接收**数据**：
   * 函数、超深对象、超大 payload 会被剥离，且总大小限制 16KB。
   */
  sandboxContext?: Record<string, unknown> | null;
  /**
   * 上下文 JSON 体积上限（字节）。默认 16KB —— 页面级槽位足够；学案这类
   * 携带整篇活动内容的槽位需要放宽，否则整个 context 会被丢弃。
   */
  maxContextBytes?: number;
  /**
   * 题型 UI 状态（可选）。存在时随 init 下发，并在变化时推送 `question.update`。
   * 只有题型包装组件会传，普通 view 槽位保持 undefined。
   */
  question?: QuestionSandboxState | null;
  /**
   * 宿主侧扩展调用入口。只接收 `question.*` 前缀的 op，避免绕过 api/storage 白名单。
   */
  onHostCall?: (call: { op: string; args: unknown[] }) => PluginHostCallResult | Promise<PluginHostCallResult>;
  className?: string;
  onResize?: (height: number) => void;
  /**
   * 容器布局语义。
   * - `panel`（默认）：占满父容器，用于 `teacher.tab` / `teacher.panel` / `student.view` 等页面级槽位。
   * - `floating`：固定定位的小浮层，**不参与父级 flex 布局**，用于 `student.classroom.overlay`
   *   这类「浮在课堂视图之上」的槽位。
   *
   * 背景：父级 `App.tsx` 是 `flex h-screen` 横向容器，若把带 `w-full h-full` 的块级视图
   * 直接插进去，它会成为 flex item 并占满整行宽，把 `flex-1` 的主内容（白板）挤成 0 宽。
   */
  variant?: PluginViewVariant;
  style?: React.CSSProperties;
  /**
   * 全班专注锁定（只读跟随）期间为 true。
   *
   * iframe 始终保持挂载（插件内未提交的状态不丢），但必须不可操作：
   * - `panel` 槽位：视图留在原地，覆盖一层拦截罩并禁用指针/键盘事件；
   * - `floating` 槽位：整体下滑收起，原位只留一个「已收起」提示图标。
   *
   * 否则学生会继续点得动浮层里的便签输入框、抢答球等组件 ——
   * 锁定只锁了白板，`student.classroom.overlay` 这类浮层完全不受影响。
   */
  locked?: boolean;
  /** LearningSurface 宿主：当前 Surface 与渲染器。 */
  surfaceId?: string;
  surfaceRendererId?: string;
  /** 恢复进度时下发给插件的 state_json（JSON 字符串，用于稳定依赖）。 */
  surfaceStateJson?: string;
  /** 插件上报的 surface 事件（已做来源 / 体积 / 形状校验）。 */
  onSurfaceEvent?: (event: {
    event: 'ready' | 'progress' | 'submit' | 'finish' | 'error';
    payload: Record<string, unknown>;
  }) => void;
}

export type PluginViewVariant = 'panel' | 'floating';

/** 题型沙箱视图的宿主状态（editor / answer / review 三种角色）。 */
export interface QuestionSandboxState {
  type: string;
  role: 'editor' | 'answer' | 'review';
  config: Record<string, unknown>;
  /** 仅 editor / review 可见；answer 角色会被宿主剥离。 */
  answerKey?: unknown;
  /** answer / review 角色：学生作答值。 */
  value?: unknown;
  score?: number | null;
  isCorrect?: boolean | null;
  feedback?: string | null;
  readOnly?: boolean;
}

export interface PluginHostCallResult {
  handled: boolean;
  value?: unknown;
  error?: string;
}

/**
 * 剥离 answer 角色的标准答案。
 *
 * 即使调用方误传，answer iframe 也永远拿不到 answerKey —— 这是题型通道的硬边界。
 */
export function sanitizeQuestionState(question: QuestionSandboxState | null | undefined): QuestionSandboxState | null {
  if (!question) return null;
  if (question.role !== 'answer') return question;
  const { answerKey: _answerKey, ...rest } = question;
  return rest;
}

/**
 * 把槽位上下文收敛为 JSON 安全子集：剥函数、限深度/数组长度、限制 16KB。
 *
 * 目的不是「信任插件」，而是避免把 React 回调或整张统计表塞进 postMessage。
 */
export function sanitizeSandboxContext(raw: unknown, maxBytes: number = 16 * 1024): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const walk = (value: unknown, depth: number): unknown => {
    if (depth > 4) return undefined;
    if (value === null) return null;
    const type = typeof value;
    if (type === 'string' || type === 'number' || type === 'boolean') return value;
    if (type === 'function' || type === 'undefined' || type === 'symbol' || type === 'bigint') return undefined;
    if (Array.isArray(value)) {
      return value
        .slice(0, 50)
        .map((item) => walk(item, depth + 1))
        .filter((item) => item !== undefined);
    }
    if (type === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value as Record<string, unknown>)) {
        const next = walk((value as Record<string, unknown>)[key], depth + 1);
        if (next !== undefined) out[key] = next;
      }
      return out;
    }
    return undefined;
  };
  try {
    const clean = walk(raw, 0);
    if (!clean || typeof clean !== 'object' || Array.isArray(clean)) return null;
    if (JSON.stringify(clean).length > maxBytes) return null;
    return clean as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * 校验并净化插件自定义页面路径，防止跨目录遍历或协议注入。
 */
export function sanitizeViewPath(rawView: string): string | null {
  if (typeof rawView !== 'string' || !rawView.trim()) return null;
  const trimmed = rawView.trim();
  if (
    trimmed.includes('://') ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('\\') ||
    trimmed.includes('..') ||
    /^(javascript|data|blob):/i.test(trimmed)
  ) {
    return null;
  }
  return trimmed.replace(/^\/+/, '');
}

/**
 * 插件可视化沙箱容器组件 (Dual-Track UI Architecture Phase 1)
 *
 * 在严格沙箱 iframe（无 allow-same-origin）中呈现第三方插件贡献的 HTML/JS 页面，
 * 并通过 postMessage 桥（'ol-plugin-view'）提供上下文同步、RPC 与命令调用能力。
 */
export function PluginSandboxIframeView({
  pluginId,
  view,
  label,
  slot,
  lessonId: propLessonId,
  classId: propClassId,
  studentId,
  studentName,
  sandboxContext,
  maxContextBytes,
  question,
  onHostCall,
  className,
  onResize,
  variant = 'panel',
  style,
  locked = false,
  surfaceId,
  surfaceRendererId,
  surfaceStateJson,
  onSurfaceEvent,
}: PluginSandboxIframeViewProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [iframeHeight, setIframeHeight] = useState<number | null>(null);
  const surfaceRef = useRef({ surfaceId, surfaceRendererId, surfaceStateJson });
  surfaceRef.current = { surfaceId, surfaceRendererId, surfaceStateJson };
  const onSurfaceEventRef = useRef(onSurfaceEvent);
  onSurfaceEventRef.current = onSurfaceEvent;
  // 题型回写 handler 每次渲染都会变；用 ref 保持 message 监听稳定，避免反复解绑/绑定。
  const onHostCallRef = useRef(onHostCall);
  onHostCallRef.current = onHostCall;

  const lang = useAppStore((s) => s.lang);
  const storeLessonId = useAppStore((s) => s.selectedLesson);
  const storeClassId = useAppStore((s) => s.liveClassSelectedClassId);
  const theme = useThemeStore((s) => s.previewState?.themeId || s.theme);
  const resolvedColorScheme = useThemeStore((s) => s.resolvedColorScheme);
  const appearanceOverrides = useThemeStore((s) => s.appearanceOverrides);
  const activeBundle = useThemeStore((s) => s.activeBundle);
  const getUnifiedPluginThemePayload = useThemeStore((s) => s.getUnifiedPluginThemePayload);

  const lessonId = propLessonId !== undefined ? propLessonId : storeLessonId;
  const classId = propClassId !== undefined ? propClassId : storeClassId;

  // 槽位上下文：只在内容真正变化时重新序列化，避免每次渲染都深拷贝。
  const contextKey = JSON.stringify(sandboxContext ?? null);
  const safeSandboxContext = useMemo(
    () => sanitizeSandboxContext(sandboxContext, maxContextBytes),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- contextKey 是 sandboxContext 的稳定指纹
    [contextKey, maxContextBytes],
  );

  const cleanView = sanitizeViewPath(view);

  const safeQuestion = useMemo(
    () => sanitizeQuestionState(question),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- questionKey 是 question 的稳定指纹
    [question ? JSON.stringify(question) : null],
  );

  const postInit = useCallback(() => {
    const iframe = iframeRef.current;
    if (!iframe || !iframe.contentWindow) return;
    const themeMeta = getUnifiedPluginThemePayload();
    iframe.contentWindow.postMessage(
      {
        channel: PLUGIN_VIEW_CHANNEL,
        type: 'init',
        payload: {
          pluginId,
          slot,
          lessonId,
          classId,
          studentId: studentId ?? null,
          studentName: studentName ?? null,
          context: safeSandboxContext,
          question: safeQuestion,
          lang,
          theme,
          themeMeta,
          surface: surfaceRef.current.surfaceId
            ? {
                surfaceId: surfaceRef.current.surfaceId,
                rendererId: surfaceRef.current.surfaceRendererId ?? null,
                state: surfaceRef.current.surfaceStateJson
                  ? (() => {
                      try {
                        return JSON.parse(surfaceRef.current.surfaceStateJson as string);
                      } catch {
                        return null;
                      }
                    })()
                  : null,
              }
            : null,
        },
      },
      '*',
    );
  }, [
    pluginId,
    slot,
    lessonId,
    classId,
    studentId,
    studentName,
    safeSandboxContext,
    safeQuestion,
    lang,
    theme,
    resolvedColorScheme,
    appearanceOverrides,
    activeBundle,
    getUnifiedPluginThemePayload,
  ]);

  // 处理 iframe 内部发送来的消息与 RPC 调度
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      const iframe = iframeRef.current;
      if (!iframe || !event.source || event.source !== iframe.contentWindow) return;
      const data = event.data;
      if (!data || data.channel !== PLUGIN_VIEW_CHANNEL) return;

      if (data.type === 'ready') {
        setIsLoaded(true);
        postInit();
        return;
      }

      if (data.type === 'resize' && typeof data.height === 'number' && data.height > 0) {
        setIframeHeight(data.height);
        onResize?.(data.height);
        return;
      }

      // LearningSurface 渲染器事件：只接受协议声明的五种事件，payload 必须是对象且 ≤ 64KB。
      if (data.type === 'surface-event') {
        const eventName = data.event;
        if (
          eventName !== 'ready' &&
          eventName !== 'progress' &&
          eventName !== 'submit' &&
          eventName !== 'finish' &&
          eventName !== 'error'
        ) {
          return;
        }
        const payload = data.payload;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;
        try {
          if (JSON.stringify(payload).length > 64 * 1024) return;
        } catch {
          return;
        }
        onSurfaceEventRef.current?.({ event: eventName, payload: payload as Record<string, unknown> });
        return;
      }

      if (data.type === 'call' && data.callId && data.op) {
        const { callId, op, args = [] } = data;
        /**
         * 失败回包除 message 外还要带上 HTTP 状态码与业务错误码。
         * 桥脚本（PLUGIN_VIEW_BRIDGE_JS）会把它们挂到 reject 的 Error 上，
         * 插件才能区分未注册命令（404）、权限不足（403）与参数校验失败（400）。
         */
        const reply = (ok: boolean, value?: unknown, error?: string, meta?: { status?: number; code?: string }) => {
          const message: Record<string, unknown> = {
            channel: PLUGIN_VIEW_CHANNEL,
            type: 'reply',
            callId,
            ok,
            value,
            error,
          };
          if (!ok) {
            if (typeof meta?.status === 'number') message.status = meta.status;
            if (typeof meta?.code === 'string' && meta.code) message.code = meta.code;
          }
          iframe.contentWindow?.postMessage(message, '*');
        };

        try {
          if (op.startsWith('question.')) {
            // 题型通道只走宿主显式提供的 handler；未提供时按不支持处理，
            // 不能落到下面的通用白名单。
            if (!onHostCallRef.current) {
              reply(false, undefined, `Unsupported op "${op}"`);
            } else {
              const result = await onHostCallRef.current({ op, args });
              if (!result.handled) {
                reply(false, undefined, `Unsupported op "${op}"`);
              } else if (result.error) {
                reply(false, undefined, result.error);
              } else {
                reply(true, result.value ?? true);
              }
            }
          } else if (op === 'ui.toast') {
            const message = String(args[0] ?? '');
            const rawType = args[1];
            const type = rawType === 'success' || rawType === 'warning' || rawType === 'error' ? rawType : 'info';
            appStore.getState().addToast({
              id: Math.random().toString(16).slice(2),
              title: label || pluginId,
              message,
              type,
            });
            reply(true, true);
          } else if (op === 'command.invoke') {
            const commandType = String(args[0] ?? '');
            const payload = args[1];
            const res = await fetch(`/api/plugins/${encodeURIComponent(pluginId)}/sandbox-command`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({ type: commandType, payload }),
            });
            const json = (await res.json().catch(() => ({}))) as {
              success?: boolean;
              result?: unknown;
              error?: string;
              code?: string;
            };
            if (!res.ok || json.success === false) {
              reply(false, undefined, json.error || `Command failed with HTTP ${res.status}`, {
                status: res.status,
                code: json.code,
              });
            } else {
              reply(true, json.result);
            }
          } else if (op === 'api.get' || op === 'api.post' || op === 'api.del') {
            const subpath = String(args[0] ?? '').replace(/^\/+/, '');
            const url = subpath.startsWith('api/plugins/')
              ? `/${subpath}`
              : `/api/plugins/${encodeURIComponent(pluginId)}/${subpath}`;
            const method = op === 'api.get' ? 'GET' : op === 'api.post' ? 'POST' : 'DELETE';
            const res = await fetch(url, {
              method,
              headers: op === 'api.post' ? { 'Content-Type': 'application/json' } : undefined,
              credentials: 'include',
              body: op === 'api.post' ? JSON.stringify(args[1]) : undefined,
            });
            let json: unknown;
            try {
              json = await res.json();
            } catch {
              json = await res.text();
            }
            if (!res.ok) {
              const errDetail =
                typeof json === 'object' && json !== null && 'error' in json
                  ? String((json as Record<string, unknown>).error)
                  : `Request failed with HTTP ${res.status}`;
              reply(false, undefined, errDetail);
            } else {
              reply(true, json);
            }
          } else if (op === 'storage.get') {
            const key = `ol_pv_${pluginId}_${String(args[0] ?? '')}`;
            const val = localStorage.getItem(key);
            let parsed = val;
            try {
              parsed = JSON.parse(val ?? '');
            } catch {}
            reply(true, parsed ?? val);
          } else if (op === 'storage.set') {
            const key = `ol_pv_${pluginId}_${String(args[0] ?? '')}`;
            const val = typeof args[1] === 'string' ? args[1] : JSON.stringify(args[1] ?? null);
            localStorage.setItem(key, val);
            reply(true, true);
          } else if (op === 'storage.delete') {
            const key = `ol_pv_${pluginId}_${String(args[0] ?? '')}`;
            localStorage.removeItem(key);
            reply(true, true);
          } else {
            reply(false, undefined, `Unsupported op "${op}"`);
          }
        } catch (err: unknown) {
          const errMsg = err instanceof Error ? err.message : String(err);
          reply(false, undefined, errMsg);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [pluginId, label, onResize, postInit]);

  // 当宿主上下文属性（课堂/班级/语言/主题）变动时同步至 iframe
  useEffect(() => {
    if (!isLoaded || !iframeRef.current?.contentWindow) return;
    const themeMeta = getUnifiedPluginThemePayload();
    iframeRef.current.contentWindow.postMessage(
      {
        channel: PLUGIN_VIEW_CHANNEL,
        type: 'context-update',
        payload: {
          lessonId,
          classId,
          studentId: studentId ?? null,
          studentName: studentName ?? null,
          context: safeSandboxContext,
          lang,
          theme,
          themeMeta,
        },
      },
      '*',
    );
  }, [
    lessonId,
    classId,
    studentId,
    studentName,
    safeSandboxContext,
    lang,
    theme,
    resolvedColorScheme,
    appearanceOverrides,
    activeBundle,
    getUnifiedPluginThemePayload,
    isLoaded,
  ]);

  // 题型状态变化时推送给已加载的 iframe（init 只发一次，后续靠这里同步）。
  const questionKey = question ? JSON.stringify(question) : null;
  useEffect(() => {
    if (!isLoaded || !questionKey || !iframeRef.current?.contentWindow) return;
    if (questionKey.length > 64 * 1024) {
      console.warn('[PluginSandboxIframeView] question payload exceeds 64KB, update dropped.');
      return;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(questionKey);
    } catch {
      return;
    }
    iframeRef.current.contentWindow.postMessage(
      {
        channel: PLUGIN_VIEW_CHANNEL,
        type: 'question.update',
        payload: sanitizeQuestionState(payload as QuestionSandboxState),
      },
      '*',
    );
  }, [isLoaded, questionKey]);

  // LearningSurface：attempt.state_json 变化时下发 state.patch 供插件恢复进度。
  useEffect(() => {
    if (!isLoaded || !surfaceId || !iframeRef.current?.contentWindow) return;
    let payload: unknown = {};
    if (surfaceStateJson) {
      try {
        payload = JSON.parse(surfaceStateJson);
      } catch {
        payload = {};
      }
    }
    iframeRef.current.contentWindow.postMessage({ channel: PLUGIN_VIEW_CHANNEL, type: 'state.patch', payload }, '*');
  }, [isLoaded, surfaceId, surfaceStateJson]);

  if (!cleanView) {
    return (
      <div className="flex flex-col items-center justify-center p-6 text-center text-red-600 bg-red-50/50 rounded-xl border border-red-200 m-4">
        <AlertCircle size={32} className="mb-2 text-red-500" />
        <p className="text-sm font-semibold">{lang === 'zh' ? '非法的插件视图路径' : 'Invalid Plugin View Path'}</p>
        <p className="text-xs text-red-400 mt-1 font-mono">{view || '(empty)'}</p>
      </div>
    );
  }

  const srcUrl = `/plugins/${encodeURIComponent(pluginId)}/${cleanView}`;

  // panel：铺满父容器（页面级槽位）；floating：固定小浮层，不占父级布局。
  const isFloating = variant === 'floating';
  // 浮层型槽位（如 student.classroom.overlay）锁定后整体下滑收起，
  // 原位只留一个「已收起」的展开图标；页面级 panel 槽位仍用拦截罩。
  const collapsed = locked && isFloating;
  const containerClassName = isFloating
    ? `fixed bottom-6 left-6 z-40 flex w-[300px] max-w-[calc(100vw-1.5rem)] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl transition-transform duration-300 ease-out dark:border-slate-700 dark:bg-slate-900 ${className || ''}`
    : `relative w-full h-full flex flex-col min-h-0 bg-white dark:bg-slate-900 ${className || ''}`;
  const containerStyle: React.CSSProperties = {
    ...(style || {}),
    ...(isFloating ? { height: `${iframeHeight ?? 180}px` } : iframeHeight ? { minHeight: `${iframeHeight}px` } : {}),
    ...(collapsed ? { transform: 'translateY(calc(100% + 1.5rem))' } : {}),
  };

  return (
    <>
      <div
        className={`${containerClassName}${collapsed ? ' pointer-events-none' : ''}`}
        style={containerStyle}
        data-plugin-view-variant={variant}
        data-plugin-view-locked={locked ? 'true' : undefined}
        data-plugin-view-collapsed={collapsed ? 'true' : undefined}
        aria-hidden={collapsed ? true : undefined}
      >
        {!isLoaded && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-slate-50/80 dark:bg-slate-900/80 backdrop-blur-2xs transition-opacity duration-200">
            <Loader2 size={24} className="animate-spin text-indigo-500 mb-2" />
            <span className="text-xs font-medium text-slate-500">
              {lang === 'zh' ? '正在加载插件视图...' : 'Loading plugin view...'}
            </span>
          </div>
        )}
        <iframe
          ref={iframeRef}
          src={srcUrl}
          title={label || `${pluginId} view`}
          sandbox="allow-scripts allow-forms allow-downloads"
          referrerPolicy="no-referrer"
          onLoad={() => {
            setIsLoaded(true);
            postInit();
          }}
          // 锁定时连键盘焦点也挡掉：pointer-events 只拦鼠标/触摸
          inert={locked ? true : undefined}
          className={`w-full flex-1 border-none transition-opacity duration-200 ${
            isLoaded ? 'opacity-100' : 'opacity-0'
          }${locked ? ' pointer-events-none' : ''}`}
        />
        {/* 专注锁定拦截罩：仅页面级 panel 槽位使用（浮层型已整体收起） */}
        {locked && !isFloating && (
          <div
            data-testid="plugin-view-lock-cover"
            className="absolute inset-0 z-20 flex items-center justify-center bg-slate-900/15 backdrop-blur-[1px] cursor-not-allowed select-none"
            title={
              lang === 'zh'
                ? '老师已开启全班专注锁定，当前为只读跟随'
                : 'Classroom focus lock is on — read-only follow mode'
            }
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
            }}
            onPointerDown={(e) => {
              e.stopPropagation();
              e.preventDefault();
            }}
          >
            <span className="px-2 py-1 rounded-full bg-slate-900/70 text-white text-[10px] font-bold tracking-wide">
              🔒 {lang === 'zh' ? '专注锁定中' : 'Focus locked'}
            </span>
          </div>
        )}
      </div>

      {/* 收起后的原位提示：点击只解释「为什么收起了」，不会打开浮层 */}
      {collapsed && (
        <button
          type="button"
          data-testid="plugin-view-lock-collapsed"
          aria-expanded={false}
          aria-label={
            lang === 'zh'
              ? `${label || pluginId} 已收起：老师已开启全班专注锁定`
              : `${label || pluginId} collapsed: classroom focus lock is on`
          }
          title={
            lang === 'zh'
              ? '老师已开启全班专注锁定，互动浮层已收起'
              : 'Classroom focus lock is on — the floating panel is collapsed'
          }
          className="fixed bottom-6 left-6 z-40 flex items-center gap-1 rounded-full border border-slate-300 bg-white/95 px-2.5 py-1.5 text-slate-500 shadow-lg backdrop-blur-xs transition-colors hover:text-slate-700 dark:border-slate-600 dark:bg-slate-800/95 dark:text-slate-300"
          style={style}
          onClick={() =>
            appStore.getState().addToast({
              id: Math.random().toString(16).slice(2),
              title: label || pluginId,
              message:
                lang === 'zh'
                  ? '老师已开启全班专注锁定，互动浮层暂时收起，解锁后自动恢复。'
                  : 'Classroom focus lock is on — the floating panel is collapsed and will return after unlock.',
              type: 'info',
            })
          }
        >
          <ChevronUp size={14} />
          <span className="text-[10px] font-bold">🔒</span>
        </button>
      )}
    </>
  );
}

export default PluginSandboxIframeView;
