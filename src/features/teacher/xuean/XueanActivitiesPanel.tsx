/**
 * 学案活动编排器（教师端，IKVO15 · P0）。
 * - 列出 lesson_activities（按 order_index）
 * - 新增 / 编辑 / 删除
 * - 上移 / 下移 重排（pointer 拖拽是后续增强，先提供可访问的键盘按钮）
 * - 状态标签（required / visible / peer_review）
 */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  bindAssessmentActivity,
  createLessonActivity,
  deleteLessonActivity,
  getLessonActivities,
  getLessonLinkedClasses,
  reorderLessonActivities,
  updateLessonActivity,
} from '../../../services/lessonActivitiesService.js';
import { assessmentApi, type AssessmentSummary } from '../../assessment/api';
import { useOptionalAppData } from '../../../context/AppDataContext.js';
import { CoursewarePicker, type CoursewareRow } from './CoursewarePicker';
import { SelectedCoursewareCard } from './SelectedCoursewareCard';
import { ActivityConfigEditor } from './ActivityConfigEditor';
import { parseActivityConfig, readFormConfig, readSurveyConfig } from '../../xuean/activity-config';
import { ExtensionPointRenderer } from '../../../plugin-host/extension-point-renderer';
import { useAppStore } from '../../../store/appStore';

type Activity = {
  id: string;
  lesson_id: string;
  order_index: number;
  type: string;
  title: string;
  config_json: string | null;
  required: number;
  visible: number;
  peer_review: number;
  group_mode: string;
  submission_type: string | null;
  rubric_json: string | null;
  release_at: number | null;
  due_at: number | null;
  created_at: number;
  updated_at: number;
  surface_id?: string | null;
};

type SurfaceRenderer = { id: string; label: string; sourceKinds: string[] };

const BUILTIN_ACTIVITY_TYPES = [
  { value: 'reading', label: '阅读' },
  { value: 'submission', label: '作品提交（练习）' },
  { value: 'quiz', label: '测验' },
  { value: 'survey', label: '调查' },
  { value: 'discussion', label: '讨论' },
  { value: 'courseware', label: '网页课件' },
  { value: 'scratch', label: '图形化编程' },
  { value: 'form', label: '填表' },
  { value: 'other', label: '其他' },
];

type ActivityTypeOption = { value: string; label: string };

/** 插件活动类型的命名空间约定：`<pluginId>:<suffix>`。 */
function isPluginActivityType(type: string): boolean {
  return type.includes(':');
}

/**
 * 编辑弹窗的区块语义色（IL00IP）。
 * 只用「左侧 4px 色条 + 低透明度底色」，不做整块彩底：text-main / text-muted 是按中性底
 * 校准的，暗色主题下彩色实底会掉对比度。
 */
const FORM_SECTION_TONES = {
  neutral: { box: 'border-theme border-l-theme', legend: 'text-muted' },
  sky: { box: 'border-sky-500/25 bg-sky-500/5 border-l-sky-500', legend: 'text-sky-700' },
  violet: { box: 'border-primary-theme/25 bg-primary-theme/5 border-l-primary-theme', legend: 'text-primary-theme' },
  emerald: { box: 'border-emerald-500/25 bg-emerald-500/5 border-l-emerald-500', legend: 'text-emerald-700' },
  amber: { box: 'border-amber-500/25 bg-amber-500/5 border-l-amber-500', legend: 'text-amber-700' },
  primary: {
    box: 'border-primary-theme/35 bg-primary-theme/10 border-l-primary-theme',
    legend: 'text-primary-theme',
  },
} as const;

type FormSectionTone = keyof typeof FORM_SECTION_TONES;

/** 活动编辑弹窗的分组标识，与 `xuean.activity.editor.section` 的 sectionId 一一对应。 */
type EditorSectionId = 'basic' | 'config' | 'schedule' | 'flags' | 'grading' | 'surface';

/** 表单分区块：fieldset/legend 承担语义分组，颜色只是视觉锚点。 */
function FormSection({
  tone,
  title,
  hint,
  sectionId,
  extensionProps,
  children,
}: {
  tone: FormSectionTone;
  title: string;
  hint?: string;
  sectionId?: EditorSectionId;
  /** 传给 section 槽位的白名单上下文（activityType / activity / lessonId / onSaved / lang） */
  extensionProps?: Record<string, unknown>;
  children: ReactNode;
}) {
  const palette = FORM_SECTION_TONES[tone];
  return (
    <fieldset className={`space-y-2 rounded-xl border border-l-4 p-3 ${palette.box}`}>
      <legend className={`px-1 text-[11px] font-bold tracking-wide ${palette.legend}`}>{title}</legend>
      {hint ? <p className="text-[10px] text-muted">{hint}</p> : null}
      {children}
      {sectionId ? (
        <ExtensionPointRenderer
          slot="xuean.activity.editor.section"
          slotProps={{ ...extensionProps, sectionId }}
          fallback={null}
        />
      ) : null}
    </fieldset>
  );
}

function describeSourceKind(kind: string): string {
  if (kind === 'courseware') return '互动课件';
  if (kind === 'resource') return '资源库';
  if (kind === 'inline') return '内联 Markdown';
  return kind;
}

function choiceCardClass(active: boolean): string {
  return (
    'rounded-lg border p-2 text-left transition ' +
    (active
      ? 'border-primary-theme bg-primary-theme/10 ring-1 ring-primary-theme/40'
      : 'border-theme hover:bg-surface-secondary')
  );
}

function segmentClass(active: boolean): string {
  return (
    'rounded-lg border px-3 py-1.5 text-[11px] transition ' +
    (active
      ? 'border-primary-theme bg-primary-theme/10 font-semibold text-primary-theme'
      : 'border-theme text-muted hover:bg-surface-secondary hover:text-main')
  );
}

/** 给插件的活动摘要：刻意不含 config_json / rubric_json。 */
function toActivitySummary(activity: Activity) {
  return {
    id: activity.id,
    type: activity.type,
    title: activity.title,
    required: Boolean(activity.required),
    visible: Boolean(activity.visible),
    peer_review: Boolean(activity.peer_review),
    order_index: activity.order_index,
    release_at: activity.release_at,
    due_at: activity.due_at,
    surface_id: activity.surface_id ?? null,
  };
}

export function XueanActivitiesPanel() {
  const appData = useOptionalAppData();
  const lang = useAppStore((s) => s.lang);
  const lessonId = appData?.selectedLesson ?? '';
  const [activities, setActivities] = useState<Activity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reorderError, setReorderError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Activity | null>(null);
  const [showNewForm, setShowNewForm] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const [typeOptions, setTypeOptions] = useState<ActivityTypeOption[]>(BUILTIN_ACTIVITY_TYPES);

  // 合并插件声明的活动类型；接口失败时保留内置类型（不影响主流程）。
  useEffect(() => {
    let cancelled = false;
    fetch('/api/xuean/activity-types')
      .then((res) => (res.ok ? res.json() : null))
      .then((body: Array<{ id?: string; label?: string }> | null) => {
        if (cancelled || !Array.isArray(body)) return;
        const merged: ActivityTypeOption[] = [...BUILTIN_ACTIVITY_TYPES];
        const seen = new Set(merged.map((item) => item.value));
        for (const item of body) {
          if (!item?.id || seen.has(item.id)) continue;
          seen.add(item.id);
          merged.push({ value: item.id, label: item.label || item.id });
        }
        setTypeOptions(merged);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!lessonId) return;
    const res = await getLessonActivities(lessonId);
    if (res.ok && res.data) {
      setActivities(res.data as Activity[]);
      setLoadError(null);
    } else {
      setLoadError('活动加载失败，请稍后重试');
    }
    setLoading(false);
  }, [lessonId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const commitOrder = async (ordered: Activity[]) => {
    setActivities(ordered);
    const res = await reorderLessonActivities(
      lessonId,
      ordered.map((a) => a.id),
    );
    if (!res.ok) {
      setReorderError('排序保存失败，已恢复原顺序');
      await refresh();
    } else {
      setReorderError(null);
    }
  };

  const handleDrop = async (targetIndex: number) => {
    const from = dragIndex;
    setDragIndex(null);
    setOverIndex(null);
    if (from == null || from === targetIndex) return;
    const next = activities.slice();
    const [moved] = next.splice(from, 1);
    next.splice(targetIndex, 0, moved);
    await commitOrder(next);
  };

  const handleDelete = async (id: string) => {
    if (!confirm('确定删除此活动？关联的进度记录会一起清理。')) return;
    const res = await deleteLessonActivity(id);
    if (res.ok) await refresh();
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-theme bg-surface/85 backdrop-blur-md">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-black uppercase tracking-wider text-primary-theme">学案活动编排</span>
          <span className="text-xs text-muted">· {activities.length} 项活动</span>
        </div>
        <div className="flex items-center gap-2">
          <ExtensionPointRenderer
            slot="xuean.editor.toolbar"
            slotProps={{
              lessonId,
              activities: activities.map(toActivitySummary),
              refresh,
              lang,
            }}
            lang={lang}
          />
          <button
            type="button"
            onClick={() => setShowNewForm(true)}
            className="px-3 py-1.5 text-xs font-bold rounded-lg bg-primary-theme text-white hover:opacity-90 transition"
          >
            + 新增活动
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-2">
        {loading && <div className="text-center text-muted py-8">加载中…</div>}
        {loadError && (
          <div className="text-center text-rose-600 text-sm py-8">
            {loadError}
            <button type="button" onClick={refresh} className="ml-3 text-xs underline">
              重试
            </button>
          </div>
        )}
        {reorderError && <div className="text-center text-amber-600 text-xs py-1">{reorderError}</div>}
        {!loading && !loadError && activities.length === 0 && (
          <div className="text-center text-muted py-16 border-2 border-dashed border-theme rounded-xl">
            <p className="text-sm">还没有活动</p>
            <p className="text-xs mt-1">点击上方「+ 新增活动」开始编排学案</p>
          </div>
        )}

        {activities.map((act, i) => (
          <ActivityCard
            key={act.id}
            activity={act}
            index={i}
            dragging={dragIndex === i}
            dragOver={overIndex === i && dragIndex !== i}
            onDragStart={() => setDragIndex(i)}
            onDragOver={() => setOverIndex(i)}
            onDragEnd={() => {
              setDragIndex(null);
              setOverIndex(null);
            }}
            onDrop={() => handleDrop(i)}
            types={typeOptions}
            onEdit={() => setEditing(act)}
            onDelete={() => handleDelete(act.id)}
          />
        ))}
      </div>

      {showNewForm && (
        <ActivityEditor
          lessonId={lessonId}
          types={typeOptions}
          onClose={() => setShowNewForm(false)}
          onSaved={async () => {
            setShowNewForm(false);
            await refresh();
          }}
        />
      )}
      {editing && (
        <ActivityEditor
          lessonId={lessonId}
          existing={editing}
          types={typeOptions}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await refresh();
          }}
        />
      )}
    </div>
  );
}

/** 活动卡片上的紧凑预览：只展示对教师编排最有用的配置摘要。 */
function summarizeActivity(activity: Activity): string[] {
  const summary: string[] = [];
  const config = parseActivityConfig(activity.config_json);
  if (activity.type === 'quiz') {
    summary.push(config.assignmentId ? '已布置试卷' : '未绑定试卷');
  }
  if (activity.type === 'reading') {
    summary.push(typeof config.content === 'string' && config.content.trim() ? '已填写阅读材料' : '未填写阅读材料');
  }
  if (activity.type === 'submission') {
    summary.push(
      typeof config.instructions === 'string' && config.instructions.trim() ? '已填写练习要求' : '未填写练习要求',
    );
  }
  if (activity.type === 'survey') {
    summary.push(`${readSurveyConfig(config).questions.length} 道调查题`);
  }
  if (activity.type === 'form') {
    summary.push(`${readFormConfig(config).fields.length} 个表单字段`);
  }
  if (activity.type === 'discussion') {
    summary.push(typeof config.prompt === 'string' && config.prompt.trim() ? '已设置讨论话题' : '未设置讨论话题');
  }
  if (activity.surface_id) summary.push('已绑定互动组件');
  if (activity.rubric_json) summary.push('含评价量规');
  if (activity.due_at) summary.push(`截止 ${new Date(activity.due_at).toLocaleString()}`);
  return summary;
}

function ActivityCard({
  activity,
  index,
  dragging,
  dragOver,
  onDragStart,
  onDragOver,
  onDragEnd,
  onDrop,
  types,
  onEdit,
  onDelete,
}: {
  activity: Activity;
  index: number;
  dragging: boolean;
  dragOver: boolean;
  onDragStart: () => void;
  onDragOver: () => void;
  onDragEnd: () => void;
  onDrop: () => void;
  types: ActivityTypeOption[];
  onEdit: () => void;
  onDelete: () => void;
}) {
  const typeLabel = types.find((t) => t.value === activity.type)?.label ?? activity.type;
  const summary = summarizeActivity(activity);
  const lang = useAppStore((s) => s.lang);
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        onDragStart();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onDragOver();
      }}
      onDragEnd={onDragEnd}
      onDrop={(e) => {
        e.preventDefault();
        onDrop();
      }}
      className={
        'flex items-start gap-2 p-3 rounded-xl border bg-surface transition ' +
        (dragging ? 'opacity-50 border-primary-theme/60 ' : 'border-theme hover:border-primary-theme/40 ') +
        (dragOver ? 'ring-2 ring-primary-theme/40 border-primary-theme/60' : '')
      }
    >
      {/* 拖拽手柄（活动排序统一走拖拽） */}
      <div className="flex flex-col items-center pt-0.5 shrink-0">
        <span className="text-muted cursor-grab select-none" aria-hidden="true" title="拖拽排序">
          ⋮⋮
        </span>
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-mono text-muted">#{index + 1}</span>
          <span className="text-xs px-1.5 py-0.5 rounded bg-primary-theme/10 text-primary-theme border border-primary-theme/20">
            {typeLabel}
          </span>
          {activity.required ? (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-500/10 text-rose-600">必做</span>
          ) : (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted/10 text-muted">可选</span>
          )}
          {!activity.visible && <span className="text-[10px] text-amber-600">已隐藏</span>}
          {activity.peer_review ? (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600">互评</span>
          ) : null}
          <span draggable={false} onPointerDown={(e) => e.stopPropagation()} onDragStart={(e) => e.stopPropagation()}>
            <ExtensionPointRenderer
              slot="xuean.activity.card.badge"
              slotProps={{ activity: toActivitySummary(activity), index, lang }}
              lang={lang}
            />
          </span>
        </div>
        <p className="mt-1 text-sm font-semibold text-main truncate">{activity.title}</p>
        {summary.length > 0 && (
          <p className="mt-0.5 text-[11px] text-muted truncate" title={summary.join(' · ')}>
            {summary.join(' · ')}
          </p>
        )}
      </div>

      <div className="flex gap-1 shrink-0">
        <span draggable={false} onPointerDown={(e) => e.stopPropagation()} onDragStart={(e) => e.stopPropagation()}>
          <ExtensionPointRenderer
            slot="xuean.activity.card.action"
            slotProps={{
              activity: toActivitySummary(activity),
              index,
              lang,
              commandPayload: { activityId: activity.id, lessonId: activity.lesson_id, index },
            }}
            lang={lang}
          />
        </span>
        <button
          type="button"
          onClick={onEdit}
          className="px-2 py-1 text-xs rounded border border-theme hover:bg-surface-secondary text-main"
        >
          编辑
        </button>
        <button
          type="button"
          onClick={onDelete}
          className="px-2 py-1 text-xs rounded border border-rose-500/30 hover:bg-rose-500/10 text-rose-600"
        >
          删除
        </button>
      </div>
    </div>
  );
}

function ActivityEditor({
  lessonId,
  existing,
  types,
  onClose,
  onSaved,
}: {
  lessonId: string;
  existing?: Activity;
  types: ActivityTypeOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const lang = useAppStore((s) => s.lang);
  const [form, setForm] = useState({
    type: existing?.type ?? 'reading',
    title: existing?.title ?? '',
    submissionType: existing?.submission_type ?? '',
    required: existing ? Boolean(existing.required) : true,
    visible: existing ? Boolean(existing.visible) : true,
    peerReview: existing ? Boolean(existing.peer_review) : false,
    releaseAt: existing?.release_at ? new Date(existing.release_at).toISOString().slice(0, 16) : '',
    dueAt: existing?.due_at ? new Date(existing.due_at).toISOString().slice(0, 16) : '',
    rubricJson: existing?.rubric_json ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // 非试题活动的类型专属配置（阅读正文、调查题目、表单字段等）。
  const [configDraft, setConfigDraft] = useState<Record<string, unknown>>(() =>
    parseActivityConfig(existing?.config_json),
  );

  // 试题活动：引用现有试卷 + 课时关联班级
  const existingAssessmentConfig = (() => {
    if (!existing?.config_json) return {} as Record<string, unknown>;
    try {
      const parsed = JSON.parse(existing.config_json) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  })();
  const [assessments, setAssessments] = useState<AssessmentSummary[]>([]);
  const [linkedClasses, setLinkedClasses] = useState<Array<{ id: string; name: string }>>([]);
  const [assessmentId, setAssessmentId] = useState(String(existingAssessmentConfig.assessmentId ?? ''));
  const [classId, setClassId] = useState(String(existingAssessmentConfig.classId ?? ''));

  useEffect(() => {
    if (form.type !== 'quiz') return;
    let cancelled = false;
    assessmentApi
      .list()
      .then((res) => {
        if (!cancelled) setAssessments(res.items);
      })
      .catch(() => {});
    getLessonLinkedClasses(lessonId).then((res) => {
      if (!cancelled && res.ok && res.data) {
        const list = res.data;
        setLinkedClasses(list);
        setClassId((current) => current || list[0]?.id || '');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [form.type, lessonId]);

  // 学习面绑定（可选）：阶段 3 起活动可挂一个 Surface 渲染内容。
  const [renderers, setRenderers] = useState<SurfaceRenderer[]>([]);
  const [surfaceRendererId, setSurfaceRendererId] = useState('');
  const [surfaceSourceKind, setSurfaceSourceKind] = useState('courseware');
  const [surfaceSourceId, setSurfaceSourceId] = useState('');
  const [surfaceMarkdown, setSurfaceMarkdown] = useState('');
  const [coursewarePickerOpen, setCoursewarePickerOpen] = useState(false);
  const [selectedCourseware, setSelectedCourseware] = useState<CoursewareRow | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/learning-surface-renderers')
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { data?: SurfaceRenderer[] } | null) => {
        if (cancelled || !body?.data) return;
        const list = body.data.filter((item) => item.sourceKinds.length > 0);
        setRenderers(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!existing?.surface_id) return;
    let cancelled = false;
    fetch(`/api/learning-surfaces/${encodeURIComponent(existing.surface_id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((row: { content_ref_json?: string } | null) => {
        if (cancelled || !row?.content_ref_json) return;
        try {
          const ref = JSON.parse(row.content_ref_json) as {
            rendererId?: string;
            source?: { kind?: string; id?: string };
            config?: { markdown?: string };
          };
          if (ref.rendererId) setSurfaceRendererId(ref.rendererId);
          if (ref.source?.kind) setSurfaceSourceKind(ref.source.kind);
          if (ref.source?.id) setSurfaceSourceId(ref.source.id);
          if (ref.config?.markdown) setSurfaceMarkdown(ref.config.markdown);
        } catch {
          // 内容引用损坏时保留空白表单，由教师重新绑定
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [existing?.surface_id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) {
      setError('标题必填');
      return;
    }
    setSaving(true);
    setError(null);

    if (form.type === 'quiz') {
      if (!assessmentId || !classId) {
        setSaving(false);
        setError('请选择试卷与班级');
        return;
      }
      const bound = await bindAssessmentActivity(lessonId, {
        assessmentId,
        classId,
        activityId: existing?.id,
        title: form.title.trim(),
        required: form.required,
        visible: form.visible,
      });
      setSaving(false);
      if (!bound.ok) {
        setError((bound.error as { error?: string })?.error ?? '保存失败');
        return;
      }
      onSaved();
      return;
    }

    const payload: Record<string, unknown> = {
      type: form.type,
      title: form.title.trim(),
      required: form.required,
      visible: form.visible,
      peerReview: form.peerReview,
      releaseAt: form.releaseAt ? new Date(form.releaseAt).getTime() : null,
      dueAt: form.dueAt ? new Date(form.dueAt).getTime() : null,
      rubricJson: form.rubricJson.trim() || null,
      config: configDraft,
    };
    if (form.type === 'submission') {
      const acceptText = configDraft.acceptText !== false;
      const acceptLink = configDraft.acceptLink !== false;
      payload.submissionType = [acceptText ? 'text' : '', acceptLink ? 'link' : ''].filter(Boolean).join(',') || null;
    } else if (form.submissionType) {
      payload.submissionType = form.submissionType;
    }

    // 有资源才绑定；已有 Surface 但清空了输入则解绑。
    const isInlineSource = surfaceSourceKind === 'inline';
    if (surfaceRendererId && (surfaceSourceId.trim() || (isInlineSource && surfaceMarkdown.trim()))) {
      payload.surface = {
        rendererId: surfaceRendererId,
        source: { kind: surfaceSourceKind, ...(isInlineSource ? {} : { id: surfaceSourceId.trim() }) },
        config: {
          title: form.title.trim(),
          ...(isInlineSource && surfaceMarkdown.trim() ? { markdown: surfaceMarkdown } : {}),
        },
      };
    } else if (existing?.surface_id) {
      payload.surface = null;
    }

    const res = existing
      ? await updateLessonActivity(existing.id, payload)
      : await createLessonActivity(lessonId, payload);

    setSaving(false);
    if (!res.ok) {
      setError(res.error?.error ?? '保存失败');
      return;
    }
    onSaved();
  };

  // 分组级扩展槽（xuean.activity.editor.section）的共享上下文：
  // 只下发这些白名单字段，不把整个表单状态交给插件。
  const editorExtensionProps = {
    activityType: form.type,
    activity: existing ? toActivitySummary(existing) : null,
    lessonId,
    onSaved,
    lang,
  };

  return (
    <div
      className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={existing ? '编辑活动' : '新增活动'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-3xl max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain bg-surface rounded-2xl border border-theme shadow-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold">{existing ? '编辑活动' : '新增活动'}</h3>
          <button
            type="button"
            onClick={onClose}
            className="text-muted hover:text-main w-7 h-7 rounded hover:bg-surface-secondary"
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        {/* 区块 1：基本信息。分组用 fieldset/legend 表达语义，颜色只做视觉锚点。 */}
        <FormSection
          tone="neutral"
          title="基本信息"
          hint="先确定活动类型与标题，下方区块会随类型变化。"
          sectionId="basic"
          extensionProps={editorExtensionProps}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-muted">活动类型</label>
              <select
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
              >
                {types.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-muted">标题</label>
              <input
                type="text"
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="例如：阅读第 3 章"
                className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
                autoFocus
              />
            </div>
          </div>
        </FormSection>

        {/* 区块 2：内容配置（与活动类型绑定）。无关类型整块不占位。 */}
        {isPluginActivityType(form.type) ||
        form.type === 'quiz' ||
        ['reading', 'submission', 'survey', 'form', 'discussion'].includes(form.type) ? (
          <FormSection
            tone="sky"
            title="内容配置"
            hint="这部分由活动类型决定：插件活动由插件接管，测验引用试卷，其余填写练习要求等。"
            sectionId="config"
            extensionProps={editorExtensionProps}
          >
            {/* 插件活动：编辑能力由插件提供；未加载时仍可保存通用字段。 */}
            {isPluginActivityType(form.type) ? (
              <div className="space-y-2">
                <p className="text-xs font-bold text-main">插件活动配置</p>
                <p className="text-[10px] text-muted">该活动类型由第三方插件提供。</p>
                <ExtensionPointRenderer
                  slot="xuean.activity.editor"
                  slotProps={{ activityType: form.type, activity: existing ?? null, lessonId, onSaved }}
                  fallback={<p className="text-[11px] text-amber-600">插件未加载，暂时只能编辑下方的通用字段。</p>}
                />
              </div>
            ) : null}

            {form.type === 'quiz' ? (
              <div className="space-y-2">
                <p className="text-xs font-bold text-main">引用试卷</p>
                <p className="text-[10px] text-muted">保存时复用已有的试卷布置，没有则自动发布到所选班级。</p>
                <label className="block text-xs font-semibold text-muted">试卷</label>
                <select
                  value={assessmentId}
                  onChange={(e) => setAssessmentId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
                >
                  <option value="">请选择试卷</option>
                  {assessments.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title} · {item.status} · {item.itemCount} 题
                    </option>
                  ))}
                </select>
                <label className="block text-xs font-semibold text-muted">班级</label>
                <select
                  value={classId}
                  onChange={(e) => setClassId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
                >
                  <option value="">请选择班级</option>
                  {linkedClasses.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
                {assessments.length === 0 && (
                  <p className="text-[10px] text-amber-600">还没有可用试卷，请先在测评中心创建。</p>
                )}
              </div>
            ) : null}

            {!isPluginActivityType(form.type) &&
            form.type !== 'quiz' &&
            ['reading', 'submission', 'survey', 'form', 'discussion'].includes(form.type) ? (
              <ActivityConfigEditor type={form.type} value={configDraft} onChange={setConfigDraft} />
            ) : null}
          </FormSection>
        ) : null}

        {/* 区块 3：提交与时间 */}
        <FormSection
          tone="violet"
          title="提交与时间"
          hint="留空即「立即对学生可见」与「无截止时间」。"
          sectionId="schedule"
          extensionProps={editorExtensionProps}
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-muted">提交物类型（可选）</label>
              <input
                type="text"
                value={form.submissionType}
                onChange={(e) => setForm({ ...form, submissionType: e.target.value })}
                placeholder="file / text / link 等"
                className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-muted">发布时间（可选）</label>
              <input
                type="datetime-local"
                value={form.releaseAt}
                onChange={(e) => setForm({ ...form, releaseAt: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
              />
              <p className="text-[10px] text-muted">留空 = 立即对学生可见</p>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-semibold text-muted">截止时间（可选）</label>
              <input
                type="datetime-local"
                value={form.dueAt}
                onChange={(e) => setForm({ ...form, dueAt: e.target.value })}
                className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
              />
              <p className="text-[10px] text-muted">留空 = 无截止</p>
            </div>
          </div>
        </FormSection>

        {/* 区块 4：标记 */}
        <FormSection
          tone="emerald"
          title="标记"
          hint="决定学生端是否必须完成、是否可见，以及是否开放互评。"
          sectionId="flags"
          extensionProps={editorExtensionProps}
        >
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={form.required}
                onChange={(e) => setForm({ ...form, required: e.target.checked })}
              />
              必做
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={form.visible}
                onChange={(e) => setForm({ ...form, visible: e.target.checked })}
              />
              对学生可见
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={form.peerReview}
                onChange={(e) => setForm({ ...form, peerReview: e.target.checked })}
              />
              互评（P1 激活）
            </label>
          </div>
        </FormSection>

        {/* 区块 5：评分 */}
        <FormSection
          tone="amber"
          title="评分"
          hint="批阅时参考此量规打分。留空则使用自由分。"
          sectionId="grading"
          extensionProps={editorExtensionProps}
        >
          <label className="block text-xs font-semibold text-muted">评价量规（可选，JSON）</label>
          <textarea
            value={form.rubricJson}
            onChange={(e) => setForm({ ...form, rubricJson: e.target.value })}
            rows={4}
            placeholder='例如：[{"criterion":"内容完整","weight":0.5,"maxScore":10},{"criterion":"表达清晰","weight":0.5,"maxScore":10}]'
            className="w-full px-3 py-2 text-xs rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40 font-mono"
          />
        </FormSection>

        {/* 区块 6：互动组件。两步式：先选渲染器，再选内容来源并绑定具体内容。 */}
        <FormSection
          tone="primary"
          title="互动组件内容（可选）"
          hint="绑定后学生端由统一宿主渲染；选「不绑定」则只保留上方内容。"
          sectionId="surface"
          extensionProps={editorExtensionProps}
        >
          <div role="radiogroup" aria-label="互动组件渲染方式" className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              role="radio"
              aria-checked={!surfaceRendererId}
              onClick={() => setSurfaceRendererId('')}
              className={choiceCardClass(!surfaceRendererId)}
            >
              <span className="block text-xs font-semibold">不绑定</span>
              <span className="mt-0.5 block text-[10px] text-muted">学生端不渲染互动组件</span>
            </button>
            {renderers.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={surfaceRendererId === item.id}
                onClick={() => setSurfaceRendererId(item.id)}
                className={choiceCardClass(surfaceRendererId === item.id)}
              >
                <span className="block text-xs font-semibold">{item.label}</span>
                <span className="mt-0.5 block text-[10px] text-muted">
                  {item.sourceKinds.map(describeSourceKind).join(' / ')}
                </span>
              </button>
            ))}
          </div>

          {surfaceRendererId ? (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold text-muted">内容来源</p>
              <div role="radiogroup" aria-label="互动组件内容来源" className="flex flex-wrap gap-2">
                {(renderers.find((item) => item.id === surfaceRendererId)?.sourceKinds ?? ['courseware']).map(
                  (kind) => (
                    <button
                      key={kind}
                      type="button"
                      role="radio"
                      aria-checked={surfaceSourceKind === kind}
                      onClick={() => setSurfaceSourceKind(kind)}
                      className={segmentClass(surfaceSourceKind === kind)}
                    >
                      {describeSourceKind(kind)}
                    </button>
                  ),
                )}
              </div>

              {surfaceSourceKind === 'inline' ? (
                <textarea
                  value={surfaceMarkdown}
                  onChange={(e) => setSurfaceMarkdown(e.target.value)}
                  rows={4}
                  placeholder={'# 第一页\n---\n## 第二页'}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-theme bg-surface text-main font-mono focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
                />
              ) : surfaceSourceKind === 'courseware' ? (
                coursewarePickerOpen ? (
                  <CoursewarePicker
                    value={surfaceSourceId}
                    onChange={(uuid, row) => {
                      setSurfaceSourceId(uuid);
                      setSelectedCourseware(row ?? null);
                      setCoursewarePickerOpen(false);
                    }}
                  />
                ) : surfaceSourceId ? (
                  <SelectedCoursewareCard
                    uuid={surfaceSourceId}
                    row={selectedCourseware}
                    activityId={existing?.id}
                    lessonId={lessonId}
                    lang={lang}
                    onChange={() => setCoursewarePickerOpen(true)}
                    onClear={() => {
                      setSurfaceSourceId('');
                      setSelectedCourseware(null);
                      setCoursewarePickerOpen(false);
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setCoursewarePickerOpen(true)}
                    className="w-full rounded-lg border border-theme bg-surface px-3 py-2 text-left text-sm text-main hover:bg-surface-secondary"
                  >
                    选择互动课件
                  </button>
                )
              ) : (
                <div className="space-y-1">
                  <input
                    type="text"
                    value={surfaceSourceId}
                    onChange={(e) => setSurfaceSourceId(e.target.value)}
                    placeholder="资源 ID"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main font-mono focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
                  />
                  <p className="text-[10px] text-muted">资源 ID 可在「系统资源库」列表里复制。</p>
                </div>
              )}
            </div>
          ) : null}
        </FormSection>

        {error && <p className="text-xs text-rose-600">{error}</p>}

        <div className="sticky bottom-0 -mx-5 -mb-5 flex justify-end gap-2 border-t border-theme bg-surface px-5 py-3">
          <ExtensionPointRenderer
            slot="xuean.activity.editor.footer"
            slotProps={{
              activityType: form.type,
              activity: existing ? toActivitySummary(existing) : null,
              lessonId,
              lang,
              onSaved,
              commandPayload: { activityId: existing?.id, lessonId, activityType: form.type },
            }}
            lang={lang}
          />
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm rounded-lg border border-theme hover:bg-surface-secondary"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-sm font-bold rounded-lg bg-primary-theme text-white hover:opacity-90 disabled:opacity-50"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </form>
    </div>
  );
}
