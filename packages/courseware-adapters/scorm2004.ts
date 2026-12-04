/**
 * SCORM 2004 运行时适配器（`window.API_1484_11`）。
 *
 * 与 1.2 的差异：
 * - 完成态是 `cmi.completion_status`（completed / incomplete / not attempted / unknown）；
 * - 成功态是 `cmi.success_status`（passed / failed / unknown）；
 * - 分数可以是 `cmi.score.raw` 或 `cmi.score.scaled`（-1~1）。
 *
 * 终态仍只由 `LMS.submit` 触发；其余分数变化走 `LMS.saveProgress`。
 */
export const SCORM2004_ADAPTER_SCRIPT = String.raw`(function () {
  'use strict';
  if (typeof window === 'undefined') return;
  if (window.__LMS_SCORM2004_READY__) return;
  window.__LMS_SCORM2004_READY__ = true;
  window.__LMS_ADAPTER_MANAGED__ = true;

  var values = {
    'cmi.completion_status': 'unknown',
    'cmi.success_status': 'unknown',
    'cmi.score.raw': '',
    'cmi.score.scaled': '',
    'cmi.score.min': '0',
    'cmi.score.max': '100',
    'cmi.location': '',
    'cmi.suspend_data': '',
    'cmi.exit': '',
    'cmi.session_time': '',
    'cmi.total_time': '',
    'cmi.learner_id': '',
    'cmi.learner_name': '',
    'cmi.launch_data': '',
    'cmi.comments_from_learner': ''
  };
  var initialized = false;
  var finished = false;
  var lastError = '0';
  var timer = null;

  // 逐题交互（cmi.interactions.N.*）：SCORM 2004 的标准作答明细来源。
  // 平台把它翻译成 answer_detail 事件，与平台原生探针同一契约，
  // 这样「协议课件」与「普通 HTML 课件」的逐题数据落到同一张表。
  var interactions = {};
  var lastInteractionSignature = '';

  function text(value) {
    if (value === null || typeof value === 'undefined') return '';
    return String(value);
  }

  function numeric(value) {
    if (value === '' || value === null || typeof value === 'undefined') return null;
    var num = parseFloat(value);
    return isFinite(num) ? num : null;
  }

  function maxScore() {
    var max = numeric(values['cmi.score.max']);
    return max !== null && max > 0 ? max : 100;
  }

  function score() {
    var raw = numeric(values['cmi.score.raw']);
    if (raw !== null) return raw;
    var scaled = numeric(values['cmi.score.scaled']);
    if (scaled !== null) return scaled * maxScore();
    return null;
  }

  function completionStatus() {
    return values['cmi.completion_status'] || 'unknown';
  }

  function successStatus() {
    return values['cmi.success_status'] || 'unknown';
  }

  function isFinalStatus() {
    var completion = completionStatus();
    var success = successStatus();
    return completion === 'completed' || success === 'passed' || success === 'failed';
  }

  function interactionIndex(name) {
    var prefix = 'cmi.interactions.';
    if (name.indexOf(prefix) !== 0) return null;
    var rest = name.slice(prefix.length);
    var dot = rest.indexOf('.');
    if (dot <= 0 || dot === rest.length - 1) return null;
    return { index: rest.slice(0, dot), field: rest.slice(dot + 1) };
  }

  function recordInteraction(name, value) {
    var parsed = interactionIndex(name);
    if (!parsed) return;
    if (!interactions[parsed.index]) interactions[parsed.index] = {};
    interactions[parsed.index][parsed.field] = text(value);
  }

  /** 对错只认 SCORM 的 result：correct / incorrect 之外一律 null（平台不猜）。 */
  function interactionItems() {
    var items = [];
    var indexes = Object.keys(interactions);
    for (var i = 0; i < indexes.length; i++) {
      var index = indexes[i];
      var entry = interactions[index] || {};
      var result = text(entry.result).toLowerCase();
      var item = {
        qid: entry.id ? text(entry.id) : 'interaction-' + index,
        kind: entry.type ? text(entry.type) : 'interaction',
        response: entry.learner_response ? text(entry.learner_response) : '',
        isCorrect: result === 'correct' ? true : result === 'incorrect' ? false : null
      };
      if (entry.description) item.stem = text(entry.description);
      items.push(item);
    }
    return items;
  }

  function reportInteractions() {
    if (!window.LMS || typeof window.LMS.log !== 'function') return;
    var items = interactionItems();
    if (!items.length) return;
    var signature = JSON.stringify(items);
    if (signature === lastInteractionSignature) return;
    lastInteractionSignature = signature;
    try {
      window.LMS.log('answer_detail', {
        schema: 'openlearn.answer_detail.v1',
        collector: 'protocol:scorm-2004',
        items: items
      });
    } catch (err) {
      /* 明细上报失败不影响成绩链路 */
    }
  }

  function buildPayload() {
    var payload = {
      protocol: 'scorm-2004',
      scorm_version: '2004',
      scorm_completion_status: completionStatus(),
      scorm_success_status: successStatus()
    };
    var currentScore = score();
    if (currentScore !== null) payload.score = currentScore;
    payload.total = maxScore();
    if (values['cmi.session_time']) payload.scorm_session_time = values['cmi.session_time'];
    return payload;
  }

  function send(complete) {
    if (!window.LMS) return;
    reportInteractions();
    var payload = buildPayload();
    if (complete) {
      payload.completion = 1;
      payload.status = 'completed';
      window.LMS.submit(payload);
    } else if (typeof payload.score === 'number') {
      window.LMS.saveProgress(payload);
    }
  }

  function finalize() {
    if (finished) return;
    finished = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    send(isFinalStatus() || score() !== null);
    if (window.LMS && typeof window.LMS.finish === 'function') {
      window.LMS.finish({ protocol: 'scorm-2004' });
    }
  }

  function schedule() {
    if (finished) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(function () {
      timer = null;
      if (finished) return;
      if (isFinalStatus() && score() !== null) finalize();
      else send(false);
    }, 400);
  }

  function setValue(key, value) {
    var name = text(key);
    if (!name) {
      lastError = '201';
      return 'false';
    }
    if (name.indexOf('cmi.') !== 0) {
      lastError = '401';
      return 'false';
    }
    values[name] = text(value);
    if (name.indexOf('cmi.interactions.') === 0) {
      recordInteraction(name, value);
      // 交互明细独立上报：不等成绩终态，作答一发生就让教师端看得到。
      reportInteractions();
      return 'true';
    }
    if (
      name === 'cmi.score.raw' ||
      name === 'cmi.score.scaled' ||
      name === 'cmi.completion_status' ||
      name === 'cmi.success_status'
    ) {
      schedule();
    }
    return 'true';
  }

  var api = {
    Initialize: function () {
      initialized = true;
      lastError = '0';
      return 'true';
    },
    GetValue: function (key) {
      if (!initialized) {
        lastError = '122';
        return '';
      }
      var name = text(key);
      return typeof values[name] === 'undefined' ? '' : values[name];
    },
    SetValue: function (key, value) {
      if (!initialized) {
        lastError = '122';
        return 'false';
      }
      return setValue(key, value);
    },
    Commit: function () {
      if (!initialized) {
        lastError = '122';
        return 'false';
      }
      if (isFinalStatus() && score() !== null) finalize();
      else send(false);
      return 'true';
    },
    Terminate: function () {
      if (!initialized) {
        lastError = '122';
        return 'false';
      }
      finalize();
      initialized = false;
      return 'true';
    },
    GetLastError: function () {
      return lastError;
    },
    GetErrorString: function (code) {
      var current = text(code) || lastError;
      if (current === '0') return 'No error';
      if (current === '101') return 'General exception';
      if (current === '201') return 'Invalid argument error';
      if (current === '122') return 'Retrieve was called before initialization';
      if (current === '401') return 'Not implemented error';
      return 'SCORM 2004 error ' + current;
    },
    GetDiagnostic: function (code) {
      return 'OpenLearn SCORM 2004 adapter (error ' + (text(code) || lastError) + ')';
    }
  };

  window.API_1484_11 = api;
  try {
    if (!window.parent.API_1484_11) window.parent.API_1484_11 = api;
  } catch (err) {}
  try {
    if (!window.top.API_1484_11) window.top.API_1484_11 = api;
  } catch (err) {}
})();`;
