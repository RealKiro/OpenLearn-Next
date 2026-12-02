(function () {
  // Mock document.cookie to prevent SecurityError in sandboxed iframes lacking 'allow-same-origin'
  try {
    Object.defineProperty(document, 'cookie', {
      get: function () {
        return '';
      },
      set: function (val) {},
      configurable: true,
    });
  } catch (e) {
    try {
      Object.defineProperty(Document.prototype, 'cookie', {
        get: function () {
          return '';
        },
        set: function (val) {},
        configurable: true,
      });
    } catch (err) {}
  }

  // ── P0-2: 出站消息的宿主 origin 守卫 ──
  //   平台自身的出站消息（LMS.submit / saveProgress / finish / log / getProgress 与
  //   fetch/XHR/axios/beacon/form 遥测）必须定向到宿主 origin，绝不能广播到 "*"。
  //   __LMS_HOST_ORIGIN__ 由服务端按请求 Host 注入（/runtime、/api/resources、/bridge.js）。
  //   若该值缺失/为空（反代剥掉 Host 头、curl 直连等边缘情况），默认**拒绝发送**，
  //   避免学生作答、Hook 遥测明文外泄给同网段任意监听者，或让攻击者 iframe 伪装宿主收分。
  //   仅在显式设置 window.__LMS_ENFORCE_ORIGIN__ === false 时才回退旧的 "*" 广播
  //   （受控环境专用，生产不应开启）。
  function __lmsHostOrigin() {
    var v = window.__LMS_HOST_ORIGIN__;
    if (typeof v === 'string' && v && v !== 'null') return v;
    if (window.__LMS_ENFORCE_ORIGIN__ !== false) {
      throw new Error(
        '[LMS bridge] __LMS_HOST_ORIGIN__ missing; refusing to broadcast to "*". ' +
          'Set window.__LMS_ENFORCE_ORIGIN__ = false to override.',
      );
    }
    return '*';
  }

  /**
   * 诊断上报（迁移 086）：沙箱内没有会话，不能直接调服务端 API，转发给宿主。
   * 宿主只接受白名单事件名，且**不会**把 detail 里的作答内容落库。
   */
  function __lmsReportBridgeEvent(eventType, errorCode, detail) {
    try {
      window.parent.postMessage(
        {
          type: 'LMS_BRIDGE_EVENT',
          eventType: eventType,
          errorCode: errorCode || '',
          detail: detail || null,
          attempt_id: window.__LMS_STUDENT__?.attempt_id,
          uuid: window.__LMS_COURSEWARE__?.uuid,
        },
        __lmsHostOrigin(),
      );
    } catch (e) {}
  }

  // ── Helper: create a safe postMessage wrapper that normalises 'null' → '*' ──
  function __makeSafePostMessage(realTarget, label) {
    return function (message, targetOrigin, transfer) {
      try {
        if (message && typeof message === 'object') {
          if (!message.attempt_id && window.__LMS_STUDENT__?.attempt_id) {
            message.attempt_id = window.__LMS_STUDENT__.attempt_id;
          }
          if (!message.uuid && window.__LMS_COURSEWARE__?.uuid) {
            message.uuid = window.__LMS_COURSEWARE__.uuid;
          }
        }
      } catch (e) {}

      var origin = targetOrigin;
      if (origin === 'null' || origin === null || origin === undefined) {
        console.warn('[LMS Bridge Notice] Normalized invalid targetOrigin "' + origin + '" to "*" for ' + label);
        origin = '*';
      }
      try {
        return realTarget.postMessage.call(realTarget, message, origin, transfer);
      } catch (err) {
        if (err.name === 'SyntaxError' && origin !== '*') {
          console.warn('[LMS Bridge Notice] Recovered SyntaxError on ' + label + ', fallback to "*"', err);
          return realTarget.postMessage.call(realTarget, message, '*', transfer);
        }
        throw err;
      }
    };
  }

  // ── Helper: create a Proxy wrapper around a cross-origin WindowProxy ──
  //    This is necessary because sandboxed iframes (without allow-same-origin)
  //    cannot set properties on cross-origin WindowProxy objects.
  //    We use Object.defineProperty to shadow window.parent / window.top
  //    with a Proxy that intercepts the .postMessage() call.
  function __proxyWindow(realRef, propName) {
    try {
      var safePost = __makeSafePostMessage(realRef, propName + '.postMessage');
      var proxyObj = new Proxy(realRef, {
        get: function (target, prop) {
          if (prop === 'postMessage') return safePost;
          try {
            var val = target[prop];
            if (typeof val === 'function') return val.bind(target);
            return val;
          } catch (e) {
            return undefined;
          }
        },
      });
      Object.defineProperty(window, propName, {
        get: function () {
          return proxyObj;
        },
        configurable: true,
      });
    } catch (e) {
      // Proxy or defineProperty not supported, fall back to direct override attempt
      try {
        realRef.postMessage = __makeSafePostMessage(realRef, propName + '.postMessage (fallback)');
      } catch (_) {}
    }
  }

  // Proxy postMessage calls to enrich them with attempt_id/uuid and normalize targetOrigin
  try {
    // 1. Override window.postMessage (self-targeting, always works)
    var originalPostMessage = window.postMessage;
    window.postMessage = function (message, targetOrigin, transfer) {
      try {
        if (message && typeof message === 'object') {
          if (!message.attempt_id && window.__LMS_STUDENT__?.attempt_id) {
            message.attempt_id = window.__LMS_STUDENT__.attempt_id;
          }
          if (!message.uuid && window.__LMS_COURSEWARE__?.uuid) {
            message.uuid = window.__LMS_COURSEWARE__.uuid;
          }
        }
      } catch (e) {}

      var origin = targetOrigin;
      if (origin === 'null' || origin === null || origin === undefined) {
        console.warn('[LMS Bridge Notice] Normalized invalid targetOrigin "null" to "*" for postMessage call');
        origin = '*';
      }
      try {
        return originalPostMessage.call(this, message, origin, transfer);
      } catch (err) {
        if (err.name === 'SyntaxError' && origin !== '*') {
          console.warn('[LMS Bridge Notice] Recovered SyntaxError on postMessage, fallback targetOrigin to "*"', err);
          return originalPostMessage.call(this, message, '*', transfer);
        }
        throw err;
      }
    };

    // 2. Shadow window.parent with a Proxy that intercepts .postMessage()
    if (window.parent && window.parent !== window) {
      __proxyWindow(window.parent, 'parent');
    }

    // 3. Shadow window.top with a Proxy that intercepts .postMessage()
    try {
      if (window.top && window.top !== window) {
        __proxyWindow(window.top, 'top');
      }
    } catch (e) {}

    // 4. Intercept message event listeners to sanitize event.source.postMessage replies
    var origAddEventListener = window.addEventListener;
    if (typeof origAddEventListener === 'function') {
      window.addEventListener = function (type, listener, options) {
        if (type === 'message' && typeof listener === 'function') {
          var wrappedListener = function (event) {
            try {
              if (
                event &&
                event.source &&
                typeof event.source.postMessage === 'function' &&
                !event.source.postMessage.__lmsWrapped
              ) {
                var origSourcePostMessage = event.source.postMessage;
                var wrappedPostMessage = function (msg, targetOrigin, transfer) {
                  var origin = targetOrigin;
                  if (origin === 'null' || origin === null) {
                    console.warn(
                      '[LMS Bridge Notice] Normalized invalid targetOrigin "null" to "*" on event.source.postMessage',
                    );
                    origin = '*';
                  }
                  try {
                    return origSourcePostMessage.call(event.source, msg, origin, transfer);
                  } catch (err) {
                    if (err.name === 'SyntaxError' && origin !== '*') {
                      console.warn(
                        '[LMS Bridge Notice] Recovered SyntaxError on event.source.postMessage, fallback to "*"',
                        err,
                      );
                      return origSourcePostMessage.call(event.source, msg, '*', transfer);
                    }
                    throw err;
                  }
                };
                wrappedPostMessage.__lmsWrapped = true;
                event.source.postMessage = wrappedPostMessage;
              }
            } catch (e) {}
            return listener.apply(this, arguments);
          };
          return origAddEventListener.call(this, type, wrappedListener, options);
        }
        return origAddEventListener.apply(this, arguments);
      };
    }
  } catch (e) {}

  // ── Bidirectional host→courseware command bus & Theme Bridge ──
  var __lmsHandlers = {};
  var __lmsPendingRequests = {};

  // ── 协议 v2：握手、回执与幂等标识 ──────────────────────────────────────
  // 宿主（src/services/lms-bridge.ts）据此判断课件能力，并在处理完上报后回
  // `LMS_ACK`。旧宿主不回执时 Promise 在超时后以 `{ ok:false, error:'timeout' }`
  // 结束，不会阻塞课件逻辑；旧课件忽略返回值也完全兼容。
  var __LMS_PROTOCOL_VERSION = 2;
  var __LMS_CAPABILITIES = [
    'theme',
    'fontScale',
    'progress',
    'submit',
    'log',
    'config',
    'hostCommands',
    'hostAck',
    'context',
  ];
  var __lmsPendingAcks = {};
  var __lmsIdSeq = 0;

  function __lmsMakeId(prefix) {
    __lmsIdSeq += 1;
    return prefix + '_' + Date.now().toString(36) + '_' + __lmsIdSeq.toString(36);
  }

  function __lmsSettleAck(requestId, result) {
    var pending = __lmsPendingAcks[requestId];
    if (!pending) return;
    delete __lmsPendingAcks[requestId];
    clearTimeout(pending.timer);
    pending.resolve(result);
  }

  /**
   * 统一的出站上报：附加 requestId（等待宿主回执）与 messageId（宿主/服务端幂等）。
   * 返回 Promise<{ ok, status?, attemptId?, error?, duplicate?, action }>，永不 reject。
   */
  function __lmsSend(type, fields, options) {
    var opts = options || {};
    var requestId = __lmsMakeId('req');
    var messageId = __lmsMakeId('msg');
    var message = {
      type: type,
      uuid: window.__LMS_COURSEWARE__?.uuid,
      attempt_id: window.__LMS_STUDENT__?.attempt_id,
      requestId: requestId,
      messageId: messageId,
    };
    if (fields) {
      for (var k in fields) {
        if (Object.prototype.hasOwnProperty.call(fields, k)) message[k] = fields[k];
      }
    }

    var promise = new Promise(function (resolve) {
      var timer = setTimeout(function () {
        __lmsSettleAck(requestId, {
          ok: false,
          error: 'timeout',
          action: type,
          messageId: messageId,
        });
        // 宿主 10s 内没回执：告诉宿主一次，供诊断页统计链路卡点。
        __lmsReportBridgeEvent('ack_timeout', type, { action: type });
      }, opts.timeout || 10000);
      __lmsPendingAcks[requestId] = { resolve: resolve, timer: timer };
    });

    try {
      window.parent.postMessage(message, __lmsHostOrigin());
    } catch (err) {
      __lmsSettleAck(requestId, {
        ok: false,
        error: (err && err.message) || 'postMessage failed',
        action: type,
        messageId: messageId,
      });
    }
    return promise;
  }

  /** 告知宿主 SDK 已就绪及支持的能力；宿主可据此排队/门控下行指令。 */
  function __lmsAnnounceReady() {
    try {
      window.parent.postMessage(
        {
          type: 'LMS_READY',
          uuid: window.__LMS_COURSEWARE__?.uuid,
          attempt_id: window.__LMS_STUDENT__?.attempt_id,
          protocolVersion: __LMS_PROTOCOL_VERSION,
          capabilities: __LMS_CAPABILITIES.slice(),
        },
        __lmsHostOrigin(),
      );
    } catch {}
  }

  // HOOK 遥测总闸：服务端按「站点信息设置 → 运行时策略」注入 window.__LMS_HOOK_TELEMETRY__
  // （未配置时默认 true；关闭后停止 fetch/XHR/axios/beacon/form 上报）。
  function __hookAllowed() {
    return window.__LMS_HOOK_TELEMETRY__ !== false;
  }

  function __applyThemeTokens(themeData) {
    if (!themeData || typeof themeData !== 'object') return;
    try {
      window.__LMS_THEME__ = themeData;
      var docEl = document.documentElement;
      if (docEl) {
        if (themeData.theme) {
          docEl.setAttribute('data-theme', themeData.theme);
        }
        if (themeData.colorScheme === 'light' || themeData.colorScheme === 'dark') {
          docEl.setAttribute('data-color-scheme', themeData.colorScheme);
          docEl.style.colorScheme = themeData.colorScheme;
        }
        if (themeData.tokens && typeof themeData.tokens === 'object') {
          for (var k in themeData.tokens) {
            if (Object.prototype.hasOwnProperty.call(themeData.tokens, k)) {
              docEl.style.setProperty(k, themeData.tokens[k]);
            }
          }
        }
        if (themeData.fonts && typeof themeData.fonts === 'object') {
          if (themeData.fonts.sans) docEl.style.setProperty('--ol-font-sans', themeData.fonts.sans);
          if (themeData.fonts.display) docEl.style.setProperty('--ol-font-display', themeData.fonts.display);
          if (themeData.fonts.mono) docEl.style.setProperty('--ol-font-mono', themeData.fonts.mono);
        }
        if (themeData.appearance && typeof themeData.appearance === 'object') {
          if (themeData.appearance.fontScale) {
            docEl.style.setProperty('--ol-font-scale', String(themeData.appearance.fontScale));
          }
        }
      }
      if (typeof window.CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('openlearn:themechange', { detail: themeData }));
      }
    } catch (e) {}
  }

  // ── 主题 / 字号 / 上下文去重应用 ────────────────────────────────────────
  // 宿主历史上会同时下发 LMS_HOST_COMMAND(theme:changed) 与 LMS_THEME_CHANGED，
  // 主题切换还可能出现「直接广播 + EventBus 再广播」两条路径。这里按内容签名
  // 去重，保证课件侧 `LMS.on('theme:changed')` 每次真实变化只触发一次。
  var __lmsLastThemeSignature = '';

  function __lmsThemeSignature(themeData) {
    try {
      var tokens = themeData.tokens || {};
      var keys = Object.keys(tokens).sort();
      var tokenStr = '';
      for (var i = 0; i < keys.length; i++) {
        tokenStr += keys[i] + '=' + tokens[keys[i]] + '&';
      }
      return [
        themeData.theme || '',
        themeData.colorScheme || '',
        tokenStr,
        JSON.stringify(themeData.fonts || {}),
        JSON.stringify(themeData.appearance || {}),
      ].join('|');
    } catch {
      return '';
    }
  }

  function __lmsApplyThemeOnce(themeData) {
    if (!themeData || typeof themeData !== 'object') return false;
    var signature = __lmsThemeSignature(themeData);
    if (signature && signature === __lmsLastThemeSignature) return false;
    __lmsLastThemeSignature = signature;
    __applyThemeTokens(themeData);
    return true;
  }

  var __lmsLastFontScale = null;

  function __lmsApplyFontScale(payload) {
    if (!payload || typeof payload !== 'object') return false;
    var raw = payload.fontScale !== undefined ? payload.fontScale : payload.scale;
    var numeric = Number(raw);
    if (!isFinite(numeric) || numeric <= 0) return false;
    // 兼容 85~140（百分数）与 0.85~1.4（比率）两种口径
    var scale = numeric > 5 ? numeric / 100 : numeric;
    scale = Math.min(1.4, Math.max(0.85, scale));
    if (__lmsLastFontScale === scale) return false;
    __lmsLastFontScale = scale;
    try {
      var docEl = document.documentElement;
      if (docEl) {
        docEl.style.setProperty('--ol-font-scale', String(scale));
        docEl.setAttribute('data-font-scale', String(Math.round(scale * 100)));
      }
      if (typeof window.CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('openlearn:fontscalechange', { detail: { scale: scale } }));
      }
    } catch {}
    return true;
  }

  var __lmsLastContextSignature = '';

  function __lmsApplyContext(payload) {
    if (!payload || typeof payload !== 'object') return false;
    var signature = JSON.stringify(payload);
    if (signature === __lmsLastContextSignature) return false;
    __lmsLastContextSignature = signature;
    try {
      window.__LMS_CONTEXT__ = payload;
      if (payload.classId && window.__LMS_STUDENT__) {
        window.__LMS_STUDENT__.class_id = payload.classId;
      }
      if (typeof window.CustomEvent === 'function') {
        window.dispatchEvent(new CustomEvent('openlearn:contextchange', { detail: payload }));
      }
    } catch {}
    return true;
  }

  if (window.__LMS_THEME__) {
    __lmsApplyThemeOnce(window.__LMS_THEME__);
  }

  window.addEventListener('message', function (event) {
    var d = event.data;
    if (!d || typeof d !== 'object') return;
    // P4 修复：入站无 origin 校验，任意页面可伪造宿主命令/假进度。
    // 沙箱课件为不透明 origin，合法父窗口必为真实 origin 且 source===window.parent；
    // 同页恶意 iframe 的 origin 为 'null'，直接拒收。__LMS_HOST_ORIGIN__ 由服务端注入，
    // 有则必须精确匹配，无则至少拒绝 'null'/非 parent 来源。
    var expectedHost = window.__LMS_HOST_ORIGIN__ || null;
    var isHostCmd =
      d.type === 'LMS_HOST_COMMAND' ||
      d.type === 'LMS_THEME_CHANGED' ||
      d.type === 'LMS_FONT_SCALE_CHANGED' ||
      d.type === 'LMS_PROGRESS_RESPONSE' ||
      d.type === 'LMS_ACK';
    if (isHostCmd) {
      try {
        if (event.source !== window.parent) return;
      } catch {
        return;
      }
      if (expectedHost) {
        if (event.origin !== expectedHost) return;
      } else if (!event.origin || event.origin === 'null') {
        return;
      }
    }
    if (d.type === 'LMS_HOST_COMMAND' && d.event) {
      if (d.event === 'hook-telemetry:changed' && d.payload && typeof d.payload.enabled === 'boolean') {
        window.__LMS_HOOK_TELEMETRY__ = d.payload.enabled;
      }
      var themeApplied = false;
      if (d.event === 'theme:changed' && d.payload) {
        themeApplied = __lmsApplyThemeOnce(d.payload);
      }
      if (d.event === 'font-scale:changed' && d.payload) {
        __lmsApplyFontScale(d.payload);
      }
      if (d.event === 'context:changed' && d.payload) {
        __lmsApplyContext(d.payload);
      }
      var cbs = __lmsHandlers[d.event] || [];
      // 主题消息可能被宿主以多种形态重复投递：只有内容真正变化时才触发订阅回调。
      if (!(d.event === 'theme:changed' && !themeApplied)) {
        for (var i = 0; i < cbs.length; i++) {
          try {
            cbs[i](d.payload);
          } catch {}
        }
      }
      // 下行指令回执：宿主据此判断指令是否被课件接收（旧课件无此逻辑时宿主超时降级）。
      if (d.requestId) {
        try {
          window.parent.postMessage(
            {
              type: 'LMS_HOST_ACK',
              requestId: d.requestId,
              event: d.event,
              ok: true,
              handled: cbs.length,
            },
            __lmsHostOrigin(),
          );
        } catch {}
      }
    } else if (d.type === 'LMS_THEME_CHANGED' && (d.theme || d.tokens)) {
      if (__lmsApplyThemeOnce(d)) {
        var themeCbs = __lmsHandlers['theme:changed'] || [];
        for (var j = 0; j < themeCbs.length; j++) {
          try {
            themeCbs[j](d);
          } catch {}
        }
      }
    } else if (d.type === 'LMS_FONT_SCALE_CHANGED') {
      __lmsApplyFontScale(d);
    } else if (d.type === 'LMS_ACK' && d.requestId) {
      __lmsSettleAck(d.requestId, {
        ok: d.ok === true,
        status: d.status,
        attemptId: d.attemptId,
        error: d.error,
        duplicate: d.duplicate === true,
        action: d.action,
      });
    } else if (d.type === 'LMS_PROGRESS_RESPONSE' && d.requestId) {
      var pending = __lmsPendingRequests[d.requestId];
      if (pending) {
        delete __lmsPendingRequests[d.requestId];
        clearTimeout(pending.timer);
        pending.resolve(d.progress || null);
      }
    }
  });

  window.LMS = {
    /** 协议版本：宿主可据此决定下发哪些指令。 */
    version: __LMS_PROTOCOL_VERSION,
    /** 当前 SDK 支持的宿主能力清单。 */
    capabilities: __LMS_CAPABILITIES.slice(),
    /** 手动重发握手（一般无需调用；SDK 初始化后会自动发送一次）。 */
    ready: __lmsAnnounceReady,

    /**
     * 提交最终成绩/结果。
     * 返回 Promise<{ ok, status?, attemptId?, error?, duplicate?, action }>；
     * 旧宿主不回执时在 10s 后以 `{ ok:false, error:'timeout' }` 结束。
     */
    submit(data) {
      return __lmsSend('LMS_SUBMIT', { payload: data });
    },
    saveProgress(data) {
      return __lmsSend('LMS_SAVE_PROGRESS', { payload: data });
    },
    finish(data) {
      return __lmsSend('LMS_FINISH', { payload: data });
    },
    getStudent() {
      return window.__LMS_STUDENT__;
    },
    getCourseware() {
      return window.__LMS_COURSEWARE__;
    },
    getContext() {
      return window.__LMS_CONTEXT__ || null;
    },
    getTheme() {
      return window.__LMS_THEME__ || null;
    },
    /** 当前是否允许 DOM 自动提交（HTML 显式声明 > 宿主策略 > 默认关闭）。 */
    isAutoSubmitEnabled() {
      return __lmsAutoSubmitEnabled();
    },
    log(event, data) {
      return __lmsSend('LMS_LOG', { event: event, payload: data });
    },
    on(event, callback) {
      (__lmsHandlers[event] = __lmsHandlers[event] || []).push(callback);
      return function () {
        var arr = __lmsHandlers[event] || [];
        var idx = arr.indexOf(callback);
        if (idx >= 0) arr.splice(idx, 1);
      };
    },
    off(event, callback) {
      var arr = __lmsHandlers[event] || [];
      var idx = arr.indexOf(callback);
      if (idx >= 0) arr.splice(idx, 1);
    },
    setConfig(config) {
      return __lmsSend('LMS_CONFIG', { config: config });
    },
    getProgress() {
      return new Promise(function (resolve) {
        var requestId = __lmsMakeId('prog');
        var messageId = __lmsMakeId('msg');
        var timer = setTimeout(function () {
          delete __lmsPendingRequests[requestId];
          resolve(null);
        }, 5000);
        __lmsPendingRequests[requestId] = { resolve: resolve, timer: timer };
        window.parent.postMessage(
          {
            type: 'LMS_GET_PROGRESS',
            uuid: window.__LMS_COURSEWARE__?.uuid,
            attempt_id: window.__LMS_STUDENT__?.attempt_id,
            requestId: requestId,
            messageId: messageId,
          },
          __lmsHostOrigin(),
        );
      });
    },
  };

  // 握手：立即广播一次，并在 DOM 就绪后再广播一次（覆盖宿主监听晚于脚本执行的情况）。
  __lmsAnnounceReady();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', __lmsAnnounceReady);
  }

  try {
    if (window.fetch) {
      const originalFetch = window.fetch;
      window.fetch = function (input, init) {
        try {
          const url = typeof input === 'string' ? input : input?.url || '';
          const method = init?.method || input?.method || 'GET';
          const headers = init?.headers || input?.headers || {};
          let body = init?.body || input?.body || null;

          if (body && typeof body === 'object') {
            try {
              body = JSON.stringify(body);
            } catch (e) {}
          }

          if (url && !url.includes('/api/courseware/attempts/')) {
            if (__hookAllowed())
              window.parent.postMessage(
                {
                  type: 'HOOK_FETCH',
                  uuid: window.__LMS_COURSEWARE__?.uuid,
                  attempt_id: window.__LMS_STUDENT__?.attempt_id,
                  payload: {
                    url,
                    method,
                    headers:
                      typeof Headers !== 'undefined' && headers instanceof Headers
                        ? Object.fromEntries(headers.entries())
                        : JSON.parse(JSON.stringify(headers)),
                    body: body ? body.toString() : null,
                  },
                },
                __lmsHostOrigin(),
              );
          }
        } catch (e) {
          console.error('Bridge Hook fetch error', e);
        }
        return originalFetch.apply(this, arguments);
      };
    }

    if (window.XMLHttpRequest) {
      const originalOpen = XMLHttpRequest.prototype.open;
      const originalSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url) {
        this._method = method;
        this._url = url;
        return originalOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function (body) {
        try {
          let bodyStr = body;
          if (body && typeof body === 'object') {
            try {
              bodyStr = JSON.stringify(body);
            } catch (e) {}
          }
          if (this._url && !this._url.includes('/api/courseware/attempts/')) {
            if (__hookAllowed())
              window.parent.postMessage(
                {
                  type: 'HOOK_XHR',
                  uuid: window.__LMS_COURSEWARE__?.uuid,
                  attempt_id: window.__LMS_STUDENT__?.attempt_id,
                  payload: { url: this._url, method: this._method, body: bodyStr ? bodyStr.toString() : null },
                },
                __lmsHostOrigin(),
              );
          }
        } catch (e) {
          console.error('Bridge Hook XHR error', e);
        }
        return originalSend.apply(this, arguments);
      };
    }

    function attachToAxios(axiosInstance) {
      if (axiosInstance && axiosInstance.interceptors && axiosInstance.interceptors.request) {
        axiosInstance.interceptors.request.use(
          function (config) {
            try {
              if (config.url && !config.url.includes('/api/courseware/attempts/')) {
                if (__hookAllowed())
                  window.parent.postMessage(
                    {
                      type: 'HOOK_AXIOS',
                      uuid: window.__LMS_COURSEWARE__?.uuid,
                      attempt_id: window.__LMS_STUDENT__?.attempt_id,
                      payload: { url: config.url, method: config.method, data: config.data },
                    },
                    __lmsHostOrigin(),
                  );
              }
            } catch (e) {
              console.error('Bridge Hook Axios error', e);
            }
            return config;
          },
          function (error) {
            return Promise.reject(error);
          },
        );
      }
    }
    if (window.axios) {
      attachToAxios(window.axios);
    }
    var _axios = window.axios;
    Object.defineProperty(window, 'axios', {
      get: function () {
        return _axios;
      },
      set: function (val) {
        _axios = val;
        attachToAxios(val);
      },
      configurable: true,
    });

    if (navigator && navigator.sendBeacon) {
      const originalSendBeacon = navigator.sendBeacon;
      navigator.sendBeacon = function (url, data) {
        try {
          if (url && !url.includes('/api/courseware/attempts/')) {
            if (__hookAllowed())
              window.parent.postMessage(
                {
                  type: 'HOOK_BEACON',
                  uuid: window.__LMS_COURSEWARE__?.uuid,
                  attempt_id: window.__LMS_STUDENT__?.attempt_id,
                  payload: { url: url, data: data ? data.toString() : null },
                },
                __lmsHostOrigin(),
              );
          }
        } catch (e) {
          console.error('Bridge Hook Beacon error', e);
        }
        return originalSendBeacon.apply(this, arguments);
      };
    }

    window.addEventListener(
      'submit',
      function (e) {
        try {
          const form = e.target;
          const formData = new FormData(form);
          const data = {};
          formData.forEach(function (value, key) {
            data[key] = value;
          });
          if (form.action && !form.action.includes('/api/courseware/attempts/')) {
            if (__hookAllowed())
              window.parent.postMessage(
                {
                  type: 'HOOK_FORM',
                  uuid: window.__LMS_COURSEWARE__?.uuid,
                  attempt_id: window.__LMS_STUDENT__?.attempt_id,
                  payload: { action: form.action, method: form.method, data: data },
                },
                __lmsHostOrigin(),
              );
          }
        } catch (err) {
          console.error('Bridge Hook Form error', err);
        }
      },
      true,
    );

    // --- SMART DOM SCRAPER FOR GENERIC COURSEWARES ---
    function logToServer(msg, detail) {
      // 仅 console 输出；网络请求可能被浏览器 HTTPS 升级导致 ERR_CONNECTION_REFUSED
      try {
        console.log('[LMS Debug]', msg, detail || '');
      } catch (e) {}
    }

    function findScoreInDOM() {
      const logData = [];
      try {
        const commonVars = [
          'score',
          'points',
          'grade',
          'totalScore',
          'currentScore',
          'userScore',
          'finalScore',
          'correctCount',
        ];
        for (const v of commonVars) {
          if (typeof window[v] === 'number') {
            logData.push('Global var ' + v + ' is number: ' + window[v]);
            return { score: window[v], log: logData };
          }
          if (typeof window[v] === 'string') {
            const num = parseFloat(window[v]);
            if (!isNaN(num)) {
              logData.push('Global var ' + v + ' is string with number: ' + window[v]);
              return { score: num, log: logData };
            }
          }
        }

        const selectors = [
          '#score',
          '#scoreDisplay',
          '#score-num',
          '#scoreDisplaySpan',
          '#points',
          '#grade',
          '.score',
          '.points',
          '.grade',
          '.score-num',
          '.score-value',
          '[id*="score" i]',
          '[id*="point" i]',
          '[id*="grade" i]',
          '[id*="result" i]',
          '[class*="score" i]',
          '[class*="point" i]',
          '[class*="grade" i]',
          '[class*="result" i]',
        ];

        for (const selector of selectors) {
          try {
            const el = document.querySelector(selector);
            if (el) {
              const text = (el.textContent || el.innerText || '').trim();
              if (text) {
                logData.push("Selector '" + selector + "' matched text: '" + text + "'");
                const fractionMatch = text.match(/(\d+(\.\d+)?)\s*[/|之]\s*(\d+)/);
                if (fractionMatch) {
                  const num = parseFloat(fractionMatch[1]);
                  const den = parseFloat(fractionMatch[3]);
                  if (den > 0) {
                    const pct = (num / den) * 100;
                    logData.push('Parsed fraction: ' + num + '/' + den + ' -> ' + pct);
                    return { score: pct, log: logData };
                  }
                }
                const match = text.match(/\d+(\.\d+)?/);
                if (match) {
                  const num = parseFloat(match[0]);
                  if (!isNaN(num)) {
                    logData.push('Parsed decimal: ' + num);
                    return { score: num, log: logData };
                  }
                }
              }
            }
          } catch (e) {}
        }

        try {
          const inputs = document.querySelectorAll('input[type="text"], input[type="number"], input[readonly]');
          for (const input of inputs) {
            const id = (input.id || '').toLowerCase();
            const name = (input.name || '').toLowerCase();
            if (id.includes('score') || name.includes('score') || id.includes('point') || name.includes('point')) {
              const val = parseFloat(input.value);
              if (!isNaN(val)) {
                logData.push('Input id=' + id + ' name=' + name + ' value: ' + input.value);
                return { score: val, log: logData };
              }
            }
          }
        } catch (e) {}

        try {
          const all = document.getElementsByTagName('*');
          const ignoredTags = ['style', 'script', 'link', 'meta', 'svg', 'canvas', 'noscript', 'head', 'iframe'];
          for (let i = 0; i < all.length; i++) {
            const el = all[i];
            const tag = (el.tagName || '').toLowerCase();
            if (ignoredTags.indexOf(tag) >= 0) continue;

            if (el.children.length === 0) {
              const txt = (el.textContent || el.innerText || '').trim();
              if (txt) {
                const hasKey =
                  txt.includes('得分') ||
                  txt.includes('分数') ||
                  txt.includes('成绩') ||
                  txt.toLowerCase().includes('score') ||
                  txt.toLowerCase().includes('points');
                if (hasKey) {
                  const m = txt.match(/\d+(\.\d+)?/);
                  if (m) {
                    const val = parseFloat(m[0]);
                    logData.push('Fallback leaf <' + el.tagName + "> '" + txt + "' parsed: " + val);
                    return { score: val, log: logData };
                  }
                }
              }
            }
          }
        } catch (e) {}
      } catch (err) {
        logData.push('Scraper error: ' + err.message);
      }
      return { score: null, log: logData };
    }

    // --- RESULT-SCREEN AUTO SUBMIT ---------------------------------------
    // 部分课件答完题后直接切到「结算 / 结果页」，并不点击任何提交按钮。
    // 这里监听结算页出现，自动抓取分数并上报一次。
    // 口径优先「正确题数 X/Y」→ 百分制，否则回落可见的分数元素。
    var __lmsResultSubmitted = false;
    var __lmsResultScheduled = false;
    var __lmsResultPolling = false;

    // 强结束信号：只认结算/结果页文案，避免答题过程中误触发。
    // 注意不要把「正确率」这类答题过程中实时展示的文案算作结束信号。
    var __LMS_DONE_RE =
      /(闯关|挑战|答题|测试|游戏|本轮|本关)(结束|完成|成功)|通关|结算|查看解析|最终得分|总得分|全部答完|答题完毕/;

    /**
     * 自动提交开关的解析顺序（迁移 086）：
     * 1. 课件 HTML 显式声明（window.__LMS_AUTO_SUBMIT__ 布尔、<meta name="lms-auto-submit">、
     *    根元素 data-lms-auto-submit）；
     * 2. 宿主注入的课件元数据 window.__LMS_POLICY__.autoSubmit；
     * 3. 默认关闭。
     *
     * 课件可以自行打开自动提交（显式声明优先），但**不能**改动网络策略：
     * window.__LMS_POLICY__.network 只是只读提示，实际拦截由宿主 CSP 完成。
     */
    function __lmsAutoSubmitExplicit() {
      try {
        if (window.__LMS_AUTO_SUBMIT__ === true || window.__LMS_AUTO_SUBMIT__ === false) {
          return window.__LMS_AUTO_SUBMIT__;
        }
        var meta = document.querySelector('meta[name="lms-auto-submit"]');
        var metaValue = meta && (meta.getAttribute('content') || '').trim();
        if (metaValue) return /^(on|true|1)$/i.test(metaValue);
        var root = document.documentElement;
        var attrValue = root && (root.getAttribute('data-lms-auto-submit') || '').trim();
        if (attrValue) return /^(on|true|1)$/i.test(attrValue);
      } catch {}
      return null;
    }

    function __lmsAutoSubmitEnabled() {
      var explicit = __lmsAutoSubmitExplicit();
      if (explicit !== null) return explicit === true;
      try {
        var policy = window.__LMS_POLICY__;
        if (policy && (policy.autoSubmit === true || String(policy.autoSubmit || '').toLowerCase() === 'on')) {
          return true;
        }
      } catch {}
      return false;
    }

    function __lmsAutoSubmitDisabled() {
      return !__lmsAutoSubmitEnabled();
    }

    /**
     * 已完成的 attempt 不再自动提交（防止刷新/重进后重复提交）。
     * 旧宿主若不支持 getProgress，则按未完成继续。
     */
    function __lmsAlreadyCompleted(callback) {
      var done = false;
      function finish(completed) {
        if (done) return;
        done = true;
        callback(completed === true);
      }
      try {
        if (!window.LMS || typeof window.LMS.getProgress !== 'function') return finish(false);
        window.LMS.getProgress().then(function (progress) {
          var completion = progress && typeof progress.completion === 'number' ? progress.completion : null;
          finish(completion !== null && completion >= 0.999);
        });
        setTimeout(function () {
          finish(false);
        }, 6500);
      } catch {
        finish(false);
      }
    }
    // 用 [0-9] / [^0-9] 代替 \\d / \\s，规避模板字符串的转义陷阱
    var __LMS_RATIO_RE = /([0-9]+(?:[.][0-9]+)?)[^0-9]*[/／|之][^0-9]*([0-9]+)/;
    var __LMS_NUM_RE = /[0-9]+(?:[.][0-9]+)?/;

    function __lmsVisibleText() {
      try {
        if (!document.body) return '';
        if (typeof document.body.innerText === 'string') return document.body.innerText;
        return document.body.textContent || '';
      } catch (e) {
        return '';
      }
    }

    function __lmsIsShown(el) {
      try {
        if (!el || !el.getBoundingClientRect) return false;
        var rect = el.getBoundingClientRect();
        if (rect.width <= 0 && rect.height <= 0) return false;
        var node = el;
        while (node && node.nodeType === 1) {
          var st = window.getComputedStyle ? window.getComputedStyle(node) : null;
          if (st && (st.display === 'none' || st.visibility === 'hidden')) return false;
          node = node.parentElement;
        }
        return true;
      } catch (e) {
        return false;
      }
    }

    // 仅从「可见」的分数元素取值，避免结算页尚未展开时读到隐藏的初始值 0
    function __lmsFindVisibleScore() {
      var selectors = [
        '#finalScore',
        '#score',
        '#scoreDisplay',
        '.score',
        '.final-score',
        '[id*="score" i]',
        '[id*="point" i]',
        '[id*="grade" i]',
      ];
      for (var i = 0; i < selectors.length; i++) {
        var nodes;
        try {
          nodes = document.querySelectorAll(selectors[i]);
        } catch (e) {
          nodes = [];
        }
        for (var j = 0; j < nodes.length; j++) {
          if (!__lmsIsShown(nodes[j])) continue;
          var txt = (nodes[j].textContent || '').trim();
          if (!txt) continue;
          var frac = txt.match(__LMS_RATIO_RE);
          if (frac) {
            var fn = parseFloat(frac[1]);
            var fd = parseFloat(frac[2]);
            if (fd > 0 && fn >= 0 && fn <= fd) return Math.round((fn / fd) * 10000) / 100;
          }
          var num = txt.match(__LMS_NUM_RE);
          if (num) return parseFloat(num[0]);
        }
      }
      return null;
    }

    function __lmsExtractResultScore() {
      // 1) 正确题数 X/Y → 百分制（口径最稳定）
      var ratioSelectors = [
        '#correctCount',
        '[id*="correct" i]',
        '[id*="accuracy" i]',
        '[class*="correct" i]',
        '[class*="accuracy" i]',
        '[id*="ratio" i]',
      ];
      for (var i = 0; i < ratioSelectors.length; i++) {
        var nodes;
        try {
          nodes = document.querySelectorAll(ratioSelectors[i]);
        } catch (e) {
          nodes = [];
        }
        for (var j = 0; j < nodes.length; j++) {
          if (!__lmsIsShown(nodes[j])) continue;
          var m = (nodes[j].textContent || '').trim().match(__LMS_RATIO_RE);
          if (m) {
            var num = parseFloat(m[1]);
            var den = parseFloat(m[2]);
            if (den > 0 && num >= 0 && num <= den) return Math.round((num / den) * 10000) / 100;
          }
        }
      }
      // 2) 回落：可见分数元素
      return __lmsFindVisibleScore();
    }

    function __lmsMaybeSubmitResult() {
      if (__lmsResultSubmitted || __lmsResultPolling) return;
      if (!__LMS_DONE_RE.test(__lmsVisibleText())) return;

      __lmsResultPolling = true;
      // 先确认该 attempt 尚未完成，避免刷新/重进后重复提交
      __lmsAlreadyCompleted(function (completed) {
        if (completed) {
          __lmsResultPolling = false;
          __lmsResultSubmitted = true;
          logToServer('Attempt already completed; skip result auto-submit');
          return;
        }
        // 结算页 DOM 可能分步渲染，短轮询取最后一次有效分数
        var tries = 0;
        var delays = [0, 120, 250, 400, 700, 1100];
        var latest = null;

        function poll() {
          var s = __lmsExtractResultScore();
          if (s !== null && !isNaN(s)) latest = s;
          tries++;
          if (tries < delays.length) {
            setTimeout(poll, delays[tries]);
            return;
          }
          __lmsResultPolling = false;
          if (latest !== null && !__lmsResultSubmitted) {
            __lmsResultSubmitted = true;
            logToServer('Result screen detected, auto-submitting score: ' + latest);
            window.LMS.submit({ score: latest, completion: 1.0, comment: '结算页自动提取得分' });
          } else if (latest === null) {
            logToServer('Result screen detected but no score found; skip auto-submit');
          }
        }
        poll();
      });
    }

    function initResultWatcher() {
      try {
        if (!document.body) return;
        var observer = new MutationObserver(function () {
          if (__lmsResultSubmitted || __lmsResultScheduled) return;
          __lmsResultScheduled = true;
          setTimeout(function () {
            __lmsResultScheduled = false;
            __lmsMaybeSubmitResult();
          }, 600);
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        // 少数课件首屏即结算
        setTimeout(__lmsMaybeSubmitResult, 800);
      } catch (e) {
        logToServer('Error in initResultWatcher: ' + e.message);
      }
    }

    function attachListeners() {
      try {
        const buttons = document.querySelectorAll('button, input[type="button"], input[type="submit"], .btn, .button');
        buttons.forEach(function (btn) {
          if (btn.dataset.lmsHooked) return;
          if (btn.dataset.lmsNoSubmit !== undefined) return;
          btn.dataset.lmsHooked = 'true';

          const text = (btn.textContent || btn.value || '').trim();

          let classNameStr = '';
          if (btn.className) {
            if (typeof btn.className === 'string') {
              classNameStr = btn.className;
            } else if (typeof btn.className === 'object' && btn.className.baseVal) {
              classNameStr = btn.className.baseVal;
            }
          }
          const hasClassKeyword =
            classNameStr.toLowerCase().includes('submit') || classNameStr.toLowerCase().includes('finish');

          // 只认明确的提交/结束语义：「确定 / check」等通用按钮不再触发自动提交
          const lowerText = text.toLowerCase();
          const isSubmitBtn =
            text.includes('提交') ||
            text.includes('交卷') ||
            text.includes('完成') ||
            text.includes('结束') ||
            lowerText.includes('submit') ||
            lowerText.includes('finish') ||
            (btn.id && /submit|finish/i.test(btn.id)) ||
            hasClassKeyword;

          if (isSubmitBtn) {
            logToServer(
              "Hooked submit button: '" + text + "' | ID: '" + btn.id + "' | Classes: '" + classNameStr + "'",
            );
            btn.addEventListener('click', function () {
              if (__lmsAutoSubmitDisabled()) return;
              logToServer("Submit button clicked: '" + text + "'");

              let highestScore = null;
              let attemptLogs = [];
              let checkCount = 0;
              const delays = [100, 200, 300, 400, 1000, 1000];

              function checkScore() {
                if (checkCount >= delays.length) {
                  // 关键约束：抓不到分数时绝不猜 0 分提交。0 分只在明确的结算页
                  // 文案下才可信（由下方 result watcher 负责），否则宁可不自动提交。
                  if (highestScore === null) {
                    logToServer(
                      'Polling completed without any score; skip auto-submit. Logs: ' + JSON.stringify(attemptLogs),
                    );
                    return;
                  }
                  if (highestScore <= 0 && !__LMS_DONE_RE.test(__lmsVisibleText())) {
                    logToServer(
                      'Only zero score found without result screen; skip auto-submit. Logs: ' +
                        JSON.stringify(attemptLogs),
                    );
                    return;
                  }
                  logToServer(
                    'Polling completed. Submitting final score: ' +
                      highestScore +
                      '. Logs: ' +
                      JSON.stringify(attemptLogs),
                  );
                  window.LMS.submit({
                    score: highestScore,
                    completion: 1.0,
                    comment: '自动提取得分',
                  });
                  return;
                }

                const result = findScoreInDOM();
                attemptLogs.push({ delay: delays[checkCount], score: result.score, log: result.log });

                if (result.score !== null) {
                  if (highestScore === null || result.score > highestScore) {
                    highestScore = result.score;
                  }

                  if (result.score > 0) {
                    logToServer(
                      'Found positive score ' +
                        result.score +
                        '. Submitting early. Logs: ' +
                        JSON.stringify(attemptLogs),
                    );
                    window.LMS.submit({
                      score: result.score,
                      completion: 1.0,
                      comment: '自动提取得分',
                    });
                    return;
                  }
                }

                const nextDelay = delays[checkCount++];
                setTimeout(checkScore, nextDelay);
              }

              setTimeout(checkScore, delays[0]);
            });
          }
        });
      } catch (e) {
        logToServer('Error in attachListeners: ' + e.message);
      }
    }

    function initAutoSubmit() {
      try {
        // SCORM / xAPI / H5P 适配器已接管终态判定：DOM 猜测式自动提交会抢先
        // 把 attempt 标为完成，且分数口径不可信。协议适配器存在时完全让位。
        if (window.__LMS_ADAPTER_MANAGED__ === true) {
          logToServer('Protocol adapter is active; skip DOM auto-submit');
          return;
        }
        if (__lmsAutoSubmitDisabled()) {
          logToServer('Auto-submit disabled (courseware not opted in)');
          return;
        }
        logToServer('Initializing AutoSubmit SDK');
        const observer = new MutationObserver(function () {
          attachListeners();
        });
        observer.observe(document.body, { childList: true, subtree: true });
        attachListeners();
        initResultWatcher();
      } catch (e) {
        logToServer('Error in initAutoSubmit: ' + e.message);
      }
    }

    if (document.body) {
      initAutoSubmit();
    } else {
      document.addEventListener('DOMContentLoaded', initAutoSubmit);
    }
  } catch (err) {
    console.error('Failed to initialize Bridge SDK intercept hooks:', err);
  }
})();
