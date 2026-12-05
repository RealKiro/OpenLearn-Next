/**
 * 互动课件选择器（教师端）。
 * - 列出 /api/courseware 已有课件，支持搜索与刷新
 * - 支持上传 .html/.htm/.zip；ZIP 无唯一入口页时让教师选择入口后 confirm
 * - 对外只暴露课件 UUID，调用方自行决定存到 content_json / Surface source
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatBytes } from '../../../utils/formatBytes';

export type CoursewareRow = {
  id: string;
  uuid: string;
  name: string;
  type: string;
  entry: string | null;
  created_at?: number;
  /** 以下为迁移 089 起可用的元数据；存量课件可能为空 */
  original_name?: string;
  size_bytes?: number;
  mime?: string;
  uploader_id?: string;
  uploader_name?: string;
  protocol?: string;
};

interface Props {
  /** 已选中的课件 UUID */
  value: string;
  /** 选中课件时回调；未选择时 row 为 undefined */
  onChange: (uuid: string, row?: CoursewareRow) => void;
  /** 选择框占位文案 */
  placeholder?: string;
  /** 是否展示上传入口 */
  allowUpload?: boolean;
}

type UploadResult = {
  success?: boolean;
  id?: string;
  uuid?: string;
  name?: string;
  entry?: string;
  need_select_entry?: boolean;
  candidates?: string[];
  error?: string;
  /** IL0AY5 P3-a：命中相同内容时后端返回 409 + COURSEWARE_DUPLICATE */
  code?: string;
  duplicate?: DuplicateCourseware;
};

/** 内容哈希命中的已有课件（后端只回传展示所需的最小字段）。 */
export type DuplicateCourseware = {
  id: string;
  uuid: string;
  name: string;
  type?: string;
  entry?: string;
  uploaderName?: string;
  createdAt?: number;
};

type PendingUpload = {
  name: string;
  filename: string;
  base64Data: string;
};

/** 兼容裸数组 / `{data}` / `{data:{rows}}` / `{rows}` 四种历史响应形状。 */
export function normalizeCoursewareList(body: unknown): CoursewareRow[] {
  if (Array.isArray(body)) return body as CoursewareRow[];
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>;
    if (Array.isArray(record.data)) return record.data as CoursewareRow[];
    if (record.data && typeof record.data === 'object' && Array.isArray((record.data as any).rows)) {
      return (record.data as any).rows as CoursewareRow[];
    }
    if (Array.isArray(record.rows)) return record.rows as CoursewareRow[];
  }
  return [];
}

export function CoursewarePicker({ value, onChange, placeholder = '请选择互动课件', allowUpload = true }: Props) {
  const [rows, setRows] = useState<CoursewareRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [keyword, setKeyword] = useState('');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingEntry, setPendingEntry] = useState<{
    uuid: string;
    name: string;
    candidates: string[];
    entry: string;
  } | null>(null);
  // IL0AY5 P3-a：命中相同内容时把原始上传参数留住，供「仍然上传」重发。
  const [pendingDuplicate, setPendingDuplicate] = useState<(PendingUpload & { duplicate: DuplicateCourseware }) | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/courseware');
      const body = res.ok ? await res.json() : null;
      setRows(normalizeCoursewareList(body));
      if (!res.ok) setError('课件列表加载失败');
    } catch {
      setError('课件列表加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const filtered = useMemo(() => {
    const key = keyword.trim().toLowerCase();
    if (!key) return rows;
    return rows.filter((row) => row.name.toLowerCase().includes(key));
  }, [rows, keyword]);

  const selectRow = (uuid: string) => {
    const row = rows.find((item) => item.uuid === uuid);
    onChange(uuid, row);
  };

  const submitUpload = async (payload: PendingUpload, allowDuplicate = false) => {
    setUploading(true);
    setError(null);
    try {
      const res = await fetch('/api/courseware/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: payload.name,
          filename: payload.filename,
          base64Data: payload.base64Data,
          ...(allowDuplicate ? { allowDuplicate: true } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as UploadResult;
      if (!res.ok || !body.success) {
        // 内容重复不是错误：交给教师选择「复用已有」还是「仍然上传」。
        if (body.code === 'COURSEWARE_DUPLICATE' && body.duplicate) {
          setPendingDuplicate({ ...payload, duplicate: body.duplicate });
          return;
        }
        setError(body.error ?? '上传失败');
        return;
      }
      setPendingDuplicate(null);
      if (body.need_select_entry) {
        const candidates = body.candidates ?? [];
        setPendingEntry({
          uuid: String(body.uuid),
          name: String(body.name ?? payload.name),
          candidates,
          entry: candidates[0] ?? '',
        });
        return;
      }
      await refresh();
      if (body.uuid)
        onChange(body.uuid, {
          id: String(body.id ?? ''),
          uuid: String(body.uuid),
          name: String(body.name ?? payload.name),
          type: payload.filename.toLowerCase().endsWith('.zip') ? 'folder' : 'html',
          entry: body.entry ?? null,
        });
    } catch (err) {
      setError((err as Error).message || '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const handleFile = async (file: File) => {
    setError(null);
    setPendingDuplicate(null);
    const ext = file.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? '';
    if (!['.html', '.htm', '.zip'].includes(ext)) {
      setError('仅支持 .html / .htm / .zip 课件');
      return;
    }
    try {
      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('读取文件失败'));
        reader.readAsDataURL(file);
      });
      await submitUpload({ name: file.name.replace(/\.[^.]+$/, ''), filename: file.name, base64Data });
    } catch (err) {
      setError((err as Error).message || '上传失败');
    }
  };

  /** 复用已有课件：不新建 courseware / res_* 行，直接把已有 uuid 交给调用方。 */
  const reuseDuplicate = () => {
    if (!pendingDuplicate) return;
    const { duplicate } = pendingDuplicate;
    onChange(duplicate.uuid, {
      id: duplicate.id,
      uuid: duplicate.uuid,
      name: duplicate.name,
      type: duplicate.type ?? 'html',
      entry: duplicate.entry ?? null,
    });
    setPendingDuplicate(null);
  };

  const confirmEntry = async () => {
    if (!pendingEntry || !pendingEntry.entry) return;
    setUploading(true);
    setError(null);
    try {
      const res = await fetch('/api/courseware/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uuid: pendingEntry.uuid, name: pendingEntry.name, entry: pendingEntry.entry }),
      });
      const body = (await res.json().catch(() => ({}))) as UploadResult;
      if (!res.ok || !body.success) {
        setError(body.error ?? '确认入口失败');
        return;
      }
      const confirmedUuid = String(body.uuid ?? pendingEntry.uuid);
      setPendingEntry(null);
      await refresh();
      onChange(confirmedUuid, {
        id: String(body.id ?? ''),
        uuid: confirmedUuid,
        name: String(body.name ?? pendingEntry.name),
        type: 'folder',
        entry: body.entry ?? pendingEntry.entry,
      });
    } catch (err) {
      setError((err as Error).message || '确认入口失败');
    } finally {
      setUploading(false);
    }
  };

  const duplicateMeta = pendingDuplicate
    ? [
        pendingDuplicate.duplicate.uploaderName,
        pendingDuplicate.duplicate.createdAt ? new Date(pendingDuplicate.duplicate.createdAt).toLocaleString() : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  return (
    <div className="space-y-2 rounded-lg border border-theme p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-main">互动课件</p>
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="text-[10px] text-muted hover:text-main disabled:opacity-40"
        >
          {loading ? '加载中…' : '刷新列表'}
        </button>
      </div>

      <input
        type="text"
        value={keyword}
        onChange={(e) => setKeyword(e.target.value)}
        placeholder="搜索课件名称"
        className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
      />

      <select
        value={value}
        onChange={(e) => selectRow(e.target.value)}
        className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
      >
        <option value="">{placeholder}</option>
        {filtered.map((row) => (
          <option key={row.uuid} value={row.uuid}>
            {row.name}（{row.type === 'folder' ? 'ZIP 包' : 'HTML'}
            {row.size_bytes ? ` · ${formatBytes(row.size_bytes)}` : ''}）
          </option>
        ))}
      </select>

      {!loading && rows.length === 0 && (
        <p className="text-[10px] text-muted">还没有课件，可上传 HTML 或 ZIP 交互式课件。</p>
      )}

      {allowUpload && (
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".html,.htm,.zip"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleFile(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="px-3 py-1.5 text-xs font-bold rounded-lg border border-theme hover:bg-surface-secondary disabled:opacity-40 text-main"
          >
            {uploading ? '上传中…' : '上传课件'}
          </button>
          <span className="text-[10px] text-muted">支持 .html / .htm / .zip</span>
        </div>
      )}

      {pendingDuplicate && (
        <div role="status" className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2">
          <p className="text-[11px] text-amber-700">
            已存在相同内容的课件：{pendingDuplicate.duplicate.name}
            {duplicateMeta && `（${duplicateMeta}）`}
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingDuplicate(null)}
              className="px-3 py-1.5 text-xs rounded-lg border border-theme hover:bg-surface-secondary"
            >
              取消
            </button>
            <button
              type="button"
              onClick={reuseDuplicate}
              className="px-3 py-1.5 text-xs font-bold rounded-lg bg-primary-theme text-white hover:opacity-90"
            >
              复用已有课件
            </button>
            <button
              type="button"
              onClick={() => void submitUpload(pendingDuplicate, true)}
              disabled={uploading}
              className="px-3 py-1.5 text-xs rounded-lg border border-theme hover:bg-surface-secondary disabled:opacity-50"
            >
              仍然上传新副本
            </button>
          </div>
        </div>
      )}

      {pendingEntry && (
        <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-2">
          <p className="text-[11px] text-amber-700">ZIP 中有多个入口页，请选择要展示的页面：</p>
          <select
            value={pendingEntry.entry}
            onChange={(e) => setPendingEntry({ ...pendingEntry, entry: e.target.value })}
            className="w-full px-3 py-2 text-sm rounded-lg border border-theme bg-surface text-main focus:outline-none focus:ring-2 focus:ring-primary-theme/40"
          >
            {pendingEntry.candidates.map((candidate) => (
              <option key={candidate} value={candidate}>
                {candidate}
              </option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPendingEntry(null)}
              className="px-3 py-1.5 text-xs rounded-lg border border-theme hover:bg-surface-secondary"
            >
              取消
            </button>
            <button
              type="button"
              onClick={confirmEntry}
              disabled={uploading || !pendingEntry.entry}
              className="px-3 py-1.5 text-xs font-bold rounded-lg bg-primary-theme text-white hover:opacity-90 disabled:opacity-50"
            >
              确认入口
            </button>
          </div>
        </div>
      )}

      {error && <p className="text-[11px] text-rose-600">{error}</p>}
    </div>
  );
}
