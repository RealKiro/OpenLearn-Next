/**
 * 题干 / 选项的 Markdown 输入与预览（Issue IL01UJ）。
 *
 * 编辑态是原生 textarea（不引入 contentEditable 的 XSS 面），预览用 react-markdown；
 * 工具栏按钮把本地图片上传到 /api/uploads/image 并追加 ![alt](/api/files/...) 引用。
 *
 * a11y：label 用 htmlFor/id 关联；编辑/预览切换是 aria-pressed 切换按钮
 * （选中态同时用下划线形状标识，不靠颜色）；错误信息用 role="alert" 播报。
 */
import React, { useId, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { bankUrlTransform } from './markdown-policy.js';

const INPUT =
  'w-full px-2.5 py-1.5 border border-theme rounded-lg text-xs bg-surface text-main focus:outline-none focus:ring-1 focus:ring-indigo-500';
const TOOLBAR_BUTTON =
  'inline-flex items-center gap-1 px-2 py-1 text-2xs font-semibold text-muted border-b-2 border-transparent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-indigo-500 cursor-pointer';

interface Props {
  value: string;
  onChange: (next: string) => void;
  lang: 'zh' | 'en';
  label: string;
  /** 选项等密集场景：标签视觉隐藏但仍可被读屏识别。 */
  compact?: boolean;
  rows?: number;
  disabled?: boolean;
  placeholder?: string;
  ariaDescribedBy?: string;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(String(file.name)));
    reader.readAsDataURL(file);
  });
}

export function MarkdownField({
  value,
  onChange,
  lang,
  label,
  compact,
  rows = 2,
  disabled,
  placeholder,
  ariaDescribedBy,
}: Props) {
  const id = useId();
  const textareaId = `${id}-input`;
  const previewId = `${id}-preview`;
  const fileRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const zh = lang === 'zh';

  const insertImage = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const base64Data = await readAsBase64(file);
      const res = await fetch('/api/uploads/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename: file.name, base64Data, accessScope: 'question' }),
      });
      const body = (await res.json().catch(() => ({}))) as { fileUrl?: string; error?: string };
      if (!res.ok || !body.fileUrl) throw new Error(body.error ?? (zh ? '图片上传失败' : 'Image upload failed'));
      const alt = file.name.replace(/[\[\]\r\n]/g, '_');
      onChange(`${value}${value && !value.endsWith('\n') ? '\n' : ''}![${alt}](${body.fileUrl})\n`);
      setPreview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="space-y-1">
      <label htmlFor={textareaId} className={compact ? 'sr-only' : 'block text-2xs font-semibold text-muted'}>
        {label}
      </label>
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          aria-pressed={!preview}
          onClick={() => setPreview(false)}
          className={`${TOOLBAR_BUTTON} ${!preview ? 'border-indigo-600 text-main' : ''}`}
        >
          {zh ? '编辑' : 'Edit'}
        </button>
        <button
          type="button"
          aria-pressed={preview}
          onClick={() => setPreview(true)}
          className={`${TOOLBAR_BUTTON} ${preview ? 'border-indigo-600 text-main' : ''}`}
        >
          {zh ? '预览' : 'Preview'}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          className="sr-only"
          tabIndex={-1}
          onChange={(event) => void insertImage(event.target.files?.[0])}
        />
        <button
          type="button"
          disabled={disabled || uploading}
          onClick={() => fileRef.current?.click()}
          className={`${TOOLBAR_BUTTON} disabled:opacity-50`}
        >
          {uploading ? (zh ? '上传中…' : 'Uploading…') : zh ? '插入图片' : 'Insert image'}
        </button>
      </div>

      {!preview ? (
        <textarea
          id={textareaId}
          name={compact ? undefined : label}
          rows={rows}
          value={value}
          disabled={disabled}
          placeholder={placeholder}
          aria-describedby={ariaDescribedBy}
          onChange={(event) => onChange(event.target.value)}
          className={INPUT}
        />
      ) : (
        <div
          id={previewId}
          role="region"
          aria-label={`${label} ${zh ? '预览' : 'preview'}`}
          tabIndex={0}
          className="min-h-[3rem] border border-theme rounded-lg px-2.5 py-1.5 text-xs bg-surface text-main prose prose-sm dark:prose-invert max-w-none focus:outline-none focus:ring-1 focus:ring-indigo-500 [&_img]:max-w-full [&_img]:h-auto"
        >
          {value ? (
            <ReactMarkdown urlTransform={bankUrlTransform}>{value}</ReactMarkdown>
          ) : (
            <span className="text-muted">{zh ? '（空）' : '(empty)'}</span>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-2xs text-rose-600">
          {error}
        </p>
      )}
    </div>
  );
}
