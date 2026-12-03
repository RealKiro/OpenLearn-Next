/**
 * 学案活动编辑器内的课件只读预览（IL00IP）。
 *
 * 预览地址与学生端渲染路径完全一致：`/runtime/:uuid/?ct=<token>`
 * （学生端见 `src/features/learning-surface/renderers/builtins.tsx` 的 HtmlCoursewareRenderer
 * → `src/features/courseware/CoursewareHost.tsx`）。
 *
 * 修复记录：此前这里用的是 `/api/courseware/:id?ct=`，而该路由只认 **VFS 正文**
 * （`vfs_nodes`），资源库来源（`res_*`）与上传来源（`cw_*`/uuidv7）的课件都不在 vfs_nodes 里，
 * 于是预览直接返回 404 `Courseware not found`（资源管理器里却能正常预览，因为那条链路走
 * `/api/resources/:id`）。`/runtime/:uuid` 则按 uuid 统一收敛两种来源（磁盘缓存 / system_resources /
 * vfs_nodes 回退），因此「教师预览 == 学生端渲染」不再分叉。
 *
 * token 链路不变：`/api/courseware/:id/access-token` → 短时 `?ct=` 拼进沙箱 iframe。
 * 面向弹窗内嵌：无工具栏、无全屏、不挂插件扩展槽，避免把 `fixed` 浮层套进 modal。
 *
 * 学情隔离：token 接口对教师/管理员复用固定的 'teacher' 预览 attempt
 * （server/utils/courseware-attempt.ts:83-93），不会写入学生作答流水。
 */
import { useEffect, useState } from 'react';

interface CoursewarePreviewFrameProps {
  /** 课件 uuid 或 id（access-token 路由两者都接受） */
  coursewareId: string;
  height?: number;
}

export function CoursewarePreviewFrame({ coursewareId, height = 420 }: CoursewarePreviewFrameProps) {
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setToken(null);
    setError(null);
    fetch(`/api/courseware/${encodeURIComponent(coursewareId)}/access-token`)
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((body: { token?: unknown } | null) => {
        if (cancelled) return;
        if (typeof body?.token === 'string' && body.token) setToken(body.token);
        else setError('预览令牌获取失败');
      })
      .catch(() => {
        if (!cancelled) setError('预览加载失败，请稍后重试');
      });
    return () => {
      cancelled = true;
    };
  }, [coursewareId]);

  return (
    <div className="overflow-hidden rounded-lg border border-theme bg-surface-secondary" style={{ height }}>
      {error ? (
        <p className="flex h-full items-center justify-center px-3 text-center text-xs text-rose-600">{error}</p>
      ) : token ? (
        <iframe
          src={`/runtime/${encodeURIComponent(coursewareId)}/?ct=${encodeURIComponent(token)}`}
          sandbox="allow-scripts allow-forms allow-downloads allow-modals"
          allow="autoplay; fullscreen"
          data-lms-bridge="true"
          data-courseware-uuid={coursewareId}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="h-full w-full border-none"
          title="课件预览"
        />
      ) : (
        <p className="flex h-full items-center justify-center text-xs text-muted">正在准备课件预览…</p>
      )}
    </div>
  );
}

export default CoursewarePreviewFrame;
