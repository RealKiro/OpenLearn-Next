/**
 * ClassroomSyncChannel — 互动课堂跨窗口（教师端 ↔ 学生端弹窗）实时协同通信信道
 *
 * 基于现代浏览器原生 BroadcastChannel API 构建，具备以下核心优势：
 * 1. 同源 0 往返网络延迟（1~5ms 瞬时同步）；
 * 2. 双向互动闭环：教师指令广播与学生端动作即时回传。
 * 2. 双向互动闭环：支持教师端教学指令广播与学生端动作（举手/签到/作答）即时回传。
 */

import type { Socket } from 'socket.io-client';
import { getOptionalSocket, onSocketInstance } from './socket-service';

export interface ClassroomCountdownState {
  lessonId: string | null;
  totalDuration: number;
  timeRemaining: number;
  isRunning: boolean;
  isPaused: boolean;
  label: string;
  endsAt: number | null;
  updatedAt: number;
  /** 教师已关闭倒计时：学生端据此隐藏横幅，直至教师重新发起新一轮倒计时 */
  dismissed?: boolean;
}

export interface ShowcaseDiffBroadcastWork {
  studentId: string;
  studentName: string;
  title: string;
  content: string;
  source?: string;
  tags?: string[];
  accuracyScore?: number;
}

export type ClassroomSyncMessage =
  | { type: 'TEACHER_CHANGE_LESSON'; payload: { lessonId: string | null; classId?: string | null } }
  | { type: 'TEACHER_CHANGE_SEGMENT'; payload: { segmentId: string | null; lessonId?: string | null } }
  | {
      type: 'TEACHER_CHANGE_TAB';
      payload: { tab: 'whiteboard' | 'courseware' | 'assignment' | 'xuean'; lessonId?: string | null };
    }
  | { type: 'TEACHER_LOCK_CLASS'; payload: { locked: boolean; lessonId?: string | null; classId?: string | null } }
  | { type: 'TEACHER_PICK_STUDENT'; payload: { studentId: string; studentName: string } }
  | { type: 'TEACHER_SYNC_TIMER'; payload: { timeRemaining: number; isRunning: boolean; lessonId?: string | null } }
  | { type: 'TEACHER_BROADCAST_COUNTDOWN'; payload: ClassroomCountdownState }
  | { type: 'TEACHER_PING_STUDENT'; payload: { studentId: string; message?: string } }
  | {
      type: 'TEACHER_BROADCAST_FULLSCREEN';
      payload: { elementId: string | null; lessonId?: string; mode: 'board' | 'browser' | 'fill' };
    }
  | {
      type: 'TEACHER_SHOWCASE_DIFF_SYNC';
      payload: {
        lessonId?: string | null;
        selectedIds: string[];
        layout: 'dual' | 'triple' | 'quad';
        works?: ShowcaseDiffBroadcastWork[];
        anonymous?: boolean;
        timestamp: number;
      };
    }
  | {
      type: 'TEACHER_MACRO_NOTIFICATION';
      payload: { lessonId?: string | null; title?: string; message: string; timestamp: number };
    }
  | {
      type: 'GROUP_COLLAB_UPDATED';
      payload: { lessonId: string | null; classId?: string | null; updatedAt: number; galleryMode?: boolean };
    }
  | { type: 'STUDENT_ACKNOWLEDGE_PICK'; payload: { studentId: string } }
  | { type: 'STUDENT_HEARTBEAT'; payload: { studentId: string; timestamp: number } };

export const CLASSROOM_SYNC_CHANNEL_NAME = 'openlearn_live_classroom_sync';

export class ClassroomSyncChannel {
  private channel: BroadcastChannel | null = null;
  private isDestroyed = false;
  private messageListeners: ((msg: ClassroomSyncMessage) => void)[] = [];
  private lessonId: string | null = null;
  private classId: string | null = null;
  /** 当前已挂上 socket 监听的实例；用于识别 socket 被替换后需要换绑 */
  private socketBoundTo: Socket | null = null;
  /** 「socket 就绪」订阅的退订函数 */
  private offSocketReady: (() => void) | null = null;

  private readonly handleRemoteSync = (data: { lessonId?: string; message?: ClassroomSyncMessage }) => {
    if (this.isDestroyed || !data?.message) return;
    if (this.lessonId && data.lessonId && data.lessonId !== this.lessonId) return;
    this.emitToListeners(data.message);
  };

  constructor(channelName: string = CLASSROOM_SYNC_CHANNEL_NAME, lessonId?: string | null, classId?: string | null) {
    this.lessonId = lessonId || null;
    this.classId = classId || null;

    // 1. 本地同机 BroadcastChannel
    if (typeof window !== 'undefined' && typeof window.BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(channelName);
      this.channel.onmessage = (event: MessageEvent<ClassroomSyncMessage>) => {
        if (this.isDestroyed || !event.data) return;
        this.emitToListeners(event.data);
      };
    }

    // 2. 远端跨机 Socket.IO
    //
    //    这里**不能**在构造时 `getOptionalSocket()` 取一次：socket 由
    //    `useClassroomSocket` 的 effect 注入，而 React 的 passive effect 是
    //    子先于父执行的 —— 在子组件 effect 里构造 channel 时 socket 必然还是 null，
    //    于是监听**永久缺失且不报错**。而 `postMessage` 每次都重新取 socket，
    //    症状是「发正常、收静默失效」这种不对称故障，且同机多标签页因
    //    BroadcastChannel 是独立通路而完全看不出来。
    //
    //    改为订阅「socket 就绪」：已就绪则立即绑定，否则等它出现时再绑定。
    this.offSocketReady = onSocketInstance(() => this.ensureSocketBound());
  }

  /**
   * 幂等地把远端监听挂到当前 socket 上。
   *
   * 两条触发路径：
   * - `onSocketInstance` 回调 —— 覆盖「socket 后于 channel 出现」；
   * - `onMessage` / `postMessage` —— 覆盖「socket 实例被替换（重连换实例）」。
   */
  private ensureSocketBound(): void {
    if (this.isDestroyed) return;
    const socket = getOptionalSocket();
    if (!socket || socket === this.socketBoundTo) return;
    this.unbindSocket();
    socket.on('classroom:sync_message', this.handleRemoteSync);
    this.socketBoundTo = socket;
  }

  private unbindSocket(): void {
    if (this.socketBoundTo) {
      this.socketBoundTo.off('classroom:sync_message', this.handleRemoteSync);
      this.socketBoundTo = null;
    }
  }

  public setLessonContext(lessonId: string | null, classId?: string | null): void {
    this.lessonId = lessonId;
    if (classId !== undefined) this.classId = classId;
  }

  private emitToListeners(msg: ClassroomSyncMessage): void {
    this.messageListeners.forEach((listener) => {
      try {
        listener(msg);
      } catch (e) {
        console.error('[ClassroomSyncChannel] Listener error:', e);
      }
    });
  }

  /**
   * 注册消息监听器
   */
  public onMessage(listener: (msg: ClassroomSyncMessage) => void): () => void {
    this.ensureSocketBound();
    this.messageListeners.push(listener);
    return () => {
      this.messageListeners = this.messageListeners.filter((l) => l !== listener);
    };
  }

  /**
   * 发送同步消息（同机 BroadcastChannel + 远程跨机 Socket.IO 双轨广播）
   */
  public postMessage(msg: ClassroomSyncMessage): void {
    if (this.isDestroyed) return;
    this.ensureSocketBound();
    if (this.channel) {
      try {
        this.channel.postMessage(msg);
      } catch (e) {
        console.warn('[ClassroomSyncChannel] Failed to post message to BroadcastChannel:', e);
      }
    }

    const socket = getOptionalSocket();
    if (socket && this.lessonId) {
      try {
        socket.emit('teacher-sync-message', {
          lessonId: this.lessonId,
          message: msg,
        });
      } catch (e) {
        console.warn('[ClassroomSyncChannel] Failed to emit socket sync message:', e);
      }
    }
  }

  // ── 教师端快捷广播方法 ───────────────────────────────────────────────

  public broadcastChangeLesson(lessonId: string | null): void {
    this.lessonId = lessonId;
    this.postMessage({ type: 'TEACHER_CHANGE_LESSON', payload: { lessonId, classId: this.classId } });
    const socket = getOptionalSocket();
    if (socket && lessonId) {
      socket.emit('teacher-broadcast-lesson', { lessonId, classId: this.classId });
    }
  }

  public broadcastChangeSegment(segmentId: string | null): void {
    this.postMessage({ type: 'TEACHER_CHANGE_SEGMENT', payload: { segmentId, lessonId: this.lessonId } });
    const socket = getOptionalSocket();
    if (socket && this.lessonId && segmentId) {
      socket.emit('teacher-broadcast-segment', { lessonId: this.lessonId, activeSegmentId: segmentId });
    }
  }

  public broadcastChangeTab(tab: 'whiteboard' | 'courseware' | 'assignment' | 'xuean'): void {
    this.postMessage({ type: 'TEACHER_CHANGE_TAB', payload: { tab, lessonId: this.lessonId } });
    const socket = getOptionalSocket();
    if (socket && this.lessonId) {
      socket.emit('teacher-broadcast-tab', { lessonId: this.lessonId, tab });
    }
  }

  public broadcastLockClass(locked: boolean): void {
    this.postMessage({
      type: 'TEACHER_LOCK_CLASS',
      payload: { locked, lessonId: this.lessonId, classId: this.classId },
    });
    const socket = getOptionalSocket();
    if (socket && this.lessonId) {
      socket.emit('teacher-broadcast-lock', { lessonId: this.lessonId, locked, classId: this.classId });
    }
  }

  public broadcastPickStudent(studentId: string, studentName: string): void {
    this.postMessage({ type: 'TEACHER_PICK_STUDENT', payload: { studentId, studentName } });
    const socket = getOptionalSocket();
    if (socket) {
      socket.emit('teacher-pick-student', {
        studentId,
        studentName,
        lessonId: this.lessonId,
        classId: this.classId,
      });
    }
  }

  public broadcastSyncTimer(timeRemaining: number, isRunning: boolean): void {
    this.postMessage({ type: 'TEACHER_SYNC_TIMER', payload: { timeRemaining, isRunning, lessonId: this.lessonId } });
  }

  public broadcastCountdown(countdown: ClassroomCountdownState): void {
    this.postMessage({ type: 'TEACHER_BROADCAST_COUNTDOWN', payload: countdown });
    // Also post legacy sync timer for backward compatibility
    this.broadcastSyncTimer(countdown.timeRemaining, countdown.isRunning);
  }

  public broadcastPingStudent(studentId: string, message?: string): void {
    this.postMessage({ type: 'TEACHER_PING_STUDENT', payload: { studentId, message } });
    const socket = getOptionalSocket();
    if (socket && this.lessonId) {
      socket.emit('teacher-ping-student', { studentId, lessonId: this.lessonId, message });
    }
  }

  public broadcastFullscreen(
    elementId: string | null,
    lessonId?: string,
    mode: 'board' | 'browser' | 'fill' = 'board',
  ): void {
    const targetLesson = lessonId || this.lessonId || undefined;
    this.postMessage({
      type: 'TEACHER_BROADCAST_FULLSCREEN',
      payload: { elementId, lessonId: targetLesson, mode },
    });
    const socket = getOptionalSocket();
    if (socket && targetLesson) {
      socket.emit('teacher-broadcast-fullscreen', {
        elementId,
        lessonId: targetLesson,
        classId: this.classId,
        mode,
      });
    }
  }

  public broadcastShowcaseDiff(data: {
    selectedIds: string[];
    layout: 'dual' | 'triple' | 'quad';
    works?: ShowcaseDiffBroadcastWork[];
    anonymous?: boolean;
  }): void {
    this.postMessage({
      type: 'TEACHER_SHOWCASE_DIFF_SYNC',
      payload: {
        lessonId: this.lessonId,
        selectedIds: data.selectedIds,
        layout: data.layout,
        works: data.works,
        anonymous: data.anonymous,
        timestamp: Date.now(),
      },
    });
  }

  public broadcastMacroNotification(message: string, title?: string): void {
    this.postMessage({
      type: 'TEACHER_MACRO_NOTIFICATION',
      payload: {
        lessonId: this.lessonId,
        title,
        message,
        timestamp: Date.now(),
      },
    });
  }

  public broadcastGroupCollabUpdated(galleryMode?: boolean): void {
    this.postMessage({
      type: 'GROUP_COLLAB_UPDATED',
      payload: {
        lessonId: this.lessonId,
        classId: this.classId,
        updatedAt: Date.now(),
        galleryMode,
      },
    });
  }

  // ── 学生端快捷回传方法 ───────────────────────────────────────────────

  public acknowledgePick(studentId: string): void {
    this.postMessage({ type: 'STUDENT_ACKNOWLEDGE_PICK', payload: { studentId } });
    const socket = getOptionalSocket();
    if (socket) {
      socket.emit('student-acknowledge-pick', { studentId, lessonId: this.lessonId });
    }
  }

  public sendHeartbeat(studentId: string): void {
    this.postMessage({ type: 'STUDENT_HEARTBEAT', payload: { studentId, timestamp: Date.now() } });
  }

  /**
   * 销毁信道连接
   */
  public destroy(): void {
    this.isDestroyed = true;
    this.messageListeners = [];
    this.offSocketReady?.();
    this.offSocketReady = null;
    this.unbindSocket();
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
  }
}

// ── IL02M5：教师→学生单向文本通知 ───────────────────────────────────
// 与主课堂共用一个 Socket.IO 连接，只是事件名独立（不走 classroom:sync_message
// 的教学指令总线），服务端落库后再向课节 + 班级房间广播。

export const TEACHER_BROADCAST_NOTICE_EVENT = 'teacher-broadcast-notice';
export const CLASSROOM_NOTICE_BROADCAST_EVENT = 'classroom:notice_broadcast';

export type ClassroomNoticeType = 'preclass' | 'homework';

export interface ClassroomNoticeBroadcastPayload {
  id: string;
  lessonId: string;
  classId: string | null;
  noticeType: ClassroomNoticeType;
  message: string;
  createdAt: number;
  /** 断线重进课节时的补发，与实时广播区分展示 */
  replay?: boolean;
}

export interface ClassroomNoticeAck {
  ok: boolean;
  id?: string;
  deliveredTo?: number;
  error?: string;
  code?: string;
}

export interface BroadcastNoticeResult {
  ok: boolean;
  deliveredTo: number;
  error?: string;
}

const NOTICE_ACK_TIMEOUT_MS = 2500;

/**
 * 发一条教师通知并等待服务端 ack。ack 携带的是服务端按在场 socket 统计的
 * 实际送达人数，而不是班级花名册人数；超时/断线如实返回失败，供教师端提示。
 */
export function broadcastTeacherNotice(
  socket: { emit: (event: string, ...args: unknown[]) => unknown } | null | undefined,
  params: { lessonId: string | null; classId: string | null; message: string; noticeType: ClassroomNoticeType },
): Promise<BroadcastNoticeResult> {
  if (!socket || !params.lessonId) {
    return Promise.resolve({ ok: false, deliveredTo: 0, error: 'socket unavailable' });
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: BroadcastNoticeResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, deliveredTo: 0, error: 'ack timeout' }), NOTICE_ACK_TIMEOUT_MS);
    try {
      socket.emit(
        TEACHER_BROADCAST_NOTICE_EVENT,
        { lessonId: params.lessonId, classId: params.classId, message: params.message, type: params.noticeType },
        (ack: ClassroomNoticeAck) => {
          finish(
            ack?.ok
              ? { ok: true, deliveredTo: typeof ack.deliveredTo === 'number' ? ack.deliveredTo : 0 }
              : { ok: false, deliveredTo: 0, error: ack?.error || 'broadcast failed' },
          );
        },
      );
    } catch (e) {
      finish({ ok: false, deliveredTo: 0, error: e instanceof Error ? e.message : 'broadcast failed' });
    }
  });
}
