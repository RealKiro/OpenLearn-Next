import React, { useState, useEffect } from 'react';
import { copyToClipboard } from '../../utils/clipboard';
import {
  Play,
  Users,
  CheckCircle2,
  Clock,
  Sparkles,
  Send,
  Bell,
  ShieldCheck,
  ListChecks,
  Activity,
  Layers,
  KeyRound,
  Copy,
  Check,
  RotateCcw,
  Trash2,
  Edit2,
  Timer,
  Save,
  X,
  ArrowLeft,
} from 'lucide-react';
import type { StudentType } from '../../types/app';
import type { BroadcastNoticeResult } from '../../services/classroom-sync-channel';
import { PreClassDiagnosticHub } from './PreClassDiagnosticHub';
import { PreflightHealthModal } from './PreflightHealthModal';
import { ExtensionPointRenderer } from '../../plugin-host/extension-point-renderer';
import { DEFAULT_SEGMENT_SECONDS, formatSegmentDuration, resolveSegmentDuration } from '../../utils/timeline-duration';

export interface PreClassReadyViewProps {
  selectedLesson: string | null;
  lessonTitle: string;
  selectedClassId: string | null;
  className: string;
  students: StudentType[];
  onlineStudentIds: string[];
  timelineSegments: any[];
  lang: 'zh' | 'en';
  isClassLocked: boolean;
  onToggleClassLock: () => void;
  onStartClass: () => void;
  /** 返回上课门户（起始门户）。课前会话保持未归档，可在门户中继续上课。 */
  onBackToPortal: () => void;
  onPingStudent?: (studentId: string, message?: string) => void;
  onOpenStudentWindow: () => void;
  isStudentWindowOpen: boolean;
  addToast: (title: string, message: string, type?: 'info' | 'success' | 'warning' | 'error') => void;
  /** IL02M5：返回服务端 ack 的真实送达人数；未实现时按「仅记录」降级 */
  onBroadcastNotice?: (msg: string) => Promise<BroadcastNoticeResult> | BroadcastNoticeResult | void;
  onUpdateClassPasscode?: (classId: string, passcode: string | null) => void;
}

export function PreClassReadyView({
  selectedLesson,
  lessonTitle,
  selectedClassId,
  className,
  students,
  onlineStudentIds,
  timelineSegments,
  lang,
  isClassLocked: _isClassLocked,
  onToggleClassLock: _onToggleClassLock,
  onStartClass,
  onBackToPortal,
  onPingStudent,
  onOpenStudentWindow: _onOpenStudentWindow,
  isStudentWindowOpen: _isStudentWindowOpen,
  addToast,
  onBroadcastNotice,
  onUpdateClassPasscode,
}: PreClassReadyViewProps) {
  const [isHealthModalOpen, setIsHealthModalOpen] = useState(false);

  // ── 班级上课临时密码状态管理 ─────────────────────────────────────────────
  const [passcode, setPasscode] = useState<string | null>(null);
  const [passcodeExpiresAt, setPasscodeExpiresAt] = useState<number | null>(null);
  const [isLoadingPasscode, setIsLoadingPasscode] = useState(false);
  const [isEditingPasscode, setIsEditingPasscode] = useState(false);
  const [customPasscodeInput, setCustomPasscodeInput] = useState('');
  const [passcodeDuration, setPasscodeDuration] = useState<'45m' | '2h' | 'today' | 'permanent'>('2h');
  const [isCopied, setIsCopied] = useState(false);
  const [currentTime, setCurrentTime] = useState(Date.now());

  // 1 秒定时器更新当前时间以精确刷新剩余有效秒数
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // 获取班级临时密码数据
  const fetchPasscodeInfo = async () => {
    if (!selectedClassId) {
      setPasscode(null);
      setPasscodeExpiresAt(null);
      return;
    }
    try {
      setIsLoadingPasscode(true);
      const res = await fetch(`/api/classes/${selectedClassId}/passcode`);
      if (res.ok) {
        const data = await res.json();
        setPasscode(data.classPasscode || null);
        setPasscodeExpiresAt(data.expiresAt ?? null);
        setCustomPasscodeInput(data.classPasscode || '');
      }
    } catch (err) {
      console.error('Failed to fetch class passcode info', err);
    } finally {
      setIsLoadingPasscode(false);
    }
  };

  useEffect(() => {
    fetchPasscodeInfo();
  }, [selectedClassId]);

  // 计算过期时间戳辅助函数
  const calculateExpiresAt = (duration: '45m' | '2h' | 'today' | 'permanent'): number | null => {
    const now = Date.now();
    if (duration === '45m') return now + 45 * 60 * 1000;
    if (duration === '2h') return now + 2 * 3600 * 1000;
    if (duration === 'today') {
      const d = new Date();
      d.setHours(23, 59, 59, 999);
      return d.getTime();
    }
    return null; // permanent
  };

  // 保存密码与过期时间
  const handleSavePasscode = async (newCode: string | null, newExpiresAt: number | null) => {
    if (!selectedClassId) return;
    try {
      setIsLoadingPasscode(true);
      const res = await fetch(`/api/classes/${selectedClassId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          class_passcode: newCode,
          class_passcode_expires_at: newExpiresAt,
        }),
      });
      if (res.ok) {
        setPasscode(newCode);
        setPasscodeExpiresAt(newExpiresAt);
        setIsEditingPasscode(false);
        if (onUpdateClassPasscode) {
          onUpdateClassPasscode(selectedClassId, newCode);
        }
        addToast(
          lang === 'zh' ? '班级临时密码已更新' : 'Class Passcode Updated',
          newCode
            ? lang === 'zh'
              ? `已设定班级上课临时密码为 [${newCode}]，学生可凭此密码快速登录。`
              : `Passcode [${newCode}] is now active for this class.`
            : lang === 'zh'
              ? '已清除班级临时密码，学生需使用个人自设密码登录。'
              : 'Passcode cleared. Students will use personal passwords.',
          'success',
        );
      } else {
        addToast(
          lang === 'zh' ? '更新失败' : 'Update Failed',
          lang === 'zh' ? '无法保存班级临时密码，请稍后重试' : 'Could not save class passcode.',
          'error',
        );
      }
    } catch (err) {
      addToast(lang === 'zh' ? '网络错误' : 'Network Error', String(err), 'error');
    } finally {
      setIsLoadingPasscode(false);
    }
  };

  // 随机生成 4 位易读数字临时口令
  const handleGenerateRandomPasscode = () => {
    const pin = Math.floor(1000 + Math.random() * 9000).toString();
    const exp = calculateExpiresAt(passcodeDuration);
    handleSavePasscode(pin, exp);
  };

  // 清除临时密码
  const handleClearPasscode = () => {
    handleSavePasscode(null, null);
  };

  // 复制密码
  const handleCopyPasscode = () => {
    if (!passcode) return;
    void copyToClipboard(passcode);
    setIsCopied(true);
    setTimeout(() => setIsCopied(false), 2000);
    addToast(
      lang === 'zh' ? '已复制临时密码' : 'Copied Passcode',
      lang === 'zh' ? `密码 [${passcode}] 已复制到剪贴板` : `Passcode [${passcode}] copied to clipboard`,
      'info',
    );
  };

  // 有效期与剩余时间计算
  const isPasscodeExpired = Boolean(passcode && passcodeExpiresAt && currentTime > passcodeExpiresAt);
  const remainingSeconds =
    passcodeExpiresAt && !isPasscodeExpired ? Math.max(0, Math.floor((passcodeExpiresAt - currentTime) / 1000)) : 0;

  const formatRemainingTime = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    if (m >= 60) {
      const h = Math.floor(m / 60);
      const remM = m % 60;
      return `${h}小时${remM}分`;
    }
    return `${m}分${s}秒`;
  };

  // Pre-flight preparation checklists
  const [checklist, setChecklist] = useState<Record<string, boolean>>({
    resources: true,
    audioVideo: true,
    sandbox: true,
    objective: true,
  });

  // Warm-up thought starter message
  const [warmupText, setWarmupText] = useState(
    lang === 'zh'
      ? '请同学们打开课本对应单元，准备好随堂笔记本，并保持网络通畅。'
      : 'Please open your course materials and ensure your screen is active.',
  );
  const [isBroadcastingNotice, setIsBroadcastingNotice] = useState(false);
  const [markedPresentIds, setMarkedPresentIds] = useState<Set<string>>(new Set());

  const toggleCheck = (key: string) => {
    setChecklist((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleBroadcastWarmup = async () => {
    if (!warmupText.trim()) return;
    setIsBroadcastingNotice(true);
    try {
      const result = await onBroadcastNotice?.(warmupText);
      if (result && !result.ok) {
        addToast(
          lang === 'zh' ? '📢 广播未送达' : '📢 Notice Not Delivered',
          lang === 'zh'
            ? `提示已记录到课堂动态流，但未推送到学生端：${result.error || '连接异常'}。请口头同步。`
            : `Recorded to the classroom feed but not pushed: ${result.error || 'connection error'}.`,
          'warning',
        );
        return;
      }
      // IL02M5：送达人数来自服务端在场 socket 统计，不再谎称「全班已接收」
      const delivered = result?.deliveredTo ?? 0;
      addToast(
        lang === 'zh' ? '📢 课前提示已广播' : '📢 Warm-up Notice Broadcast',
        lang === 'zh'
          ? delivered > 0
            ? `已推送至 ${delivered} 名在线学生，并记录到课堂动态流。`
            : '已记录到课堂动态流；当前未检测到在线学生，请口头同步。'
          : delivered > 0
            ? `Pushed to ${delivered} online students and recorded in the classroom feed.`
            : 'Recorded in the classroom feed. No online students detected; please relay verbally.',
        delivered > 0 ? 'success' : 'info',
      );
    } catch {
      addToast(
        lang === 'zh' ? '📢 广播未送达' : '📢 Notice Not Delivered',
        lang === 'zh' ? '推送失败，请口头同步。' : 'Broadcast failed; please relay verbally.',
        'warning',
      );
    } finally {
      setIsBroadcastingNotice(false);
    }
  };

  const handleMarkAllPresent = () => {
    const allIds = new Set(students.map((s) => s.id));
    setMarkedPresentIds(allIds);
    // v0.6.1 数据真实性：标记为本地预标记（未落库 attendance），文案如实
    addToast(
      lang === 'zh' ? '✓ 已本地预标记（未落库）' : '✓ Locally Pre-marked (not persisted)',
      lang === 'zh'
        ? `已在本地将全班 ${students.length} 名学生预标记为就绪。正式出勤以扫码签到为准。`
        : `Pre-marked ${students.length} students locally. Official attendance comes from check-in.`,
      'info',
    );
  };

  const toggleStudentCheckin = (id: string) => {
    setMarkedPresentIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Helper: 判断学生是否在线（双轨兼容学生 id 与学号 student_number）
  const isStudentOnline = (st: StudentType) =>
    onlineStudentIds.includes(st.id) || Boolean(st.student_number && onlineStudentIds.includes(st.student_number));

  // Metrics
  const totalCount = students.length;
  const onlineCount = students.filter(isStudentOnline).length;
  const readyCount = students.filter((s) => isStudentOnline(s) || markedPresentIds.has(s.id)).length;
  const readyPercent = totalCount > 0 ? Math.round((readyCount / totalCount) * 100) : 0;
  const segmentDurations = timelineSegments.map((seg) =>
    resolveSegmentDuration(seg, { fallbackSeconds: DEFAULT_SEGMENT_SECONDS }),
  );
  const countableSeconds = segmentDurations
    .map((item) => item.seconds)
    .filter((seconds): seconds is number => seconds != null && Number.isFinite(seconds));
  const totalSeconds = countableSeconds.reduce((sum, seconds) => sum + seconds, 0);
  const durationText =
    timelineSegments.length === 0
      ? lang === 'zh'
        ? '45 分钟'
        : '45 mins'
      : countableSeconds.length === 0
        ? lang === 'zh'
          ? '未设置'
          : 'Unset'
        : lang === 'zh'
          ? `${Math.round(totalSeconds / 60)} 分钟`
          : `${Math.round(totalSeconds / 60)} mins`;

  return (
    <div
      id="pre-class-ready-view"
      className="flex-1 flex flex-col min-h-0 bg-surface-secondary/20 p-4 gap-4 overflow-y-auto"
    >
      {/* 1. Header Banner: Hero Call-to-Action */}
      <div className="bg-surface border border-theme rounded-2xl p-5 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
            <Clock size={24} className="animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/30 uppercase tracking-wider">
                {lang === 'zh' ? '阶段 1 / 4 · 课前准备与就绪' : 'Stage 1/4 · Pre-Class Preparation'}
              </span>
              <span className="text-xs text-muted flex items-center gap-1 font-mono">
                <Activity size={11} className="text-emerald-500" />
                {lang === 'zh' ? '预备就绪中' : 'Standby'}
              </span>
            </div>
            <h1 className="text-lg font-black text-main tracking-tight mt-1 flex items-center gap-2">
              <span>{lessonTitle || (lang === 'zh' ? '未选定课程' : 'Untitled Lesson')}</span>
              {className && (
                <span className="text-xs font-semibold px-2 py-0.5 bg-surface-secondary rounded-lg border border-theme text-muted">
                  {className}
                </span>
              )}
            </h1>
            <p className="text-xs text-muted mt-0.5">
              {lang === 'zh'
                ? `预计授课时长: ${durationText} · 共 ${timelineSegments.length} 个教学环节 · 白板仅在进入课中授课时展示`
                : `Est. Duration: ${durationText} · ${timelineSegments.length} segments · Whiteboard activates in-class`}
            </p>
          </div>
        </div>

        {/* Action Controls: Focused Hero Actions (No duplicated global controls) */}
        <div className="flex items-center gap-2.5 flex-wrap w-full md:w-auto justify-end">
          {/* Back to the teaching portal; the pre-class session stays resumable. */}
          <button
            id="pre-class-back-to-portal-btn"
            type="button"
            onClick={onBackToPortal}
            className="px-3.5 py-2.5 text-xs font-bold rounded-xl border border-theme bg-surface hover:bg-surface-secondary text-muted hover:text-main transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
          >
            <ArrowLeft size={14} aria-hidden="true" />
            <span>{lang === 'zh' ? '返回上课门户' : 'Back to Portal'}</span>
          </button>

          {/* Pre-flight Environmental Healthcheck Button */}
          <button
            id="pre-class-healthcheck-btn"
            type="button"
            onClick={() => setIsHealthModalOpen(true)}
            className="px-3.5 py-2.5 text-xs font-bold rounded-xl border border-teal-500/30 bg-teal-50/60 dark:bg-teal-950/20 text-teal-700 dark:text-teal-300 hover:bg-teal-100/60 dark:hover:bg-teal-900/40 transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
            title={lang === 'zh' ? '一键自检局域网延迟、课件与沙箱健康度' : 'Environmental Healthcheck'}
          >
            <ShieldCheck size={14} className="text-teal-600 dark:text-teal-400" />
            <span>{lang === 'zh' ? '环境一键飞检' : 'Healthcheck'}</span>
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          </button>

          {/* Primary Action Button: Enter In-Class Teaching (Hero CTA) */}
          <button
            id="pre-class-start-teaching-btn"
            type="button"
            onClick={onStartClass}
            className="px-5 py-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700 text-white font-extrabold rounded-xl text-xs flex items-center gap-2 shadow-md hover:shadow-lg transition-all active:scale-95 cursor-pointer"
          >
            <Play size={14} className="fill-current" />
            <span>{lang === 'zh' ? '一键开启课中授课 (进入白板)' : 'Start Live Teaching (Launch Whiteboard)'}</span>
          </button>
        </div>
      </div>

      {/* 2. Main Content Grid: 2 Columns */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-h-0">
        {/* Left Column (5 cols): Diagnostic Hub & Checklist */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          {/* Pre-lesson Diagnostic Hub: Top 3 Mistake Concepts & Video Prep */}
          <PreClassDiagnosticHub lessonId={selectedLesson} classId={selectedClassId} lang={lang} />

          {/* Card: Pre-flight Checklist */}
          <div className="bg-surface border border-theme rounded-2xl p-4 shadow-sm flex flex-col gap-3">
            <div className="flex items-center justify-between border-b border-theme pb-2.5">
              <span className="text-xs font-black uppercase text-main tracking-wider flex items-center gap-1.5">
                <ListChecks size={14} className="text-primary-theme" />
                <span>{lang === 'zh' ? '备课预检与教学就绪项' : 'Pre-flight Readiness Checklist'}</span>
              </span>
              <span className="text-xs text-muted font-semibold">
                {Object.values(checklist).filter(Boolean).length} / 4 就绪
              </span>
            </div>

            <div className="flex flex-col gap-2">
              <label
                onClick={() => toggleCheck('resources')}
                className="flex items-start gap-2.5 p-2.5 rounded-xl border border-theme/60 hover:bg-surface-secondary/50 cursor-pointer transition-colors"
              >
                <input
                  type="checkbox"
                  checked={checklist.resources}
                  onChange={() => {}}
                  className="mt-0.5 rounded text-primary-theme focus:ring-primary-theme cursor-pointer"
                />
                <div className="flex-1">
                  <div className="text-xs font-bold text-main">
                    {lang === 'zh' ? '课件与互动资源已就绪' : 'Courseware & Resources Ready'}
                  </div>
                  <div className="text-[11px] text-muted">
                    {lang === 'zh' ? '已校验实验沙箱、微前端挂载点及白板插槽' : 'Sandbox and extensions verified'}
                  </div>
                </div>
                {checklist.resources && <CheckCircle2 size={13} className="text-emerald-500 shrink-0 mt-0.5" />}
              </label>

              <label
                onClick={() => toggleCheck('audioVideo')}
                className="flex items-start gap-2.5 p-2.5 rounded-xl border border-theme/60 hover:bg-surface-secondary/50 cursor-pointer transition-colors"
              >
                <input
                  type="checkbox"
                  checked={checklist.audioVideo}
                  onChange={() => {}}
                  className="mt-0.5 rounded text-primary-theme focus:ring-primary-theme cursor-pointer"
                />
                <div className="flex-1">
                  <div className="text-xs font-bold text-main">
                    {lang === 'zh' ? '广播同步信道与大屏投屏' : 'Broadcast & Stage Mirroring'}
                  </div>
                  <div className="text-[11px] text-muted">
                    {lang === 'zh'
                      ? 'Socket.IO 实时通信广播就绪，全屏大屏展台待命'
                      : 'Real-time WebSocket connection active'}
                  </div>
                </div>
                {checklist.audioVideo && <CheckCircle2 size={13} className="text-emerald-500 shrink-0 mt-0.5" />}
              </label>

              <label
                onClick={() => toggleCheck('sandbox')}
                className="flex items-start gap-2.5 p-2.5 rounded-xl border border-theme/60 hover:bg-surface-secondary/50 cursor-pointer transition-colors"
              >
                <input
                  type="checkbox"
                  checked={checklist.sandbox}
                  onChange={() => {}}
                  className="mt-0.5 rounded text-primary-theme focus:ring-primary-theme cursor-pointer"
                />
                <div className="flex-1">
                  <div className="text-xs font-bold text-main">
                    {lang === 'zh' ? '安全沙箱与专注模式策略' : 'Sandbox & Anti-Distraction Guard'}
                  </div>
                  <div className="text-[11px] text-muted">
                    {lang === 'zh' ? 'iframe CSP 隔离与学生端防作弊专注锁定待发' : 'CSP frame sandbox configured'}
                  </div>
                </div>
                {checklist.sandbox && <CheckCircle2 size={13} className="text-emerald-500 shrink-0 mt-0.5" />}
              </label>

              <label
                onClick={() => toggleCheck('objective')}
                className="flex items-start gap-2.5 p-2.5 rounded-xl border border-theme/60 hover:bg-surface-secondary/50 cursor-pointer transition-colors"
              >
                <input
                  type="checkbox"
                  checked={checklist.objective}
                  onChange={() => {}}
                  className="mt-0.5 rounded text-primary-theme focus:ring-primary-theme cursor-pointer"
                />
                <div className="flex-1">
                  <div className="text-xs font-bold text-main">
                    {lang === 'zh' ? '教学目标与重难点梳理' : 'Key Teaching Goals Set'}
                  </div>
                  <div className="text-[11px] text-muted">
                    {lang === 'zh' ? '导入、探究、练习与评价环节时序已锚定' : 'Segments timing calibrated'}
                  </div>
                </div>
                {checklist.objective && <CheckCircle2 size={13} className="text-emerald-500 shrink-0 mt-0.5" />}
              </label>
            </div>
          </div>

          {/* Card: Segments Timeline Overview */}
          <div className="bg-surface border border-theme rounded-2xl p-4 shadow-sm flex flex-col gap-2.5 flex-1 min-h-[180px]">
            <div className="flex items-center justify-between border-b border-theme pb-2">
              <span className="text-xs font-black uppercase text-main tracking-wider flex items-center gap-1.5">
                <Layers size={14} className="text-primary-theme" />
                <span>{lang === 'zh' ? '授课环节大纲预演' : 'Segments Timeline Preview'}</span>
              </span>
              <span className="text-[11px] text-muted font-mono">{timelineSegments.length} 个环节</span>
            </div>

            <div className="flex flex-col gap-2 overflow-y-auto pr-1">
              {timelineSegments.length > 0 ? (
                timelineSegments.map((seg, idx) => (
                  <div
                    key={seg.id || idx}
                    className="p-2.5 rounded-xl bg-surface-secondary/60 border border-theme/70 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-5 h-5 rounded-lg bg-primary-theme/10 text-primary-theme font-black flex items-center justify-center text-[10px] shrink-0">
                        {idx + 1}
                      </span>
                      <div className="truncate">
                        <div className="font-bold text-main truncate">{seg.title}</div>
                        {seg.description && <div className="text-[10px] text-muted truncate">{seg.description}</div>}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-muted shrink-0 flex items-center gap-1">
                      <Clock size={10} />
                      {formatSegmentDuration(segmentDurations[idx]?.seconds ?? null, lang).prose}
                    </span>
                  </div>
                ))
              ) : (
                <div className="text-center py-6 text-xs text-muted italic">
                  {lang === 'zh' ? '暂未配置环节大纲，系统将在课中按默认时长授课' : 'No custom segments'}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column (7 cols): Student Attendance Roster & Warm-up Broadcast */}
        <div className="lg:col-span-7 flex flex-col gap-4">
          {/* Card: Student Attendance & Readiness Status */}
          <div className="bg-surface border border-theme rounded-2xl p-4 shadow-sm flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-theme pb-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs font-black uppercase text-main tracking-wider flex items-center gap-1.5">
                  <Users size={14} className="text-primary-theme" />
                  <span>{lang === 'zh' ? '学生到课与设备就绪监控' : 'Student Readiness & Attendance'}</span>
                </span>
                <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-primary-theme/10 text-primary-theme border border-primary-theme/20">
                  {readyCount} / {totalCount} ({readyPercent}%)
                </span>
                <span className="px-2 py-0.5 rounded-full text-xs font-mono font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  <span>
                    {onlineCount} {lang === 'zh' ? '设备连入' : 'Online'}
                  </span>
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleMarkAllPresent}
                  className="px-2.5 py-1 text-xs font-bold rounded-lg bg-surface-secondary hover:bg-surface border border-theme text-main transition-colors cursor-pointer"
                >
                  {lang === 'zh' ? '全员标记已就绪' : 'Mark All Ready'}
                </button>
              </div>
            </div>

            {/* Quick Readiness Progress Bar */}
            <div className="w-full bg-surface-secondary h-2 rounded-full overflow-hidden border border-theme/40">
              <div
                className="bg-gradient-to-r from-teal-500 to-emerald-500 h-full transition-all duration-500"
                style={{ width: `${readyPercent}%` }}
              />
            </div>

            {/* Class Temporary Passcode Card (班级上课临时密码设计) */}
            <div className="p-3 rounded-2xl bg-gradient-to-r from-indigo-50/80 to-purple-50/60 dark:from-indigo-950/30 dark:to-purple-950/20 border border-indigo-200/80 dark:border-indigo-800/50 flex flex-col gap-2.5 text-xs shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="p-1.5 rounded-xl bg-indigo-600 text-white shadow-xs">
                    <KeyRound size={16} />
                  </div>
                  <div>
                    <div className="font-black text-main flex items-center gap-2">
                      <span>{lang === 'zh' ? '班级上课临时密码' : 'Class Temporary Passcode'}</span>
                      {passcode ? (
                        isPasscodeExpired ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/30">
                            {lang === 'zh' ? '已过期' : 'Expired'}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                            {passcodeExpiresAt
                              ? lang === 'zh'
                                ? `有效 (剩 ${formatRemainingTime(remainingSeconds)})`
                                : `Active (${formatRemainingTime(remainingSeconds)} left)`
                              : lang === 'zh'
                                ? '长期有效'
                                : 'Permanent'}
                          </span>
                        )
                      ) : (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-slate-800 text-muted">
                          {lang === 'zh' ? '未设定' : 'Not set'}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-muted">
                      {lang === 'zh'
                        ? '设置后所在班级学生可凭此临时密码或个人密码登录系统'
                        : 'Students can login using this passcode or their personal passwords.'}
                    </div>
                  </div>
                </div>

                {/* 临时密码主展示与操作区 */}
                <div className="flex items-center gap-2">
                  {passcode && !isEditingPasscode ? (
                    <div className="flex items-center gap-1.5">
                      <div
                        className={`px-3 py-1 rounded-xl font-mono text-base font-black tracking-widest border shadow-2xs select-all ${
                          isPasscodeExpired
                            ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-700/60 line-through'
                            : 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 border-indigo-300 dark:border-indigo-700'
                        }`}
                        title={lang === 'zh' ? '当前班级上课临时密码' : 'Active class temporary passcode'}
                      >
                        {passcode}
                      </div>

                      {/* 复制按钮 */}
                      <button
                        type="button"
                        onClick={handleCopyPasscode}
                        disabled={isLoadingPasscode}
                        className="p-1.5 rounded-lg bg-surface hover:bg-surface-secondary border border-theme text-main transition-colors cursor-pointer"
                        title={lang === 'zh' ? '复制临时密码' : 'Copy passcode'}
                      >
                        {isCopied ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
                      </button>

                      {/* 修改按钮 */}
                      <button
                        type="button"
                        onClick={() => {
                          setCustomPasscodeInput(passcode);
                          setIsEditingPasscode(true);
                        }}
                        disabled={isLoadingPasscode}
                        className="p-1.5 rounded-lg bg-surface hover:bg-surface-secondary border border-theme text-main transition-colors cursor-pointer"
                        title={lang === 'zh' ? '编辑临时密码' : 'Edit passcode'}
                      >
                        <Edit2 size={14} />
                      </button>

                      {/* 清除按钮 */}
                      <button
                        type="button"
                        onClick={handleClearPasscode}
                        disabled={isLoadingPasscode}
                        className="p-1.5 rounded-lg bg-surface hover:bg-rose-50 dark:hover:bg-rose-950/30 border border-theme hover:border-rose-300 text-muted hover:text-rose-600 transition-colors cursor-pointer"
                        title={lang === 'zh' ? '清除临时密码（恢复仅个人密码登录）' : 'Clear temporary passcode'}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ) : null}

                  {/* 随机生成或编辑输入 */}
                  {isEditingPasscode ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={customPasscodeInput}
                        onChange={(e) => setCustomPasscodeInput(e.target.value)}
                        placeholder={lang === 'zh' ? '输入自定义密码' : 'Passcode'}
                        className="w-24 px-2 py-1 text-xs font-mono font-bold bg-white dark:bg-slate-900 border border-indigo-300 dark:border-indigo-700 rounded-lg text-main outline-none focus:ring-1 focus:ring-indigo-500"
                        maxLength={12}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!customPasscodeInput.trim()) {
                            handleClearPasscode();
                          } else {
                            const exp = calculateExpiresAt(passcodeDuration);
                            handleSavePasscode(customPasscodeInput.trim(), exp);
                          }
                        }}
                        disabled={isLoadingPasscode}
                        className="px-2 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                      >
                        <Save size={12} />
                        <span>{lang === 'zh' ? '保存' : 'Save'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsEditingPasscode(false)}
                        className="p-1 rounded-lg bg-surface hover:bg-surface-secondary border border-theme text-muted cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) : !passcode ? (
                    <button
                      type="button"
                      onClick={handleGenerateRandomPasscode}
                      disabled={isLoadingPasscode || !selectedClassId}
                      className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm shadow-indigo-600/20 cursor-pointer transition-all disabled:opacity-50"
                    >
                      <Sparkles size={13} />
                      <span>{lang === 'zh' ? '随机生成密码' : 'Generate Passcode'}</span>
                    </button>
                  ) : null}

                  {/* 重新生成按钮（已有密码时） */}
                  {passcode && !isEditingPasscode && (
                    <button
                      type="button"
                      onClick={handleGenerateRandomPasscode}
                      disabled={isLoadingPasscode}
                      className="p-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-900/30 hover:bg-indigo-100 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 transition-colors cursor-pointer"
                      title={lang === 'zh' ? '重新随机生成密码' : 'Regenerate random passcode'}
                    >
                      <RotateCcw size={14} className={isLoadingPasscode ? 'animate-spin' : ''} />
                    </button>
                  )}
                </div>
              </div>

              {/* 第二行：有效期配置与第三方插件扩展插槽 */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-indigo-100 dark:border-indigo-900/40 text-[11px]">
                <div className="flex items-center gap-2">
                  <span className="text-muted flex items-center gap-1">
                    <Timer size={12} />
                    <span>{lang === 'zh' ? '有效期限:' : 'Validity:'}</span>
                  </span>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: '45m', label: lang === 'zh' ? '45分钟' : '45m' },
                        { id: '2h', label: lang === 'zh' ? '2小时' : '2h' },
                        { id: 'today', label: lang === 'zh' ? '今日' : 'Today' },
                        { id: 'permanent', label: lang === 'zh' ? '长期' : 'Permanent' },
                      ] as const
                    ).map((dur) => (
                      <button
                        key={dur.id}
                        type="button"
                        onClick={() => {
                          setPasscodeDuration(dur.id);
                          if (passcode && !isEditingPasscode) {
                            const newExp = calculateExpiresAt(dur.id);
                            handleSavePasscode(passcode, newExp);
                          }
                        }}
                        className={`px-2 py-0.5 rounded-md font-medium cursor-pointer transition-colors ${
                          passcodeDuration === dur.id
                            ? 'bg-indigo-600 text-white font-bold'
                            : 'bg-surface hover:bg-surface-secondary border border-theme text-muted'
                        }`}
                      >
                        {dur.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 第三方插件操作按钮扩展槽 */}
                <div className="flex items-center gap-1.5 ml-auto">
                  <ExtensionPointRenderer
                    slot="classroom.preclass.passcode_action"
                    slotProps={{
                      classId: selectedClassId,
                      className,
                      classPasscode: passcode,
                      expiresAt: passcodeExpiresAt,
                      isExpired: isPasscodeExpired,
                      onRefresh: fetchPasscodeInfo,
                    }}
                  />
                </div>
              </div>

              {/* 第三方插件卡片附加组件扩展槽 */}
              <ExtensionPointRenderer
                slot="classroom.preclass.passcode_addon"
                slotProps={{
                  classId: selectedClassId,
                  className,
                  classPasscode: passcode,
                  expiresAt: passcodeExpiresAt,
                  isExpired: isPasscodeExpired,
                  onRefresh: fetchPasscodeInfo,
                }}
              />
            </div>

            {/* Students Table / Grid */}
            <div className="max-h-[260px] overflow-y-auto border border-theme/70 rounded-xl divide-y divide-border/60 bg-surface-secondary/20">
              {students.length > 0 ? (
                students.map((st) => {
                  const isOnline = isStudentOnline(st);
                  const isMarked = markedPresentIds.has(st.id);
                  const isReady = isOnline || isMarked;

                  return (
                    <div
                      key={st.id}
                      className="px-3 py-2 flex items-center justify-between gap-3 hover:bg-surface-secondary transition-colors text-xs"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                            isOnline
                              ? 'bg-emerald-500 shadow-xs shadow-emerald-500/50'
                              : 'bg-slate-300 dark:bg-slate-600'
                          }`}
                          title={isOnline ? '在线连接活跃' : '离线未连入'}
                        />
                        <span className="font-bold text-main truncate">{st.name}</span>
                        {st.student_number && (
                          <span className="font-mono text-[10px] text-muted">({st.student_number})</span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => toggleStudentCheckin(st.id)}
                          className={`px-2 py-0.5 rounded text-[11px] font-bold border transition-colors cursor-pointer ${
                            isReady
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                              : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30'
                          }`}
                        >
                          {isReady ? (lang === 'zh' ? '✓ 已就绪' : 'Ready') : lang === 'zh' ? '未就绪' : 'Pending'}
                        </button>

                        <button
                          type="button"
                          onClick={() => onPingStudent?.(st.id, lang === 'zh' ? '请尽快进入课堂' : 'Please join class')}
                          className="p-1 text-muted hover:text-primary-theme hover:bg-surface rounded transition-colors cursor-pointer"
                          title={lang === 'zh' ? '给该学生发送连接提醒' : 'Ping Student'}
                        >
                          <Bell size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="py-6 text-center text-xs text-muted italic">
                  {lang === 'zh' ? '该班级暂未关联学生名单' : 'No students found for this class'}
                </div>
              )}
            </div>
          </div>

          {/* Card: Warm-up Broadcast to Student Screens */}
          <div className="bg-surface border border-theme rounded-2xl p-4 shadow-sm flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-black uppercase text-main tracking-wider flex items-center gap-1.5">
                <Sparkles size={14} className="text-amber-500" />
                <span>{lang === 'zh' ? '课前热身提示与学生端广播' : 'Pre-Class Warm-up Notice'}</span>
              </span>
              <span className="text-[11px] text-muted">
                {lang === 'zh' ? '实时推送至学生待命屏' : 'Pushed to student stand-by UI'}
              </span>
            </div>

            <div className="flex flex-col gap-2">
              <textarea
                value={warmupText}
                onChange={(e) => setWarmupText(e.target.value)}
                rows={2}
                placeholder={
                  lang === 'zh' ? '输入广播给全班学生的课前热身指导...' : 'Type a warm-up prompt for students...'
                }
                className="w-full bg-surface-secondary border border-theme rounded-xl p-2.5 text-xs text-main placeholder-muted focus:ring-1 focus:ring-primary-theme outline-none field-sizing-auto"
              />

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 text-[11px] text-muted">
                  <span>{lang === 'zh' ? '预设提示：' : 'Presets:'}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setWarmupText(
                        lang === 'zh' ? '请大家翻到课本对应章节，准备思考探究题。' : 'Open chapter materials.',
                      )
                    }
                    className="hover:text-primary-theme underline cursor-pointer"
                  >
                    {lang === 'zh' ? '预备教材' : 'Textbook'}
                  </button>
                  <span>·</span>
                  <button
                    type="button"
                    onClick={() =>
                      setWarmupText(
                        lang === 'zh'
                          ? '课前思考：如何用生活中的常见现象解释本节核心定律？'
                          : 'Pre-class thought starter',
                      )
                    }
                    className="hover:text-primary-theme underline cursor-pointer"
                  >
                    {lang === 'zh' ? '思考题' : 'Question'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleBroadcastWarmup}
                  disabled={isBroadcastingNotice || !warmupText.trim()}
                  className="px-3.5 py-1.5 bg-primary-theme hover:bg-primary-theme-hover text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-50"
                >
                  <Send size={12} />
                  <span>
                    {isBroadcastingNotice
                      ? lang === 'zh'
                        ? '广播中...'
                        : 'Sending...'
                      : lang === 'zh'
                        ? '广播到学生端'
                        : 'Broadcast to Students'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <PreflightHealthModal
        isOpen={isHealthModalOpen}
        onClose={() => setIsHealthModalOpen(false)}
        classId={selectedClassId}
        className={className}
        lang={lang}
      />
    </div>
  );
}
