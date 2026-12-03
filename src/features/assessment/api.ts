/**
 * 测评中心 API 客户端（Issue #100 / 子 issue #121）。
 *
 * 只做 HTTP 与类型；所有业务规则（判分、可见性、匿名）都在服务端。
 * 类型与 `packages/core/assessment` 的领域类型对齐，避免两端漂移。
 */
import type { AssessmentKind, AssessmentSettings, AssessmentStatus } from '../../../packages/core/assessment/index.js';

export interface AssessmentSummary {
  id: string;
  kind: AssessmentKind;
  title: string;
  description: string | null;
  status: AssessmentStatus;
  academicYear: string | null;
  settings: AssessmentSettings;
  itemCount: number;
  totalScore: number;
  createdAt: number;
  updatedAt: number;
}

export interface AssessmentItemView {
  id: string;
  bankItemId?: string | null;
  section: string | null;
  sortOrder: number;
  type: string;
  stem: string;
  config: Record<string, unknown>;
  maxScore: number;
  /** 仅教师端返回 */
  answerKey?: unknown;
}

export interface AssessmentDetail extends AssessmentSummary {
  items: AssessmentItemView[];
}

export interface AssessmentAssignment {
  id: string;
  assessmentId: string;
  classId: string;
  lessonId: string | null;
  scheduleId: string | null;
  opensAt: number | null;
  closesAt: number | null;
  durationSec: number | null;
  status: 'open' | 'closed';
  scoreReleased: boolean;
  academicYear: string | null;
  createdAt: number;
}

export interface TeacherAttempt {
  id: string;
  assignmentId: string;
  attemptNo: number;
  status: string;
  startedAt: number;
  submittedAt: number | null;
  deadlineAt: number | null;
  score: number | null;
  maxScore: number | null;
  needsManualReview: boolean;
  studentId: string | null;
  anonymousLabel?: string | null;
  proctor: Record<string, unknown>;
}

/** 实时进度：单个学生的作答状态与最近活动。 */
export interface AssessmentProgressStudent {
  studentId: string;
  name: string;
  studentNumber: string;
  status: 'not_started' | 'in_progress' | 'submitted' | 'graded' | string;
  score: number | null;
  proctor: Record<string, unknown> | null;
  proctorCounts?: { blur: number; switchTab: number; fullscreenExit: number; total: number };
  submittedAt: number | null;
  startedAt?: number | null;
  deadlineAt?: number | null;
  answeredCount?: number;
  itemCount?: number;
  progressPercent?: number;
  lastActivityAt?: number | null;
}

/** 实时进度：某次发布的整班快照。 */
export interface AssessmentProgressSnapshot {
  assignmentId: string;
  title: string;
  kind: string;
  itemCount?: number;
  totalStudents: number;
  submittedCount: number;
  inProgressCount: number;
  notStartedCount: number;
  avgScore: number | null;
  updatedAt?: number;
  students: AssessmentProgressStudent[];
}

export interface TeacherItemDetail {
  itemId: string;
  type: string;
  stem: string;
  maxScore: number;
  answer: unknown;
  answerKey: unknown;
  score: number | null;
  isCorrect: boolean | null;
  needsManualReview: boolean;
  feedback: string | null;
  grader: string | null;
  manualOverride: boolean;
  config: Record<string, unknown>;
}

/** Issue #187：AI 批改建议（教师确认前的建议，不含落分语义）。 */
export interface AiGradingSuggestion {
  itemId: string;
  maxScore: number;
  suggestedScore: number;
  rationale: string;
  confidence: number | null;
  generatedAt: number;
}

export interface AssessmentStats {
  assignmentId: string;
  attemptCount: number;
  submittedCount: number;
  gradedCount: number;
  needsManualReviewCount: number;
  averageScore: number | null;
  averagePercent: number | null;
  maxScore: number;
  items: Array<{
    itemId: string;
    type: string;
    stem: string;
    maxScore: number;
    answered: number;
    graded: number;
    correct: number;
    correctRate: number | null;
    avgScore: number | null;
    distribution: Record<string, number>;
  }>;
}

export interface BankItem {
  id: string;
  type: string;
  stem: string;
  config: Record<string, unknown>;
  answerKey: unknown;
  tags: string[];
  difficulty: number | null;
  /** Issue #186：private（仅自己）| school（同实例教师可见） */
  visibility: 'private' | 'school';
  /** 当前登录教师是否为条目 owner（扩展槽用它区分「可编辑 / 只读」）。 */
  ownerIsSelf: boolean;
  createdAt: number;
  updatedAt: number;
}

/** 批量导入（Issue IL011H）：一行解析结果，行号与表格中的行号一致（表头为第 1 行）。 */
export interface BankImportRow {
  row: number;
  type: string;
  stem: string;
  config: Record<string, unknown>;
  answerKey: unknown;
  tags: string[];
  difficulty: number | null;
  visibility: 'private' | 'school';
  visibilityFromFile?: boolean;
  errors: string[];
  warnings: string[];
}

/** XLSX 嵌入图描述符（预览不含图片本体）。 */
export interface BankImportImageDescriptor {
  row: number;
  col: number;
  name: string;
}

export interface BankImportPreview {
  rows: BankImportRow[];
  total: number;
  validCount: number;
  errorCount: number;
  missingTypes: string[];
  warnings: string[];
  imageDescriptors: BankImportImageDescriptor[];
}

export interface BankImportResult {
  total: number;
  created: BankItem[];
  failed: Array<{ row: number; reason: string }>;
  skipped: number;
}

/* ─────────────────── 学生端（Issue #122） ─────────────────── */

export interface StudentAssignmentEntry {
  assignmentId: string;
  assessmentId: string;
  kind: AssessmentKind;
  title: string;
  classId: string;
  lessonId: string | null;
  opensAt: number | null;
  closesAt: number | null;
  durationSec: number | null;
  windowState: 'before_open' | 'open' | 'after_close' | 'untimed';
  completed: boolean;
  attempt: {
    id: string;
    assignmentId: string;
    attemptNo: number;
    status: string;
    startedAt: number;
    submittedAt: number | null;
    deadlineAt: number | null;
    remainingSeconds: number | null;
    score: number | null;
    maxScore: number | null;
    needsManualReview: boolean;
  } | null;
}

export interface StudentAttemptPayload {
  newAttempt: boolean;
  assignment: {
    id: string;
    assessmentId: string;
    kind: AssessmentKind;
    title: string;
    description: string | null;
    settings: AssessmentSettings;
  };
  attempt: StudentAssignmentEntry['attempt'] & { remainingSeconds: number | null };
  items: Array<{
    id: string;
    section: string | null;
    sortOrder: number;
    type: string;
    stem: string;
    config: Record<string, unknown>;
    maxScore: number;
  }>;
  answers: Record<string, unknown>;
}

export interface StudentResultPayload {
  assignment: {
    id: string;
    assessmentId: string;
    kind: AssessmentKind;
    title: string;
    classId: string;
    scoreReleased: boolean;
    academicYear: string | null;
  };
  attempt: StudentAssignmentEntry['attempt'];
  showScore: boolean;
  showAnalysis: boolean;
  items: Array<{
    itemId: string;
    type: string;
    stem: string;
    maxScore: number;
    /** 题型展示配置（不含标准答案）。 */
    config?: Record<string, unknown>;
    answer: unknown;
    score: number | null;
    isCorrect: boolean | null;
    needsManualReview: boolean;
    feedback: string | null;
    answerKey?: unknown;
  }>;
  aggregate: {
    score: number | null;
    maxScore: number | null;
    attemptId: string | null;
    consideredAttempts: number;
    provisional: boolean;
  };
}

export interface QuestionTypeSummary {
  type: string;
  label: { zh: string; en: string };
  category: string;
  supports: string[];
  autoGradable: boolean;
  pluginId?: string;
}

export class ApiError extends Error {
  status: number;
  /** 服务端的逐行失败明细等结构化信息（批量导入用），普通错误时为空。 */
  details?: Record<string, unknown>;
  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let payload: any;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!res.ok) {
    throw new ApiError(res.status, payload?.error || `HTTP ${res.status}`, payload ?? undefined);
  }
  return payload as T;
}

export const assessmentApi = {
  /* 元信息 */
  listQuestionTypes: () => request<{ questionTypes: QuestionTypeSummary[] }>('/api/assessment-question-types'),

  /* 试卷 */
  list: (filter: { kind?: string; status?: string } = {}) => {
    const params = new URLSearchParams();
    if (filter.kind) params.set('kind', filter.kind);
    if (filter.status) params.set('status', filter.status);
    const qs = params.toString();
    return request<{ items: AssessmentSummary[] }>(`/api/assessments${qs ? `?${qs}` : ''}`);
  },
  get: (id: string) => request<AssessmentDetail>(`/api/assessments/${encodeURIComponent(id)}`),
  create: (input: {
    kind: AssessmentKind;
    title: string;
    description?: string | null;
    settings?: Partial<AssessmentSettings>;
  }) =>
    request<AssessmentDetail>('/api/assessments', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  update: (
    id: string,
    patch: { title?: string; description?: string | null; settings?: Partial<AssessmentSettings> },
  ) =>
    request<AssessmentDetail>(`/api/assessments/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),
  remove: (id: string) =>
    request<{ success: boolean }>(`/api/assessments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  replaceItems: (id: string, items: Array<Partial<AssessmentItemView>>) =>
    request<AssessmentDetail>(`/api/assessments/${encodeURIComponent(id)}/items`, {
      method: 'PUT',
      body: JSON.stringify({ items }),
    }),

  /* 题库 */
  listBank: (filter?: string | { type?: string; tags?: string[]; difficultyMin?: number; difficultyMax?: number }) => {
    const params = new URLSearchParams();
    const normalized = typeof filter === 'string' ? { type: filter } : (filter ?? {});
    if (normalized.type) params.set('type', normalized.type);
    if (normalized.tags?.length) params.set('tags', normalized.tags.join(','));
    if (typeof normalized.difficultyMin === 'number') params.set('difficultyMin', String(normalized.difficultyMin));
    if (typeof normalized.difficultyMax === 'number') params.set('difficultyMax', String(normalized.difficultyMax));
    const query = params.toString();
    return request<{ items: BankItem[] }>(`/api/question-bank${query ? `?${query}` : ''}`);
  },
  createBankItem: (input: {
    type: string;
    stem: string;
    config: Record<string, unknown>;
    answerKey?: unknown;
    maxScore?: number;
    tags?: string[];
    /** Issue #186：private（默认）| school（同实例教师可见） */
    visibility?: 'private' | 'school';
  }) =>
    request<BankItem>('/api/question-bank', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  removeBankItem: (id: string) =>
    request<{ success: boolean }>(`/api/question-bank/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  /* 题库批量导入（Issue IL011H） */
  downloadBankImportTemplate: async (format: 'csv' | 'xlsx') => {
    const res = await fetch(`/api/question-bank/batch/template?format=${format}`, { credentials: 'same-origin' });
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status}`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `question-bank-import-template.${format}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },
  parseBankImport: (format: 'csv' | 'xlsx', payload: string) =>
    request<BankImportPreview>('/api/question-bank/batch/parse', {
      method: 'POST',
      body: JSON.stringify({ format, payload }),
    }),
  createBankItemsBatch: (input: {
    items: BankImportRow[];
    visibility?: 'private' | 'school';
    skipInvalid?: boolean;
    /** IL01UJ：确认导入时回传原文件，供服务端提取 XLSX 嵌入图。 */
    payload?: string;
    format?: 'csv' | 'xlsx';
  }) =>
    request<BankImportResult>('/api/question-bank/batch', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  /** 某份试卷的全部发布记录（关闭/批改/统计入口） */
  getAssignments: (assessmentId: string) =>
    request<{
      items: Array<
        AssessmentAssignment & {
          className: string | null;
          attemptCount: number;
          submittedCount: number;
          pendingReviewCount: number;
        }
      >;
    }>(`/api/assessments/${encodeURIComponent(assessmentId)}/assignments`),

  /** 教师视角的作答详情（批改页数据源；始终含标准答案） */
  getTeacherView: (attemptId: string) =>
    request<{ attempt: TeacherAttempt; items: TeacherItemDetail[] }>(
      `/api/assessment-attempts/${encodeURIComponent(attemptId)}/teacher-view`,
    ),

  /* 发布 / 关闭 / 发布成绩 */
  publish: (
    id: string,
    input: {
      classId: string;
      lessonId?: string | null;
      opensAt?: number | null;
      closesAt?: number | null;
      durationSec?: number | null;
      academicYear?: string | null;
    },
  ) =>
    request<AssessmentAssignment>(`/api/assessments/${encodeURIComponent(id)}/publish`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  closeAssignment: (assignmentId: string) =>
    request<AssessmentAssignment>(`/api/assessment-assignments/${encodeURIComponent(assignmentId)}/close`, {
      method: 'POST',
    }),
  releaseScores: (assignmentId: string) =>
    request<AssessmentAssignment>(`/api/assessment-assignments/${encodeURIComponent(assignmentId)}/release`, {
      method: 'POST',
    }),
  syncGradebook: (assignmentId: string) =>
    request<{ examId: string; syncedCount: number; skippedCount: number }>(
      `/api/assessment-assignments/${encodeURIComponent(assignmentId)}/sync-gradebook`,
      { method: 'POST' },
    ),
  getAssignmentProgress: (assignmentId: string) =>
    request<AssessmentProgressSnapshot>(`/api/assessment-assignments/${encodeURIComponent(assignmentId)}/progress`),

  /* 批改 / 统计 / 导出 */
  listAttempts: (assignmentId: string) =>
    request<{ items: TeacherAttempt[] }>(`/api/assessment-assignments/${encodeURIComponent(assignmentId)}/attempts`),
  stats: (assignmentId: string) =>
    request<AssessmentStats>(`/api/assessment-assignments/${encodeURIComponent(assignmentId)}/stats`),
  gradeAnswer: (
    attemptId: string,
    itemId: string,
    input: { score: number; feedback?: string | null; acceptedAiSuggestion?: boolean; suggestedScore?: number },
  ) =>
    request<{ attempt: TeacherAttempt }>(
      `/api/assessment-attempts/${encodeURIComponent(attemptId)}/answers/${encodeURIComponent(itemId)}/grade`,
      { method: 'PUT', body: JSON.stringify(input) },
    ),
  /** Issue #187：AI 批改建议（只返回建议，不改分）。 */
  aiSuggestGrade: (attemptId: string, itemId: string) =>
    request<AiGradingSuggestion>(
      `/api/assessment-attempts/${encodeURIComponent(attemptId)}/answers/${encodeURIComponent(itemId)}/ai-suggest`,
      { method: 'POST' },
    ),
  regrade: (attemptId: string) =>
    request<{ attempt: TeacherAttempt }>(`/api/assessment-attempts/${encodeURIComponent(attemptId)}/regrade`, {
      method: 'POST',
    }),
  exportCsvUrl: (assignmentId: string) =>
    `/api/assessment-assignments/${encodeURIComponent(assignmentId)}/export?format=csv`,

  /* ── 课内发起与进度 ── */
  startClassroomAssessment: (
    lessonId: string,
    input: { assessmentId: string; durationSec?: number; opensAt?: number; closesAt?: number },
  ) =>
    request<{ success: boolean; assignment: AssessmentAssignment }>(
      `/api/classroom/sessions/${encodeURIComponent(lessonId)}/assessment`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  getClassroomAssessmentProgress: (lessonId: string, assignmentId?: string) =>
    request<{
      success: boolean;
      progress: AssessmentProgressSnapshot;
    }>(
      `/api/classroom/sessions/${encodeURIComponent(lessonId)}/assessment-progress${
        assignmentId ? `?assignmentId=${encodeURIComponent(assignmentId)}` : ''
      }`,
    ),

  /* ── 学生端 ── */
  myAssessments: () => request<{ items: StudentAssignmentEntry[] }>('/api/me/assessments'),
  startAttempt: (assignmentId: string) =>
    request<StudentAttemptPayload>(`/api/assessment-assignments/${encodeURIComponent(assignmentId)}/attempts`, {
      method: 'POST',
    }),
  reportProctor: (
    attemptId: string,
    event: { type: 'blur' | 'visibility_hidden' | 'fullscreen_exit'; at?: number; detail?: string },
  ) =>
    request<{ ok: boolean; blurCount: number; switchTabCount: number; fullscreenExitCount: number }>(
      `/api/assessment-attempts/${encodeURIComponent(attemptId)}/proctor`,
      { method: 'PUT', body: JSON.stringify(event) },
    ),
  saveAnswer: (attemptId: string, itemId: string, answer: unknown) =>
    request<{ ok: boolean }>(
      `/api/assessment-attempts/${encodeURIComponent(attemptId)}/answers/${encodeURIComponent(itemId)}`,
      { method: 'PUT', body: JSON.stringify({ answer }) },
    ),
  submitAttempt: (attemptId: string) =>
    request<StudentResultPayload>(`/api/assessment-attempts/${encodeURIComponent(attemptId)}/submit`, {
      method: 'POST',
    }),
  attemptResult: (attemptId: string) =>
    request<StudentResultPayload>(`/api/assessment-attempts/${encodeURIComponent(attemptId)}/result`),
};
