import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { BRIDGE_SDK_CODE } from '../utils/bridge-sdk.js';

/**
 * 迁移 086：自动提交解析顺序。
 * 1. 课件 HTML 显式声明（window/meta/data-*）优先；
 * 2. 宿主注入的 window.__LMS_POLICY__.autoSubmit；
 * 3. 默认关闭。
 */
describe('bridge sdk auto-submit gating', () => {
  const w = window as any;

  function loadSdk(): any {
    delete w.LMS;
    w.__LMS_HOST_ORIGIN__ = 'http://localhost:9000';
    w.__LMS_ENFORCE_ORIGIN__ = false;
    w.__LMS_STUDENT__ = { attempt_id: 'att-sdk-autosubmit' };
    w.__LMS_COURSEWARE__ = { uuid: 'cw-sdk-autosubmit', name: 'SDK 自动提交', protocol: 'html' };
    new Function(BRIDGE_SDK_CODE)();
    return w.LMS;
  }

  function setMeta(content: string): void {
    const meta = document.createElement('meta');
    meta.name = 'lms-auto-submit';
    meta.content = content;
    document.head.appendChild(meta);
  }

  beforeEach(() => {
    document.head.innerHTML = '';
    document.body.innerHTML = '<div></div>';
    document.documentElement.removeAttribute('data-lms-auto-submit');
    delete w.__LMS_AUTO_SUBMIT__;
    delete w.__LMS_POLICY__;
  });

  afterEach(() => {
    delete w.LMS;
    delete w.__LMS_AUTO_SUBMIT__;
    delete w.__LMS_POLICY__;
  });

  it('没有任何声明且宿主策略默认 off → 关闭', () => {
    w.__LMS_POLICY__ = { autoSubmit: 'off' };
    expect(loadSdk().isAutoSubmitEnabled()).toBe(false);
  });

  it('宿主策略 on → 开启', () => {
    w.__LMS_POLICY__ = { autoSubmit: 'on' };
    expect(loadSdk().isAutoSubmitEnabled()).toBe(true);
  });

  it('HTML 显式关闭优先于宿主 on', () => {
    w.__LMS_POLICY__ = { autoSubmit: 'on' };
    setMeta('off');
    expect(loadSdk().isAutoSubmitEnabled()).toBe(false);

    document.head.innerHTML = '';
    document.documentElement.setAttribute('data-lms-auto-submit', 'false');
    delete w.LMS;
    new Function(BRIDGE_SDK_CODE)();
    expect(w.LMS.isAutoSubmitEnabled()).toBe(false);
  });

  it('HTML 显式开启优先于宿主 off', () => {
    w.__LMS_POLICY__ = { autoSubmit: 'off' };
    w.__LMS_AUTO_SUBMIT__ = true;
    expect(loadSdk().isAutoSubmitEnabled()).toBe(true);

    delete w.LMS;
    delete w.__LMS_AUTO_SUBMIT__;
    setMeta('on');
    new Function(BRIDGE_SDK_CODE)();
    expect(w.LMS.isAutoSubmitEnabled()).toBe(true);
  });
});
