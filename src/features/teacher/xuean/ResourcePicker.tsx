/**
 * 系统资源库选择器（教师端）。
 *
 * - 列出 /api/resources 中的系统资源（id / name / type）；
 * - 支持直接上传单 HTML 或完整文件夹，上传即写入 system_resources，
 *   并用返回的 id 回调 onChange —— 「上传」「入库」「关联」一步完成；
 * - 主要消费方：白板互动组件的内容绑定面板；系统资源库弹窗共用 uploadService。
 */
import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type InputHTMLAttributes } from 'react';
import { FileCode2, FolderUp, Loader2, RefreshCw } from 'lucide-react';
import {
  uploadFolderResource,
  uploadHtmlResource,
  type ResourceUploadResult,
} from '../../../services/resourceUploadService.js';

export interface ResourceRow {
  id: string;
  name: string;
  type: string;
  created_at?: number;
}

interface ResourcePickerProps {
  /** 已选中的资源 id */
  value: string;
  /** 选中 / 上传成功时回调；row 为 undefined 表示历史引用不在列表中 */
  onChange: (id: string, row?: ResourceRow) => void;
  placeholder?: string;
  label?: string;
  /** 是否展示上传入口 */
  allowUpload?: boolean;
  className?: string;
}

/**
 * React 19 的类型里没有 webkitdirectory（非标准前缀属性）。
 * 集中在此断言一次，组件其余部分保持类型安全。
 */
const DIRECTORY_INPUT_PROPS = {
  webkitdirectory: '',
  directory: '',
} as unknown as InputHTMLAttributes<HTMLInputElement>;

function normalizeRows(body: unknown): ResourceRow[] {
  if (!Array.isArray(body)) return [];
  const rows: ResourceRow[] = [];
  for (const raw of body as unknown[]) {
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    if (typeof record.id !== 'string') continue;
    rows.push({
      id: record.id,
      name: typeof record.name === 'string' && record.name ? record.name : record.id,
      type: typeof record.type === 'string' ? record.type : '',
      ...(typeof record.created_at === 'number' ? { created_at: record.created_at } : {}),
    });
  }
  return rows;
}

export function ResourcePicker({
  value,
  onChange,
  placeholder = '请选择资源库资源',
  label = '资源库资源',
  allowUpload = true,
  className = '',
}: ResourcePickerProps) {
  const [rows, setRows] = useState<ResourceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const htmlInputRef = useRef<HTMLInputElement>(null);
  const directoryInputRef = useRef<HTMLInputElement>(null);
  const selectId = useId();
  const errorId = useId();

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/resources');
      if (!res.ok) throw new Error('资源列表加载失败');
      setRows(normalizeRows(await res.json()));
    } catch (err) {
      setError(err instanceof Error ? err.message : '资源列表加载失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const commitUpload = useCallback(
    async (task: Promise<ResourceUploadResult>) => {
      setUploading(true);
      setError(null);
      setStatus(null);
      try {
        const result = await task;
        await refresh();
        onChange(result.id, { id: result.id, name: result.name, type: result.type });
        setStatus(`已上传并加入系统资源库：${result.name}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : '上传失败');
      } finally {
        setUploading(false);
      }
    },
    [onChange, refresh],
  );

  const handleHtmlFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) void commitUpload(uploadHtmlResource(file));
  };

  const handleFolderFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files;
    event.target.value = '';
    if (files && files.length > 0) void commitUpload(uploadFolderResource(files));
  };

  const handleSelect = (event: ChangeEvent<HTMLSelectElement>) => {
    const id = event.target.value;
    setError(null);
    setStatus(null);
    onChange(
      id,
      rows.find((row) => row.id === id),
    );
  };

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={selectId} className="text-xs font-semibold text-muted">
          {label}
        </label>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading || uploading}
          className="flex items-center gap-1 text-[10px] text-muted hover:text-main disabled:opacity-40"
        >
          <RefreshCw size={10} aria-hidden="true" />
          {loading ? '加载中…' : '刷新列表'}
        </button>
      </div>

      <select
        id={selectId}
        value={value}
        onChange={handleSelect}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className="w-full px-2 py-1.5 border border-theme rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-primary-theme bg-surface text-main"
      >
        <option value="">{placeholder}</option>
        {value && !rows.some((row) => row.id === value) ? <option value={value}>{value}（历史引用）</option> : null}
        {rows.map((row) => (
          <option key={row.id} value={row.id}>
            {row.name}（{row.type === 'folder' ? '文件夹' : 'HTML'}）
          </option>
        ))}
      </select>

      {allowUpload ? (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={htmlInputRef}
            type="file"
            accept=".html,.htm"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={handleHtmlFile}
          />
          <input
            ref={directoryInputRef}
            type="file"
            {...DIRECTORY_INPUT_PROPS}
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={handleFolderFiles}
          />
          <button
            type="button"
            onClick={() => htmlInputRef.current?.click()}
            disabled={uploading}
            className="px-2 py-1 rounded-lg border border-theme text-[11px] font-semibold text-main hover:bg-surface-secondary disabled:opacity-50 flex items-center gap-1"
          >
            <FileCode2 size={12} aria-hidden="true" />
            上传 HTML
          </button>
          <button
            type="button"
            onClick={() => directoryInputRef.current?.click()}
            disabled={uploading}
            className="px-2 py-1 rounded-lg border border-theme text-[11px] font-semibold text-main hover:bg-surface-secondary disabled:opacity-50 flex items-center gap-1"
          >
            <FolderUp size={12} aria-hidden="true" />
            上传文件夹
          </button>
          {uploading ? (
            <span className="flex items-center gap-1 text-[11px] text-muted">
              <progress aria-label="上传资源中" className="sr-only" />
              <Loader2
                size={12}
                className="animate-spin motion-reduce:animate-[spin_6s_linear_infinite]"
                aria-hidden="true"
              />
              上传中…
            </span>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p id={errorId} role="alert" className="text-[11px] text-rose-600">
          {error}
        </p>
      ) : null}
      {status ? (
        <p role="status" className="text-[11px] text-emerald-600">
          {status}
        </p>
      ) : null}
      {allowUpload ? (
        <p className="text-[10px] text-muted">支持 .html/.htm 或完整文件夹；上传后自动加入系统资源库并选中。</p>
      ) : null}
    </div>
  );
}

export default ResourcePicker;
