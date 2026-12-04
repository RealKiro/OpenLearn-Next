/**
 * 平台原生「逐题作答明细探针」（Issue IL07DM · P0）。
 *
 * 背景：互动课件运行在 `credentialless` + sandbox（无 `allow-same-origin`）的 iframe 中，
 * 父窗口读不到其内部变量，服务端向课件 HTML 拼接脚本是平台唯一能往课件内投递代码的位置。
 * 分数变量监视器（`score-monitor-script.ts`）只找「疑似分数」的数值；本探针补上另一条
 * 缺失的通道：**逐题作答明细**（学生选了哪个选项、每题耗时、能否判定对错）。
 *
 * 采集方式：
 *   1. 按控件类型识别题目：radio / checkbox 按 `name` 分组（一组 = 一题），
 *      select / textarea / text 每控件一题；
 *   2. 题号取 `data-lms-qid` → `name` → `id`；题干优先取容器的 `data-lms-stem`，
 *      其次取题目容器内的标题元素；都取不到就不给题干（宁可缺字段，不猜内容）；
 *   3. 对错只在课件**自己标注**时才有：`data-lms-correct="true"` 标在选项上表示
 *      「该选项是正确答案」，探针据此与学生选择比对；未标注一律为 null ——
 *      平台不猜判分，猜错比不给更糟。
 *
 * 上报：`window.LMS.log('answer_detail', payload)`（宿主把事件名保真后落
 * `event_type='answer_detail'`）。载荷键名刻意避开 score / grade / points / text /
 * completion 等词 —— 它们同时命中成绩抽取词表（`server/utils/score-extract.ts` 与
 * `packages/plugins/courseware-score.ts`），一旦复用就会把明细数字当成成绩样本。
 *
 * 退出方式：`window.__LMS_ANSWER_PROBE_DISABLED__ = true`（单课件关闭）；
 * 或调用 `window.__LMS_ANSWER_PROBE_HANDLES__[i].stop()`（运行期主动停靠）。
 * 协议适配器（SCORM / xAPI / H5P）接管终态时本探针让位（`__LMS_ADAPTER_MANAGED__`），
 * 与分数监视器同一口径 —— 那类课件的逐题数据应由协议适配器提供。
 *
 * ⚠️ 本文件用字符串拼接而非模板字符串、且刻意不写任何反斜杠转义序列（连空白字符
 * 都用 `String.fromCharCode` 取），因为脚本最终要嵌进 HTML 的 `<script>` 标签与
 * TS 模板字符串，历史上曾因双重转义出过事故。
 */
export const ANSWER_DETAIL_PROBE_ID = 'answer-detail-probe';
export const ANSWER_DETAIL_PROBE_OWNER = '@openlearn/plugin-builtin';

/** 逐题明细事件的契约版本；宿主按此归一化，未知版本拒收。 */
export const ANSWER_DETAIL_SCHEMA = 'openlearn.answer_detail.v1';

/** 载荷字段名常量（宿主与插件共用，避免各处硬写字符串）。 */
export const ANSWER_DETAIL_FIELDS = {
  qid: 'qid',
  stem: 'stem',
  response: 'response',
  isCorrect: 'isCorrect',
  elapsedMs: 'elapsedMs',
  seq: 'seq',
  kind: 'kind',
  label: 'label',
  changes: 'changes',
} as const;

export const ANSWER_DETAIL_PROBE_SCRIPT = `(function () {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__LMS_ANSWER_DETAIL_PROBE_READY__ === true) return;
  window.__LMS_ANSWER_DETAIL_PROBE_READY__ = true;
  if (window.__LMS_ANSWER_PROBE_DISABLED__ === true) return;

  var SCHEMA = '${ANSWER_DETAIL_SCHEMA}';
  var COLLECTOR = '${ANSWER_DETAIL_PROBE_OWNER}:${ANSWER_DETAIL_PROBE_ID}';
  var FLUSH_MS = 800;
  var MAX_ITEMS = 200;
  var WS = ' ' + String.fromCharCode(9) + String.fromCharCode(10) + String.fromCharCode(13);
  var QUESTION_SELECTOR =
    '[data-lms-question], [data-lms-qid], .question, .quiz-question, .q-item, .q, fieldset, [role="radiogroup"]';

  var state = { seq: 0, items: {}, pending: {}, timer: null };

  function student() {
    return window.__LMS_STUDENT__ || {};
  }

  function isWs(ch) {
    return WS.indexOf(ch) >= 0;
  }

  /** 折叠空白（不使用正则，避免双重转义事故）。 */
  function collapse(str) {
    var out = '';
    var pendingSpace = false;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charAt(i);
      if (isWs(ch)) {
        if (out.length > 0) pendingSpace = true;
        continue;
      }
      if (pendingSpace) {
        out += ' ';
        pendingSpace = false;
      }
      out += ch;
    }
    return out;
  }

  function textOf(el) {
    if (!el) return '';
    return collapse(el.textContent || '');
  }

  function trimTo(value, max) {
    var str = String(value === null || value === undefined ? '' : value);
    return str.length > max ? str.slice(0, max) : str;
  }

  function questionIdOf(el) {
    var attr = el.getAttribute('data-lms-qid');
    if (attr) return attr;
    if (el.name) return el.name;
    if (el.id) return el.id;
    return '';
  }

  function containerOf(el) {
    if (el.closest) return el.closest(QUESTION_SELECTOR);
    return null;
  }

  function stemOf(container) {
    if (!container) return '';
    var attr = container.getAttribute('data-lms-stem');
    if (attr) return trimTo(attr, 200);
    var head = container.querySelector('h1, h2, h3, h4, legend, .stem, .title, .question-title');
    if (head) {
      var headText = textOf(head);
      if (headText) return trimTo(headText, 200);
    }
    return '';
  }

  function kindOf(el) {
    if (el.type === 'radio') return 'single';
    if (el.type === 'checkbox') return 'multiple';
    if (el.tagName === 'SELECT') return 'select';
    return 'text';
  }

  function scopeOf(el) {
    return containerOf(el) || document;
  }

  /** 该题当前的全部选中值（radio 单值 / checkbox 多值 / 其余单值）。 */
  function responseOf(el) {
    var kind = kindOf(el);
    if (kind === 'single') {
      var radios = scopeOf(el).querySelectorAll('input[type="radio"]');
      for (var j = 0; j < radios.length; j++) {
        if (radios[j].name === el.name && radios[j].checked) return radios[j].value;
      }
      return '';
    }
    if (kind === 'multiple') {
      var checked = [];
      var boxes = scopeOf(el).querySelectorAll('input[type="checkbox"]');
      for (var i = 0; i < boxes.length; i++) {
        if (boxes[i].name === el.name && boxes[i].checked) checked.push(boxes[i].value);
      }
      return checked;
    }
    return el.value === undefined ? '' : String(el.value);
  }

  /** 课件标注的「正确选项」集合（data-lms-correct="true" 的元素的 value）。 */
  function correctValuesOf(container) {
    var values = [];
    if (!container) return values;
    var marked = container.querySelectorAll('[data-lms-correct="true"]');
    for (var i = 0; i < marked.length; i++) {
      var value = marked[i].getAttribute('value');
      values.push(value === null || value === undefined ? textOf(marked[i]) : value);
    }
    return values;
  }

  /**
   * 对错判定：只认课件自己的标注。
   *   - 选项元素自身标了 data-lms-correct → 直接用该标注（语义：「这个选择是对的」）；
   *   - 容器内标了正确答案选项 → 与学生选择比对；
   *   - 都没有 → null（平台不猜）。
   */
  function judge(el, container, response) {
    var own = el.getAttribute('data-lms-correct');
    if (own === 'true') return true;
    if (own === 'false') return false;
    var correct = correctValuesOf(container);
    if (!correct.length) return null;
    var picked = Array.isArray(response) ? response : [response];
    if (!picked.length || (picked.length === 1 && picked[0] === '')) return null;
    for (var i = 0; i < picked.length; i++) {
      var hit = false;
      for (var j = 0; j < correct.length; j++) {
        if (String(picked[i]) === String(correct[j])) {
          hit = true;
          break;
        }
      }
      if (!hit) return false;
    }
    return picked.length === correct.length;
  }

  function labelOf(el) {
    var attr = el.getAttribute('data-lms-label');
    if (attr) return trimTo(attr, 120);
    var label = el.closest ? el.closest('label') : null;
    if (label) {
      var labelText = textOf(label);
      if (labelText) return trimTo(labelText, 120);
    }
    return '';
  }

  function record(el) {
    var qid = questionIdOf(el);
    if (!qid) return;
    var container = containerOf(el);
    var now = Date.now();
    var previous = state.items[qid];
    var firstAt = previous && previous.firstAt ? previous.firstAt : now;
    var changes = previous ? previous.changes + 1 : 1;
    var response = responseOf(el);
    state.items[qid] = {
      qid: qid,
      kind: kindOf(el),
      stem: stemOf(container),
      response: response,
      label: labelOf(el),
      isCorrect: judge(el, container, response),
      firstAt: firstAt,
      lastAt: now,
      changes: changes,
      seq: ++state.seq
    };
    state.pending[qid] = true;
    schedule();
  }

  function schedule() {
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(flush, FLUSH_MS);
  }

  function flush() {
    state.timer = null;
    var qids = Object.keys(state.pending);
    if (!qids.length) return;
    if (!student().attempt_id) return;
    if (!window.LMS || typeof window.LMS.log !== 'function') return;
    var items = [];
    for (var i = 0; i < qids.length && items.length < MAX_ITEMS; i++) {
      var item = state.items[qids[i]];
      if (!item) continue;
      delete state.pending[qids[i]];
      var payloadItem = {
        qid: item.qid,
        kind: item.kind,
        response: item.response,
        label: item.label,
        isCorrect: item.isCorrect,
        elapsedMs: item.lastAt - item.firstAt,
        seq: item.seq,
        changes: item.changes
      };
      if (item.stem) payloadItem.stem = item.stem;
      items.push(payloadItem);
    }
    if (!items.length) return;
    try {
      window.LMS.log('answer_detail', {
        schema: SCHEMA,
        collector: COLLECTOR,
        items: items
      });
    } catch (err) {
      /* 上报失败不影响课件本身 */
    }
  }

  function onChange(event) {
    var el = event && event.target;
    if (!el || !el.tagName) return;
    var tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') return;
    var type = el.type || '';
    if (type === 'radio' || type === 'checkbox' || type === 'text' || tag === 'SELECT' || tag === 'TEXTAREA') {
      record(el);
    }
  }

  function onPageHide() {
    flush();
  }

  function init() {
    document.addEventListener('change', onChange, true);
    document.addEventListener('input', onChange, true);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);

    // 停靠口（与分数监视器的 __LMS_SCORE_WATCHERS__ 同构）：
    // 课件可在运行期主动停掉探针，宿主侧不再收到任何上报。
    try {
      if (!window.__LMS_ANSWER_PROBE_HANDLES__ || Object.prototype.toString.call(window.__LMS_ANSWER_PROBE_HANDLES__) !== '[object Array]') {
        window.__LMS_ANSWER_PROBE_HANDLES__ = [];
      }
      window.__LMS_ANSWER_PROBE_HANDLES__.push({
        stop: function () {
          document.removeEventListener('change', onChange, true);
          document.removeEventListener('input', onChange, true);
          window.removeEventListener('pagehide', onPageHide);
          window.removeEventListener('beforeunload', onPageHide);
          if (state.timer) {
            clearTimeout(state.timer);
            state.timer = null;
          }
          state.pending = {};
        }
      });
    } catch (err) {
      /* noop */
    }

    try {
      console.warn('[native] answer detail probe armed');
    } catch (err) {
      /* noop */
    }
  }

  // 协议适配器（SCORM / xAPI / H5P）已提供权威的逐题交互数据，让位避免重复与冲突。
  if (window.__LMS_ADAPTER_MANAGED__ === true) return;

  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init);
})();`;
