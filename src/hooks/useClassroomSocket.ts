import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { FrontendAPIService } from '../services/frontend-api';
import { SocketService, setSocketInstance } from '../services/socket-service';
import {
  CLASSROOM_NOTICE_BROADCAST_EVENT,
  type ClassroomNoticeBroadcastPayload,
} from '../services/classroom-sync-channel';
import { UIService } from '../services/ui-service';
import { StorageService } from '../services/storage-service';
import { whiteboardViewStore } from '../store/whiteboardViewStore';
import { pointsLedgerStore } from '../store/pointsLedgerStore';
import { appStore } from '../store/appStore';
import { whiteboardEventSlot } from '../features/whiteboard/events';
import { errorStore } from '../store/errorStore';
import { EVALUATION_CONFIGS, type EvaluationRating } from '../features/whiteboard/services/fair-picker-engine';
import type { Lesson, StudentType } from '../types/app';
import type { StackDirection } from '../features/whiteboard/utils/auto-tiling';
import type { TilingLayoutEntry } from '../features/whiteboard/core/tiling-protocol';

/** 与 useSessionSlice 同口径：教师账号打开的学生演示 Tab 也算学生端 */
function isStudentLiveTab(): boolean {
  return (
    typeof window !== 'undefined' &&
    (new URLSearchParams(window.location.search).get('mode') === 'student_live' ||
      window.location.hash.includes('student_live'))
  );
}

export interface UseClassroomSocketOptions {
  session: any;
  host: any;
  activeRole: 'teacher' | 'student';
  activeStudentId: string | null;
  selectedLesson: string | null;
  activeSegmentId: string | null;
  studentViewStatus: 'dashboard' | 'lesson' | 'assignment';
  lang: 'zh' | 'en';
  students: StudentType[];
  addToast: (title: string, msg: string, type: 'info' | 'success' | 'warning' | 'error') => void;
  setOnlineStudentIds: (ids: string[]) => void;
  setActiveStudentLessons: (map: Record<string, string>) => void;
  setLessons: (updater: (prev: Lesson[]) => Lesson[]) => void;
  setActiveSegmentId: (id: string | null) => void;
  setLiveClassStudentProgress: (updater: (prev: any[]) => any[]) => void;
  setLiveClassAcknowledgedMap: (updater: (prev: Map<string, boolean>) => Map<string, boolean>) => void;
  setLiveClassFeed: (updater: (prev: any[]) => any[]) => void;
  setSelectedLesson: (id: string | null) => void;
  setStudentViewStatus: (status: 'dashboard' | 'lesson' | 'assignment') => void;
  studentLessonTab: 'whiteboard' | 'courseware' | 'assignment' | 'xuean';
  setStudentLessonTab: (tab: 'whiteboard' | 'courseware' | 'assignment' | 'xuean') => void;
  /** 当前打开的作业（教师最大化打断作业工作区时需暂存并在退出后写回） */
  selectedAssignment: any | null;
  setSelectedAssignment: (assignment: any | null) => void;
  setLocalProgressPercent: (percent: number) => void;
  fetchStudentDashboard: (id: string) => Promise<void> | void;
  fetchStudents: () => Promise<void> | void;
  fetchElements: (roomId: string) => Promise<void> | void;
  setPickedAlertData?: (data: { studentId: string; studentName: string; rollcallId?: string } | null) => void;
  setPickedAnnouncement?: (data: { studentName: string; studentId: string } | null) => void;
  /**
   * 学生课节进度广播：用于教师端已加载的进度视图（如班级花名册）就地刷新。
   * 课堂大屏的实时进度由 setLiveClassStudentProgress 单独维护。
   */
  onStudentProgressUpdated?: (data: {
    studentId: string;
    lessonId?: string;
    progressPercent: number;
    completed: boolean;
    verified?: boolean;
  }) => void;
}

export function useClassroomSocket(options: UseClassroomSocketOptions) {
  const {
    session,
    host,
    activeRole,
    activeStudentId,
    selectedLesson,
    activeSegmentId,
    studentViewStatus,
    lang,
    students,
    addToast,
    setOnlineStudentIds,
    setActiveStudentLessons,
    setLessons,
    setActiveSegmentId,
    setLiveClassStudentProgress,
    setLiveClassAcknowledgedMap,
    setLiveClassFeed,
    setSelectedLesson,
    setStudentViewStatus,
    studentLessonTab,
    setStudentLessonTab,
    selectedAssignment,
    setSelectedAssignment,
    setLocalProgressPercent,
    fetchStudentDashboard,
    fetchStudents,
    fetchElements,
    setPickedAlertData,
    setPickedAnnouncement,
    onStudentProgressUpdated,
  } = options;

  const socketRef = useRef<any>(null);
  const activeRoleRef = useRef(activeRole);
  const activeStudentIdRef = useRef(activeStudentId);
  const langRef = useRef(lang);
  const studentsRef = useRef(students);
  const addToastRef = useRef(addToast);
  const selectedLessonRef = useRef(selectedLesson);
  const activeSegmentIdRef = useRef(activeSegmentId);
  const selectedAssignmentRef = useRef<any>(null);
  const studentViewStatusRef = useRef(studentViewStatus);
  // 抽人事件去重：key = `${studentId}:${pickedTime}` → 首次收到的时间戳。
  // 服务端历史版本对同一事件三重投递（房间+班级+全局），白板 rollcall 也可能独立补发；
  // 10s 短窗内相同 (studentId, pickedTime) 只触发一次弹窗/toast，live feed 不去重（id 天然含 pickedTime）。
  const pickedDedupRef = useRef<Map<string, number>>(new Map());
  const studentLessonTabRef = useRef(studentLessonTab);
  const setPickedAlertDataRef = useRef(setPickedAlertData);
  const setPickedAnnouncementRef = useRef(setPickedAnnouncement);
  const onStudentProgressUpdatedRef = useRef(onStudentProgressUpdated);
  /**
   * 被教师「最大化视图」打断前的学生视图。
   * 教师在互动课堂里最大化组件时会把学生强行拉到该课节的白板全屏，
   * 退出最大化后按这里记录的信息原路返回。
   */
  const interruptedViewRef = useRef<{
    viewStatus: 'dashboard' | 'lesson' | 'assignment';
    lessonTab: 'whiteboard' | 'courseware' | 'assignment' | 'xuean';
    lessonId: string | null;
    assignment: any | null;
  } | null>(null);

  useEffect(() => {
    activeRoleRef.current = activeRole;
  }, [activeRole]);
  useEffect(() => {
    activeStudentIdRef.current = activeStudentId;
  }, [activeStudentId]);
  useEffect(() => {
    langRef.current = lang;
  }, [lang]);
  useEffect(() => {
    studentsRef.current = students;
  }, [students]);
  useEffect(() => {
    addToastRef.current = addToast;
  }, [addToast]);
  useEffect(() => {
    selectedLessonRef.current = selectedLesson;
  }, [selectedLesson]);
  useEffect(() => {
    activeSegmentIdRef.current = activeSegmentId;
  }, [activeSegmentId]);
  useEffect(() => {
    studentViewStatusRef.current = studentViewStatus;
  }, [studentViewStatus]);
  useEffect(() => {
    studentLessonTabRef.current = studentLessonTab;
  }, [studentLessonTab]);
  useEffect(() => {
    selectedAssignmentRef.current = selectedAssignment;
  }, [selectedAssignment]);
  useEffect(() => {
    setPickedAlertDataRef.current = setPickedAlertData;
  }, [setPickedAlertData]);
  useEffect(() => {
    setPickedAnnouncementRef.current = setPickedAnnouncement;
  }, [setPickedAnnouncement]);
  useEffect(() => {
    onStudentProgressUpdatedRef.current = onStudentProgressUpdated;
  }, [onStudentProgressUpdated]);
  const hasSession = Boolean(session);
  const sessionRole = session?.role;
  const sessionIdentityKey = session ? `${session.role}:${session.userId ?? ''}:${session.studentId ?? ''}` : '';

  // Main Socket Connection & Event Registration
  useEffect(() => {
    if (!hasSession) return;
    const socket = io();
    socketRef.current = socket;
    setSocketInstance(socket);

    // Initialize frontend PluginHost services after socket connection
    if (!host.isInitialized()) {
      host.initialize(
        new FrontendAPIService(),
        new SocketService(socket),
        new UIService(addToastRef.current),
        new StorageService('__app__'),
      );
    }

    const syncPresenceAndRooms = () => {
      // Join global whiteboard broadcast room
      socket.emit('join-room', 'whiteboard-broadcast');

      /**
       * 教师端也要加入**当前所教班级**的房间。
       *
       * 此前班级房间只有学生在 `register-student` 时加入（服务端 `presence.ts`），
       * 于是投 `class-<classId>` 的事件一律到不了教师。而有两类事件恰好是
       * 「教师自己既产生又需要看到」的：
       *   - `classroom:icebreaker_updated` —— 破冰心情统计只有教师端的
       *     `PreClassDiagnosticHub` 会展示（学生只负责打卡）；
       *   - `classroom:groups_changed` / `classroom:stage_changed` 的班级兜底分支。
       *
       * 读 store 而非加 prop：这是「当前视图」而非会话属性；`join-room` 是通用的，
       * 服务端无需为教师新增分支。
       *
       * 已知取舍：服务端没有通用的 `leave-room`，教师切换班级时会累积旧班级房间。
       * 由于消费端一律按 `classId` 过滤，功能上无影响，故不为此新增服务端接口。
       */
      const liveClassId = appStore.getState().liveClassSelectedClassId;
      if (activeRoleRef.current === 'teacher' && liveClassId) {
        socket.emit('join-room', `class-${liveClassId}`);
      }

      // Register student presence if active role is student
      if (activeRoleRef.current === 'student' && activeStudentIdRef.current) {
        socket.emit('register-student', {
          studentId: activeStudentIdRef.current,
          name:
            studentsRef.current.find((s) => s.id === activeStudentIdRef.current)?.name || activeStudentIdRef.current,
        });

        if (studentViewStatusRef.current === 'lesson' && selectedLessonRef.current) {
          socket.emit('enter-lesson', {
            studentId: activeStudentIdRef.current,
            lessonId: selectedLessonRef.current,
          });
        }
      } else {
        // Teacher / admin: actively request latest presence snapshot
        socket.emit('request-presence');
      }
    };

    // Initial presence sync
    syncPresenceAndRooms();

    socket.on(
      'presence-update',
      (data: { onlineStudentIds: string[]; activeStudentLessons: Record<string, string> }) => {
        setOnlineStudentIds(data.onlineStudentIds);
        setActiveStudentLessons(data.activeStudentLessons);
      },
    );

    socket.on('lesson-progress-mode-changed', (data: any) => {
      const { lessonId, progressMode, progressConditions } = data;
      setLessons((prev) =>
        prev.map((l) => {
          if (l.id === lessonId) {
            return {
              ...l,
              progress_mode: progressMode,
              progress_conditions: progressConditions,
            };
          }
          return l;
        }),
      );
    });

    socket.on('student-active-segment-changed', (data: any) => {
      const { activeSegmentId } = data;
      setActiveSegmentId(activeSegmentId);
    });

    socket.on('segment-gate-changed', (data: any) => {
      window.dispatchEvent(new CustomEvent('openlearn:segment-gate-changed', { detail: data }));
    });

    socket.on('student-pinged', (data: any) => {
      const msg =
        data.message ||
        (langRef.current === 'zh'
          ? '⚠️ 学习进度预警：老师注意到您的进度有些落后，请抓紧时间跟上！'
          : '⚠️ Progress Alert: The teacher noticed you are falling behind. Please keep up!');
      addToast(langRef.current === 'zh' ? '⚠️ 学习进度预警' : '⚠️ Progress Warning', msg, 'warning');
    });

    // IL02M5：教师→学生单向文本通知。服务端已按 lessonId/classId 限定房间，
    // 客户端只再做一次角色过滤，避免教师自己的主控端也弹一遍。
    socket.on(CLASSROOM_NOTICE_BROADCAST_EVENT, (data: ClassroomNoticeBroadcastPayload) => {
      if (!data || typeof data.message !== 'string' || !data.message.trim()) return;
      if (activeRoleRef.current !== 'student' && sessionRole !== 'student' && !isStudentLiveTab()) return;
      const label =
        data.noticeType === 'homework'
          ? langRef.current === 'zh'
            ? '📢 课后作业通知'
            : '📢 Homework Notice'
          : langRef.current === 'zh'
            ? '📢 课前热身提示'
            : '📢 Warm-up Notice';
      const replaySuffix = data.replay ? (langRef.current === 'zh' ? '（重连补发）' : ' (replayed)') : '';
      addToastRef.current(label, `${data.message}${replaySuffix}`, data.noticeType === 'homework' ? 'warning' : 'info');
    });

    socket.on('student-progress-updated', (data: any) => {
      const { studentId, lessonId, progressPercent, completed } = data;
      setLiveClassStudentProgress((prev) => {
        const index = prev.findIndex((p) => p.student_id === studentId);
        if (index !== -1) {
          const next = [...prev];
          next[index] = {
            ...next[index],
            progress_percent: progressPercent,
            completed: completed ? 1 : 0,
          };
          return next;
        } else {
          return [
            ...prev,
            {
              student_id: studentId,
              progress_percent: progressPercent,
              completed: completed ? 1 : 0,
            },
          ];
        }
      });
      // 教师端班级花名册等已加载视图同步刷新（未加载过的学生由消费方自行忽略）
      onStudentProgressUpdatedRef.current?.({
        studentId,
        lessonId,
        progressPercent,
        completed: !!completed,
        verified: data.verified === true,
      });
    });

    socket.on(
      'student-error-alert',
      (data: {
        studentId: string;
        studentName?: string;
        lessonId?: string | null;
        classId?: string | null;
        error: any;
      }) => {
        if (!data || !data.error) return;

        // 仅教师或管理员端接收并感知学生异常
        if (activeRoleRef.current === 'teacher' || session?.role === 'administrator') {
          errorStore.getState().addStudentError({
            ...data.error,
            studentId: data.studentId,
            studentName: data.studentName || data.studentId,
            lessonId: data.lessonId,
            classId: data.classId,
          });

          const studentLabel = data.studentName ? `${data.studentName} (${data.studentId})` : data.studentId;
          addToast(
            langRef.current === 'zh' ? '学生端异常提醒' : 'Student Exception Alert',
            `${studentLabel}: ${data.error.title || data.error.message}`,
            'warning',
          );
        }
      },
    );

    socket.on('assignment-graded-toast', (data: any) => {
      if (
        activeRoleRef.current === 'student' &&
        activeStudentIdRef.current &&
        data.studentId === activeStudentIdRef.current
      ) {
        const titleText = data.assignmentTitle || data.assignmentId;
        const msg =
          langRef.current === 'zh'
            ? `您的作业"${titleText}"已完成评分！得分：${data.score}%。建议反馈已收到，快去查看。`
            : `Your assignment "${titleText}" was graded. Score: ${data.score}%. Tutoring feedback has been posted.`;

        addToast(langRef.current === 'zh' ? '🎓 作业已评分' : '🎓 Assignment Graded', msg, 'success');

        fetchStudentDashboard(activeStudentIdRef.current);
      }
    });

    socket.on('student-picked', (data: any) => {
      // 短窗去重：同一 (studentId, pickedTime) 10s 内只处理一次弹窗/播报
      const dedupKey = `${data.studentId}:${data.pickedTime ?? ''}`;
      const now = Date.now();
      const firstSeen = pickedDedupRef.current.get(dedupKey);
      const isDuplicate = firstSeen !== undefined && now - firstSeen < 10_000;
      if (!isDuplicate) {
        pickedDedupRef.current.set(dedupKey, now);
        for (const [k, t] of pickedDedupRef.current) {
          if (now - t >= 10_000) pickedDedupRef.current.delete(k);
        }
      }

      const currentStudentId = activeStudentIdRef.current;
      const isCurrentStudent =
        activeRoleRef.current === 'student' && currentStudentId && data.studentId === currentStudentId;

      if (isCurrentStudent && currentStudentId && !isDuplicate) {
        // 1. 被抽中的学生：屏幕级强提示（全屏抽中弹窗 + 提示音效 + 强提醒Toast）。
        //    刻意不写入通知消息列表——点名是即时互动，需要的是屏幕级提醒而非铃铛里的一条静默记录。
        setPickedAlertDataRef.current?.({
          studentId: data.studentId,
          studentName: data.studentName,
          rollcallId: data.rollcallId,
        });

        const msg =
          langRef.current === 'zh'
            ? `闪电警报！您已被老师在课程随机抽问中抽中！请立即集中注意力参与课堂回答。`
            : `Attention alert! You have been randomly picked by the teacher! Please pay immediate attention.`;

        addToast(langRef.current === 'zh' ? '⚡️ 闪电抽问：老师抽中了你！' : '⚡️ Classroom Pick Alert', msg, 'warning');

        fetchStudentDashboard(currentStudentId);
      } else if (activeRoleRef.current === 'student' && !isCurrentStudent && !isDuplicate) {
        // 2. 全班其他学生：向全班提示被抽中的学生
        const studentName = data.studentName || '同学';
        setPickedAnnouncementRef.current?.({ studentName, studentId: data.studentId });
        const msg =
          langRef.current === 'zh'
            ? `老师在课堂中随机抽中了【${studentName}】同学回答问题！`
            : `Teacher randomly selected [${studentName}] to answer!`;

        addToast(langRef.current === 'zh' ? '🎯 课堂随机抽问' : '🎯 Classroom Random Pick', msg, 'info');
      }

      setLiveClassFeed((prev) => [
        {
          id: `feed-pick-${data.studentId}-${data.pickedTime || Date.now()}`,
          time: new Date(data.pickedTime || Date.now()).toLocaleTimeString(),
          type: 'picked',
          message:
            langRef.current === 'zh'
              ? `点名互动：随机抽中学生【${data.studentName}】。`
              : `Classroom Pick: Randomly selected student "${data.studentName}".`,
        },
        ...prev,
      ]);
    });

    /**
     * 点名评价 / 金币到账。
     *
     * 此前服务端一直在发这两个事件，但前端**零监听** —— 教师给学生评价并发金币，
     * 学生端一条提示都收不到（只能靠白板刷新看到徽章，拿不到「奖励到账」的反馈）。
     *
     * 刻意**只订阅 `rollcall:evaluated`**：它与 `student:coins_awarded` 在服务端
     * 同一个 `if (io)` 块里为同一次动作发出，payload 更完整（含 rating/badge）。
     * 同时订阅两者会让同一次奖励弹两次提示。
     */
    socket.on('rollcall:evaluated', (data: any) => {
      if (activeRoleRef.current !== 'student') return;
      // 跨课节过滤（事件投递到常驻课堂广播房间，会覆盖全平台客户端）
      if (data?.lessonId && selectedLessonRef.current && data.lessonId !== selectedLessonRef.current) return;

      const isMe = !!activeStudentIdRef.current && data?.studentId === activeStudentIdRef.current;
      const isZh = langRef.current === 'zh';
      // 评价的徽章/文案直接复用点名引擎的配置，避免两处标签各写一份而漂移
      const cfg = EVALUATION_CONFIGS[data?.rating as EvaluationRating];
      if (!cfg) return;

      if (isMe) {
        // 被评价者：奖励到账是明确的正反馈，给足存在感
        addToast(
          isZh
            ? `${cfg.badge} ${cfg.label} +${data.rewardCoins} 金币`
            : `${cfg.badge} ${cfg.labelEn} +${data.rewardCoins} coins`,
          isZh
            ? `老师在随机抽问中给了你「${cfg.label}」的评价，成长金币 +${data.rewardCoins} 已到账！`
            : `The teacher rated you "${cfg.labelEn}" in the random pick. +${data.rewardCoins} growth coins credited!`,
          'success',
        );
        if (activeStudentIdRef.current) {
          fetchStudentDashboard(activeStudentIdRef.current);
        }
      } else {
        // 全班其他学生：轻量播报，维持课堂的公开感
        addToast(
          isZh ? `${cfg.badge} 课堂表现评定` : `${cfg.badge} Classroom Evaluation`,
          isZh
            ? `老师给【${data.studentName || '某位同学'}】评了「${cfg.label}」。`
            : `The teacher rated "${data.studentName || 'a student'}" as "${cfg.labelEn}".`,
          'info',
        );
      }

      setLiveClassFeed((prev) => [
        {
          id: `feed-eval-${data.rollcallId || data.studentId}-${data.timestamp || Date.now()}`,
          time: new Date(data.timestamp || Date.now()).toLocaleTimeString(),
          type: 'picked',
          message: isZh
            ? `点名评价：${data.studentName || '学生'} 获评「${cfg.label}」+${data.rewardCoins}金币。`
            : `Roll-call evaluation: "${data.studentName || 'a student'}" rated ${cfg.labelEn} +${data.rewardCoins} coins.`,
        },
        ...prev,
      ]);
    });

    /**
     * 积分台账变更（`points.awarded` → `classroom:points_awarded`）。
     *
     * 该事件此前**全平台零监听**，后果是：
     *  - 被加分的学生端收不到任何提示；
     *  - 教师在自己已打开的「成长档案 / 积分榜」里加分后界面不刷新 ——
     *    提示说「已发放」，数字却还是旧的。
     *
     * 事件是**全局广播**（积分是账户级事实、不隶属某一课节），所以：
     *  - 只有**被加分的那个学生**会收到 toast（否则全平台都会弹，纯噪音）；
     *  - 所有人都把事件写进 `pointsLedgerStore`，供已打开的积分类 UI 自行 refetch。
     */
    socket.on('classroom:points_awarded', (data: any) => {
      if (!data?.studentId) return;
      const isZh = langRef.current === 'zh';
      const delta = Number(data.deltaPoints) || 0;

      pointsLedgerStore.getState().record({
        studentId: data.studentId,
        classId: data.classId ?? '',
        deltaPoints: delta,
        reason: data.reason ?? '',
        dimensionId: data.dimensionId,
        createdAt: data.createdAt,
      });

      const isMe = !!activeStudentIdRef.current && data.studentId === activeStudentIdRef.current;
      if (isMe) {
        addToast(
          isZh ? (delta >= 0 ? '🎁 获得成长积分' : '📉 积分调整') : delta >= 0 ? 'Points earned' : 'Points adjusted',
          isZh
            ? `${delta >= 0 ? '+' : ''}${delta} 积分${data.reason ? `：${data.reason}` : ''}`
            : `${delta >= 0 ? '+' : ''}${delta} points${data.reason ? `: ${data.reason}` : ''}`,
          delta >= 0 ? 'success' : 'warning',
        );
        if (activeStudentIdRef.current) {
          fetchStudentDashboard(activeStudentIdRef.current);
        }
      }
    });

    socket.on('student-acknowledged', (data: any) => {
      const { studentId } = data;
      setLiveClassAcknowledgedMap((prev) => {
        const next = new Map(prev);
        next.set(studentId, true);
        return next;
      });
      setLiveClassFeed((prev) => [
        {
          id: `feed-ack-${studentId}-${Date.now()}`,
          time: new Date().toLocaleTimeString(),
          type: 'checkin',
          message:
            langRef.current === 'zh'
              ? `学生已确认收到提问点名（学生 ID: ${studentId}）。`
              : `Student acknowledged the classroom call (Student ID: ${studentId}).`,
        },
        ...prev,
      ]);
      fetchStudents();
    });

    socket.on('class-lock-status-changed', (data: any) => {
      const { lessonId, locked, mode, target } = data || {};
      if (activeRoleRef.current === 'student' && activeStudentIdRef.current) {
        const studentId = activeStudentIdRef.current;
        const currentStudents = appStore.getState().students;
        const idx = currentStudents.findIndex((s) => s.id === studentId);
        const updated = idx >= 0 ? { ...currentStudents[idx] } : ({ id: studentId, name: '' } as any);
        updated.locked_lesson_id = locked ? lessonId : null;
        updated.lock_mode = locked ? mode || 'full' : 'full';
        updated.lock_target = locked ? target : null;
        if (idx >= 0) {
          const next = [...currentStudents];
          next[idx] = updated;
          appStore.getState().setStudents(next);
        } else {
          appStore.getState().setStudents([updated]);
        }

        if (locked && lessonId) {
          setSelectedLesson(lessonId);
          setStudentViewStatus('lesson');
          if (target?.tab) {
            setStudentLessonTab(target.tab);
          }
          const isAnswerMode = mode === 'navigation';
          addToast(
            langRef.current === 'zh'
              ? isAnswerMode
                ? '🔒 答题锁定已开启'
                : '🔒 课程已被锁定'
              : isAnswerMode
                ? '🔒 Answer Lock Active'
                : '🔒 Lesson Locked',
            langRef.current === 'zh'
              ? isAnswerMode
                ? '老师已开启答题锁定，请完成作答后提交，暂时无法离开本页。'
                : '老师已锁定当前授课，您将无法切换到其他页面。'
              : isAnswerMode
                ? 'The teacher activated answer lock. Please complete and submit your work on this page.'
                : 'The teacher has locked the active lesson. You cannot leave this page.',
            'info',
          );
        }
        fetchStudentDashboard(studentId);
      } else {
        fetchStudents();
      }
    });

    socket.on(
      'student-lesson-tab-changed',
      (data: { lessonId?: string; tab?: 'whiteboard' | 'courseware' | 'assignment' | 'xuean' }) => {
        if (activeRoleRef.current === 'student' && data?.tab) {
          if (!data.lessonId || data.lessonId === selectedLessonRef.current) {
            setStudentLessonTab(data.tab);
          }
        }
      },
    );

    socket.on('teacher-switched-lesson', (data: { lessonId?: string }) => {
      if (activeRoleRef.current === 'student' && data?.lessonId) {
        setSelectedLesson(data.lessonId);
        setStudentViewStatus('lesson');
      }
    });

    socket.on('whiteboard-sync', (data: any) => {
      const { roomId, type } = data || {};
      if (type !== 'refresh' || !roomId) return;
      // 白板刷新事件会经全局广播房间 `whiteboard-broadcast` 推给**所有**已连接客户端
      // （服务端不知道每个客户端当前在看哪个课节），因此这里必须按当前课节做一次过滤：
      // 只处理「正在看的那个课节」的白板刷新。
      // 否则 A 课节的白板变更会把 B 课节的白板内容写进同一个全局 elements 状态里，
      // 两个课节的白板互相覆盖（Issue #222）。
      const currentLesson = selectedLessonRef.current;
      if (currentLesson && currentLesson !== roomId) return;
      fetchElements(roomId);
      if (!currentLesson && activeRoleRef.current === 'student') {
        setSelectedLesson(roomId);
        setStudentViewStatus('lesson');
      }
      // 只加入「当前正在看的」课节房间：加入别的课节房间会收到那个课节的
      // temp-draw / page-change 等实时事件，同样会污染当前白板状态。
      socket.emit('join-room', roomId);
    });

    /**
     * 恢复被「教师最大化视图」打断前的学生视图。
     * 同一次中断只捕获一次，因此反复 maximize 不会覆盖最初的位置。
     */
    const restoreInterruptedView = () => {
      whiteboardViewStore.getState().clearRemoteFullscreen();
      const interrupted = interruptedViewRef.current;
      interruptedViewRef.current = null;
      if (!interrupted) return;
      setStudentLessonTab(interrupted.lessonTab);
      if (interrupted.viewStatus === 'assignment') {
        // 作业对象在中断时被暂存，答题状态（quizStudentAnswers）始终在 App 层，
        // 因此原样回到原来的作业工作区
        setSelectedAssignment(interrupted.assignment ?? null);
        if (interrupted.lessonId) setSelectedLesson(interrupted.lessonId);
        setStudentViewStatus('assignment');
      }
    };

    /**
     * 教师端最大化 / 退出最大化白板组件。
     *
     * 事件由服务端投递到课节房间 **和** 班级房间，因此学生无论处于
     * 课节白板、互动课件、作业标签页还是作业工作区都能收到。
     */
    socket.on(
      'whiteboard-fullscreen-changed',
      (data: { lessonId?: string; elementId?: string | null; mode?: 'board' | 'browser' | 'fill' }) => {
        if (activeRoleRef.current !== 'student') return;
        const targetLesson = data?.lessonId;
        const elementId = data?.elementId ?? null;
        // 三种全屏独立记录：退出其中一种不应影响另一种；缺省归 board 兼容旧服务端
        const mode = data?.mode ?? 'board';
        const store = whiteboardViewStore.getState();

        if (!elementId) {
          // 教师退出该模式的全屏（或离开白板 / 元素被删 / 重连兜底）：原路返回
          if (mode === 'fill') {
            // 铺满白板不切换标签页、不改写作业上下文，没有可恢复的被打断视图
            store.setRemoteFillElementId(null);
            return;
          }
          if (mode === 'browser') {
            store.setRemoteBrowserFullscreenElementId(null);
            if (!store.remoteFullscreenElementId) restoreInterruptedView();
            return;
          }
          restoreInterruptedView();
          return;
        }
        if (!targetLesson) return;

        // 仅在学生确实在听这节授课时才打断：
        //  - 课节视图：必须是同一节课（避免把自学另一节课的学生拉走）
        //  - 作业工作区：不论手上是哪份作业（含从学习面板直接打开的）
        // 停留在学习面板的学生不打扰。
        const viewStatus = studentViewStatusRef.current;
        const isAttending =
          viewStatus === 'lesson' ? selectedLessonRef.current === targetLesson : viewStatus === 'assignment';
        if (!isAttending) return;

        if (mode === 'fill') {
          // 铺满白板是白板画布内的叠加视图：只记录远程 id，
          // 不捕获/恢复被中断的视图，不强制切回白板标签页
          store.setRemoteFillElementId(elementId);
          return;
        }

        if (!store.remoteFullscreenElementId && !store.remoteBrowserFullscreenElementId) {
          interruptedViewRef.current = {
            viewStatus,
            lessonTab: studentLessonTabRef.current,
            lessonId: selectedLessonRef.current,
            // 仅作业工作区需要暂存 / 写回作业上下文
            assignment: viewStatus === 'assignment' ? selectedAssignmentRef.current : null,
          };
        }

        if (mode === 'browser') {
          // 学生端只跟随「占满视口」；浏览器原生全屏是本机权限/体验选择，不代其开启
          store.setRemoteBrowserFullscreenElementId(elementId);
        } else {
          store.setRemoteFullscreenElementId(elementId);
        }
        if (viewStatus === 'assignment') {
          // 清空作业上下文，避免 useAppPolling 同时拉取「作业白板」与「课节白板」
          // 两个房间的 elements 互相覆盖；教师退出时再写回
          setSelectedAssignment(null);
        }
        setSelectedLesson(targetLesson);
        fetchElements(targetLesson);
        setStudentViewStatus('lesson');
        setStudentLessonTab('whiteboard');
      },
    );

    /**
     * 教师端广播的白板**平铺状态**（Issue IL043R）。
     *
     * 只传状态不传几何：学生端收到后用**自己的画布尺寸**重算同一套平铺算法，
     * 避免直接照搬教师的绝对像素而在不同尺寸的屏幕上错位。
     *
     * 与最大化广播一样在 App 层落库：白板组件在学生切到「互动课件 / 作业」标签页时
     * 会卸载，状态留在 store 里，切回白板即可恢复教师的平铺视图。
     */
    socket.on(
      'whiteboard-tiling-changed',
      (data: {
        lessonId?: string;
        enabled?: boolean;
        stackDirection?: StackDirection;
        firstSplit?: 'vertical' | 'horizontal';
        tileOrder?: string[];
        layout?: TilingLayoutEntry[];
      }) => {
        if (activeRoleRef.current !== 'student') return;
        const targetLesson = data?.lessonId;
        if (!targetLesson) return;
        // 只处理「正在看的」那节课：学生可能在自学另一节课时收到别的课节的广播
        if (selectedLessonRef.current !== targetLesson) return;
        whiteboardViewStore.getState().setRemoteTiling({
          lessonId: targetLesson,
          state: {
            enabled: data.enabled === true,
            stackDirection: data.stackDirection,
            firstSplit:
              data.firstSplit === 'vertical' || data.firstSplit === 'horizontal' ? data.firstSplit : undefined,
            tileOrder: Array.isArray(data.tileOrder) ? data.tileOrder : undefined,
            layout: Array.isArray(data.layout) ? data.layout : undefined,
          },
        });
      },
    );

    // 安全网：教师端崩溃 / 断线时收不到「退出最大化」广播，
    // 学生重连后清空远程最大化状态并恢复被打断的视图，避免被永久困在
    // 不可自行退出的全屏里。
    socket.on('connect', () => {
      syncPresenceAndRooms();
      restoreInterruptedView();
      // 断线期间教师可能删除了铺满的组件或退出铺满；fill 没有中断视图可恢复，
      // 直接清空即可，避免学生重连后卡在同步铺满视图
      whiteboardViewStore.getState().setRemoteFillElementId(null);
      // 教师端重连（或首次连上）时把本地当前环节重新广播一次：期间服务端可能
      // 保留着旧会话 / 上次演示的指针，学生会一直停在「请跟随课堂当前环节」。
      if (activeRoleRef.current === 'teacher' && selectedLessonRef.current && activeSegmentIdRef.current) {
        socket.emit('teacher-broadcast-segment', {
          lessonId: selectedLessonRef.current,
          activeSegmentId: activeSegmentIdRef.current,
          // 标记为自动重播：服务端只允许主讲教师覆盖全班指针（协同教师不生效）。
          reconnect: true,
        });
      }
      // v0.6.1 审计 R-4：锁定状态来源是 students[].locked_lesson_id，断线
      // 期间错过的「全班锁定」广播不会因重连自动恢复 —— 重连即重拉学生
      // 状态，使断网/刷新间隙发起的锁定对恢复连接的学生立即生效。
      void Promise.resolve(fetchStudents()).catch(() => {});
      if (activeRoleRef.current === 'student' && activeStudentIdRef.current) {
        void Promise.resolve(fetchStudentDashboard(activeStudentIdRef.current)).catch(() => {});
      }
    });

    const onReconnect = () => {
      syncPresenceAndRooms();
    };
    socket.io?.on('reconnect', onReconnect);

    const ingestQuizAnswered = (data: any) => {
      try {
        if (!data) return;
        whiteboardEventSlot.ingest({
          source: 'widget.quiz',
          type: 'quiz.answered',
          lessonId: data.lessonId,
          elementId: data.elementId,
          studentId: data.studentId,
          studentName: data.studentName,
          payload: {
            answer: data.answer,
            score: typeof data.score === 'number' ? data.score : undefined,
            isCorrect: !!data.isCorrect,
            correctAnswer: data.correctAnswer,
            // Issue #107：索引是权威字段，事件里一并带下来，下游（大屏/AI）不必再猜
            correctIndex: typeof data.correctIndex === 'number' ? data.correctIndex : undefined,
            question: data.question,
            time: data.time,
          },
          raw: data,
        });
      } catch (e) {
        console.error('[useClassroomSocket] quiz.answered ingest failed', e);
      }
    };

    // Quiz 提交 → ingest 到 WhiteboardEventSlot（供 TeacherPanel / AI / 调试面板订阅）
    // v0.6.1 Issue #238：主事件对学生房间脱敏（无 correctAnswer/correctIndex/answer），
    // 教师端改吃 presence-staff 房间的全量镜像事件；学生端只收主事件。
    socket.on('whiteboard-quiz-answered-staff', (data: any) => {
      if (activeRoleRef.current !== 'teacher' && sessionRole !== 'administrator') return;
      ingestQuizAnswered(data);
    });
    socket.on('whiteboard-quiz-answered', (data: any) => {
      // 教师在 lesson 房间也会收到脱敏主事件 —— 避免与 staff 镜像重复 ingest
      if (activeRoleRef.current === 'teacher' || sessionRole === 'administrator') return;
      ingestQuizAnswered(data);
    });

    // 课件 attempt 状态变更（plugin submitScore / LMS Bridge 双路径汇合点）→ ingest 到 WhiteboardEventSlot
    // 服务端由 courseware-service 的 publishAttemptUpdated 广播，类型固定为 log | submit | adopt。
    // 注意 `adopt` 是「student 认领无主 attempt」而不是「课件完成」：`courseware.finished`
    // 只由 iframe 的 LMS_FINISH 消息产生（见 CoursewareHost），这里不能混用。
    socket.on('courseware-attempt-updated', (data: any) => {
      try {
        if (!data || typeof data.attemptId !== 'string') return;
        const submitType =
          data.type === 'log'
            ? 'courseware.event_logged'
            : data.type === 'submit'
              ? 'courseware.submitted'
              : data.type === 'adopt'
                ? 'courseware.adopted'
                : 'courseware.event_logged';
        whiteboardEventSlot.ingest({
          source: 'iframe.bridge',
          type: submitType,
          attemptId: data.attemptId,
          payload: {
            attemptId: data.attemptId,
            attemptType: data.type,
          },
          raw: data,
        });
      } catch (e) {
        console.error('[useClassroomSocket] courseware-attempt-updated ingest failed', e);
      }
    });

    return () => {
      socket.io?.off('reconnect', onReconnect);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [hasSession, sessionIdentityKey, sessionRole, activeRole, activeStudentId]);

  // Student enters/leaves lesson room
  useEffect(() => {
    if (socketRef.current && activeRole === 'student' && activeStudentId) {
      if (studentViewStatus === 'lesson' && selectedLesson) {
        socketRef.current.emit('enter-lesson', {
          studentId: activeStudentId,
          lessonId: selectedLesson,
        });

        fetch(`/api/students/${activeStudentId}/progress`)
          .then((res) => res.json())
          .then((progressData) => {
            if (Array.isArray(progressData)) {
              const currentProg = progressData.find((p: any) => p.lesson_id === selectedLesson);
              setLocalProgressPercent(currentProg ? currentProg.progress_percent : 0);
            }
          })
          .catch(console.error);
      } else {
        socketRef.current.emit('leave-lesson', { studentId: activeStudentId });
      }
    }
  }, [studentViewStatus, selectedLesson, activeRole, activeStudentId]);

  // Teacher broadcasts active segment
  useEffect(() => {
    if (activeRole === 'teacher' && selectedLesson && activeSegmentId && socketRef.current) {
      socketRef.current.emit('teacher-broadcast-segment', {
        lessonId: selectedLesson,
        activeSegmentId,
      });
    }
  }, [activeSegmentId, selectedLesson, activeRole]);

  return {
    socketRef,
  };
}
