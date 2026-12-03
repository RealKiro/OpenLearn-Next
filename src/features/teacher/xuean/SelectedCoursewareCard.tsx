/**
 * 已选课件卡（IL00IP）：替换 XueanActivitiesPanel 里那句「已选择课件，点击更换」。
 *
 * 展示原始文件名、类型、大小、上传者、上传时间与 uuid 短码，并提供只读预览、
 * 更换与解绑。课件被删除后仍持有旧 uuid 的活动，渲染为警示态而不是空白。
 */
import { useEffect, useState } from 'react';
import { CoursewarePreviewFrame } from './CoursewarePreviewFrame';
import { normalizeCoursewareList, type CoursewareRow } from './CoursewarePicker';
import { formatBytes } from '../../../utils/formatBytes';
import { ExtensionPointRenderer } from '../../../plugin-host/extension-point-renderer';

interface SelectedCoursewareCardProps {
  /** 已绑定的课件 uuid（活动 contentRef.source.id） */
  uuid: string;
  /** 选择器刚回传的行；缺省时卡片自行按 uuid 回查列表 */
  row?: CoursewareRow | null;
  /** 所属活动与课节：下发给 `xuean.courseware.card.action` 的插件 */
  activityId?: string;
  lessonId?: string;
  lang?: string;
  /** 打开选择器更换课件 */
  onChange: () => void;
  /** 清空绑定 */
  onClear: () => void;
}

function formatTime(timestamp: number | undefined): string {
  if (!timestamp) return '时间未知';
  return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
}

export function SelectedCoursewareCard({
  uuid,
  row,
  activityId,
  lessonId,
  lang,
  onChange,
  onClear,
}: SelectedCoursewareCardProps) {
  const [resolved, setResolved] = useState<CoursewareRow | null>(row ?? null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    setPreviewOpen(false);
    setResolved(row ?? null);
    setLoadError(null);
    if (!uuid || row) return;
    let cancelled = false;
    setLoading(true);
    fetch('/api/courseware')
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((body: unknown) => {
        if (cancelled) return;
        setResolved(normalizeCoursewareList(body).find((item) => item.uuid === uuid) ?? null);
      })
      .catch(() => {
        if (!cancelled) setLoadError('课件信息加载失败，请稍后重试');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [uuid, row]);

  if (!uuid) return null;

  if (loading) {
    return (
      <p className="rounded-lg border border-theme bg-surface px-3 py-2 text-[11px] text-muted">正在读取课件信息…</p>
    );
  }

  if (loadError) {
    return <p className="rounded-lg border border-theme bg-surface px-3 py-2 text-[11px] text-rose-600">{loadError}</p>;
  }

  if (!resolved) {
    return (
      <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
        <p className="text-[11px] font-semibold text-amber-700">课件已删除或不可用</p>
        <p className="mt-0.5 text-[10px] text-muted">该活动仍指向课件 {uuid.slice(0, 8)}…，请重新选择。</p>
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            onClick={onChange}
            className="px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-theme hover:bg-surface-secondary text-main"
          >
            重新选择
          </button>
          <button
            type="button"
            onClick={onClear}
            className="px-2.5 py-1 text-[11px] rounded-lg border border-theme text-muted hover:text-main hover:bg-surface-secondary"
          >
            解绑
          </button>
        </div>
      </div>
    );
  }

  const title = resolved.original_name || resolved.name;
  const typeLabel = resolved.type === 'folder' ? 'ZIP 包' : 'HTML';
  const sizeLabel = formatBytes(resolved.size_bytes) || '大小未知';
  const uploaderLabel = resolved.uploader_name || '历史导入';

  return (
    <div className="rounded-lg border border-primary-theme/30 bg-surface p-3 space-y-2">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-main" title={title}>
            {title}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted">
            <span className="rounded border border-primary-theme/20 bg-primary-theme/10 px-1.5 py-0.5 font-semibold text-primary-theme">
              {typeLabel}
            </span>
            <span>{sizeLabel}</span>
            <span aria-hidden="true">·</span>
            <span>上传者：{uploaderLabel}</span>
            <span aria-hidden="true">·</span>
            <span>{formatTime(resolved.created_at)}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{resolved.uuid.slice(0, 8)}</span>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {/* 插件动作区：声明式 `{ id, label, commandType }` 会被渲染成行内按钮 */}
          <ExtensionPointRenderer
            slot="xuean.courseware.card.action"
            slotProps={{
              coursewareUuid: resolved.uuid,
              coursewareName: title,
              activityId,
              lessonId,
              lang,
              commandPayload: { coursewareUuid: resolved.uuid, activityId, lessonId },
            }}
            lang={lang}
            fallback={null}
          />
          <button
            type="button"
            onClick={onChange}
            className="rounded-lg border border-theme px-2 py-1 text-[11px] text-main hover:bg-surface-secondary"
          >
            更换
          </button>
          <button
            type="button"
            onClick={onClear}
            className="rounded-lg border border-theme px-2 py-1 text-[11px] text-muted hover:bg-surface-secondary hover:text-main"
          >
            解绑
          </button>
        </div>
      </div>

      {/* 原生 details 承担展开/收起与可访问性，不手写 aria-expanded 状态 */}
      <details
        open={previewOpen}
        onToggle={(event) => {
          const next = event.currentTarget.open;
          setPreviewOpen((prev) => (prev === next ? prev : next));
        }}
      >
        <summary className="cursor-pointer select-none text-[11px] font-semibold text-primary-theme">
          {previewOpen ? '收起预览' : '预览课件（教师端只读，不计入学情）'}
        </summary>
        {previewOpen ? (
          <div className="mt-2">
            <CoursewarePreviewFrame coursewareId={resolved.uuid} />
          </div>
        ) : null}
      </details>
    </div>
  );
}

export default SelectedCoursewareCard;
