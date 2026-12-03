/**
 * 题库批量导入面板（Issue IL011H）：模板下载 → 上传 → 逐行预览 → 确认写入。
 *
 * 解析与校验都在服务端（题型注册表是唯一权威），这里只负责文件读取、错误呈现与
 * 确认动作；插件槽 `assessment.bank.import.source` 保持独立，第三方题库仍可接入。
 *
 * 可访问性按 modern-web-guidance 的 forms / responsive-table /
 * accessible-error-announcement 指南实现：原生语义标签、`aria-describedby`、
 * `role="status"` 结果播报、可聚焦且带标题的表格滚动区、容器查询下的堆叠布局。
 */
import React, { useRef, useState } from 'react';
import { Download, FileUp, Loader2 } from 'lucide-react';
import { assessmentApi, ApiError, type BankImportPreview, type BankImportRow } from './api';
import { readBankImportFile } from './bankImportFile';
import { MarkdownText } from './MarkdownText.js';

const INPUT =
  'w-full px-2.5 py-1.5 border border-theme rounded-lg text-xs bg-surface text-main focus:outline-none focus:ring-1 focus:ring-indigo-500';
const BUTTON =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-theme text-xs font-bold text-main hover:bg-surface-secondary disabled:opacity-50 cursor-pointer';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface Props {
  lang: 'zh' | 'en';
  refresh: () => Promise<void>;
}

export function BankBatchImportPanel({ lang, refresh }: Props) {
  const zh = lang === 'zh';
  const [open, setOpen] = useState(false);
  const [fileName, setFileName] = useState('');
  const [format, setFormat] = useState<'csv' | 'xlsx'>('csv');
  const [payload, setPayload] = useState<string | null>(null);
  const [preview, setPreview] = useState<BankImportPreview | null>(null);
  const [visibility, setVisibility] = useState<'private' | 'school'>('private');
  const [skipInvalid, setSkipInvalid] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);

  const clearFile = () => {
    setFileName('');
    setPayload(null);
    setPreview(null);
    if (fileRef.current) fileRef.current.value = '';
  };

  const onFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    setError(null);
    setResult(null);
    if (!file) {
      clearFile();
      return;
    }
    try {
      const read = await readBankImportFile(file);
      setFormat(read.format);
      setPayload(read.payload);
      setFileName(file.name);
      setPreview(null);
    } catch (err: unknown) {
      clearFile();
      setError(errorMessage(err));
    }
  };

  const parseAndPreview = async () => {
    if (!payload) {
      setError(zh ? '请先选择 CSV 或 XLSX 文件。' : 'Please choose a CSV or XLSX file first.');
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const data = await assessmentApi.parseBankImport(format, payload);
      setPreview(data);
      // 把焦点移到汇总行，读屏用户能立刻听到「多少行有效 / 多少行出错」。
      requestAnimationFrame(() => summaryRef.current?.focus());
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const commit = async () => {
    if (!preview) return;
    const rows: BankImportRow[] = skipInvalid ? preview.rows.filter((row) => row.errors.length === 0) : preview.rows;
    if (rows.length === 0) {
      setError(zh ? '没有可导入的题目，请检查错误行。' : 'No importable rows; please check the errors.');
      return;
    }
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await assessmentApi.createBankItemsBatch({
        items: rows,
        visibility,
        skipInvalid,
        payload: payload ?? undefined,
        format,
      });
      setResult(
        zh
          ? `成功导入 ${response.created.length} 道题${response.skipped > 0 ? `，跳过 ${response.skipped} 道` : ''}。`
          : `Imported ${response.created.length} items${response.skipped > 0 ? `, skipped ${response.skipped}` : ''}.`,
      );
      clearFile();
      await refresh();
    } catch (err: unknown) {
      const detail = err instanceof ApiError ? err : null;
      const failed = Array.isArray(detail?.details?.failed) ? (detail.details!.failed as Array<{ row: number }>) : [];
      setError(
        failed.length > 0
          ? `${detail?.message ?? ''}（第 ${failed.map((entry) => entry.row).join('、')} 行）`
          : err instanceof ApiError
            ? err.message
            : errorMessage(err),
      );
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = async (target: 'csv' | 'xlsx') => {
    try {
      await assessmentApi.downloadBankImportTemplate(target);
    } catch (err: unknown) {
      setError(err instanceof ApiError ? err.message : errorMessage(err));
    }
  };

  return (
    <div className="pt-2">
      <style>{`
        .bank-preview-table { overflow: auto; max-inline-size: 100%; max-block-size: min(400px, 60vh); container-type: inline-size; }
        .bank-preview-table table { border-collapse: separate; border-spacing: 0; }
        .bank-preview-table thead { position: sticky; inset-block-start: 0; z-index: 1; }
        .bank-preview-table tbody th { position: sticky; inset-inline-start: 0; z-index: 1; }
        @container (width < 600px) {
          .bank-preview-table table, .bank-preview-table thead, .bank-preview-table tbody,
          .bank-preview-table tr, .bank-preview-table th, .bank-preview-table td { display: block; }
          .bank-preview-table thead { display: none; }
          .bank-preview-table tr { margin-block-end: 0.75rem; border: 1px solid #d1d5db; border-radius: 0.5rem; overflow: hidden; }
          .bank-preview-table tbody th { position: sticky; inset-block-start: 0; z-index: 2; }
          .bank-preview-table td::before { content: attr(data-label) ": "; font-weight: 600; }
        }
      `}</style>

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="bank-batch-import-body"
        className={BUTTON}
      >
        <FileUp size={13} />
        {zh ? '批量导入' : 'Batch import'}
      </button>

      {open && (
        <div id="bank-batch-import-body" className="mt-3 pt-3 border-t border-theme space-y-3">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void parseAndPreview();
            }}
            aria-labelledby="bank-batch-heading"
            className="space-y-3"
          >
            <h3 id="bank-batch-heading" className="text-xs font-bold text-main">
              {zh ? '从 CSV / XLSX 批量导入题目' : 'Import questions from CSV / XLSX'}
            </h3>

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => void downloadTemplate('csv')} className={BUTTON}>
                <Download size={12} />
                {zh ? '下载 CSV 模板' : 'CSV template'}
              </button>
              <button type="button" onClick={() => void downloadTemplate('xlsx')} className={BUTTON}>
                <Download size={12} />
                {zh ? '下载 XLSX 模板' : 'XLSX template'}
              </button>
            </div>

            <div>
              <label htmlFor="bank-import-file" className="block text-2xs font-semibold text-muted mb-1">
                {zh ? '题目文件' : 'Question file'}
              </label>
              <input
                id="bank-import-file"
                ref={fileRef}
                name="bankImportFile"
                type="file"
                accept=".csv,.xlsx"
                onChange={(event) => void onFileChange(event)}
                aria-describedby="bank-import-file-help"
                className={`${INPUT} file:mr-2 file:rounded-md file:border-0 file:bg-indigo-50 file:px-2 file:py-1 file:text-xs file:text-indigo-700`}
              />
              <p id="bank-import-file-help" className="text-2xs text-muted mt-1">
                {zh
                  ? '支持 .csv / .xlsx；表头为第一行。题干与选项支持 Markdown 图片（![说明](链接)）和多张配图；XLSX 嵌入图片会在确认导入时转成私有图片。'
                  : 'Supports .csv / .xlsx. First row is the header. Stems and options support Markdown images (![alt](url)) and multiple images; XLSX embedded images become private images on import.'}
                {fileName ? ` ${zh ? '已选择：' : 'Selected: '}${fileName}` : ''}
              </p>
            </div>

            <fieldset className="space-y-1">
              <legend className="text-2xs font-semibold text-muted">
                {zh
                  ? '整批可见范围（文件内单独指定时以文件为准）'
                  : 'Batch visibility (per-row value in the file wins)'}
              </legend>
              <div className="flex flex-wrap items-center gap-4">
                <label className="inline-flex items-center gap-1.5 text-xs text-main">
                  <input
                    type="radio"
                    name="batchVisibility"
                    value="private"
                    checked={visibility === 'private'}
                    onChange={() => setVisibility('private')}
                    className="accent-indigo-600"
                  />
                  {zh ? '仅自己' : 'Private'}
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs text-main">
                  <input
                    type="radio"
                    name="batchVisibility"
                    value="school"
                    checked={visibility === 'school'}
                    onChange={() => setVisibility('school')}
                    className="accent-indigo-600"
                  />
                  {zh ? '同校教师可见' : 'Teachers on this instance'}
                </label>
              </div>
            </fieldset>

            <button type="submit" disabled={busy} className={BUTTON}>
              {busy && <Loader2 size={13} className="animate-spin" />}
              {zh ? '解析并预览' : 'Parse & preview'}
            </button>
          </form>

          {error && (
            <p role="alert" className="text-xs text-rose-600">
              {error}
            </p>
          )}
          {result && (
            <p role="status" aria-live="polite" className="text-xs text-emerald-600">
              {result}
            </p>
          )}

          {preview && (
            <section aria-labelledby="bank-import-summary" className="space-y-2">
              <p
                id="bank-import-summary"
                ref={summaryRef}
                tabIndex={-1}
                role="status"
                aria-live="polite"
                className="text-xs font-semibold text-main focus:outline-none"
              >
                {zh
                  ? `共 ${preview.total} 行：${preview.validCount} 行有效，${preview.errorCount} 行有误。`
                  : `${preview.total} rows: ${preview.validCount} valid, ${preview.errorCount} with errors.`}
              </p>
              {(preview.imageDescriptors ?? []).length > 0 && (
                <p className="text-2xs text-amber-600">
                  {zh
                    ? `检测到 ${(preview.imageDescriptors ?? []).length} 张嵌入图片；预览不显示图片，确认导入后才上传并写入题目。`
                    : `${(preview.imageDescriptors ?? []).length} embedded image(s) detected; previews don't show them. They are uploaded on confirm.`}
                </p>
              )}
              {preview.missingTypes.length > 0 && (
                <p role="alert" className="text-xs text-rose-600">
                  {zh ? '缺少题型插件：' : 'Missing question type plugins: '}
                  {preview.missingTypes.join('、')}
                </p>
              )}
              {preview.warnings.map((warning) => (
                <p key={warning} className="text-2xs text-amber-600">
                  {warning}
                </p>
              ))}

              <div
                className="bank-preview-table border border-theme rounded-lg"
                tabIndex={0}
                role="region"
                aria-labelledby="bank-import-preview-caption"
              >
                <table className="w-full text-xs">
                  <caption id="bank-import-preview-caption" className="sr-only">
                    {zh ? '导入预览（逐行校验结果）' : 'Import preview (per-row validation)'}
                  </caption>
                  <thead className="bg-surface-secondary">
                    <tr>
                      <th scope="col" className="px-2 py-1 text-start">
                        {zh ? '行号' : 'Row'}
                      </th>
                      <th scope="col" className="px-2 py-1 text-start">
                        {zh ? '题型' : 'Type'}
                      </th>
                      <th scope="col" className="px-2 py-1 text-start">
                        {zh ? '题干' : 'Stem'}
                      </th>
                      <th scope="col" className="px-2 py-1 text-start">
                        {zh ? '嵌入图片' : 'Embedded'}
                      </th>
                      <th scope="col" className="px-2 py-1 text-start">
                        {zh ? '校验结果' : 'Validation'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((row) => (
                      <tr key={row.row} className="border-t border-theme">
                        <th scope="row" className="px-2 py-1 text-start bg-surface">
                          {row.row}
                        </th>
                        <td data-label={zh ? '题型' : 'Type'} className="px-2 py-1">
                          {row.type}
                        </td>
                        <td data-label={zh ? '题干' : 'Stem'} className="px-2 py-1 break-words">
                          <MarkdownText text={row.stem} />
                        </td>
                        <td data-label={zh ? '嵌入图片' : 'Embedded'} className="px-2 py-1">
                          {(preview.imageDescriptors ?? []).filter((image) => image.row === row.row).length || '—'}
                        </td>
                        <td
                          data-label={zh ? '校验结果' : 'Validation'}
                          className={`px-2 py-1 ${row.errors.length > 0 ? 'text-rose-600' : 'text-muted'}`}
                        >
                          {row.errors.length > 0
                            ? row.errors.join('；')
                            : row.warnings.length > 0
                              ? row.warnings.join('；')
                              : zh
                                ? '通过'
                                : 'OK'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs text-main">
                <input
                  type="checkbox"
                  checked={skipInvalid}
                  onChange={(event) => setSkipInvalid(event.target.checked)}
                  className="accent-indigo-600"
                />
                {zh ? '跳过错误行继续导入' : 'Skip invalid rows and continue'}
              </label>
              <button type="button" onClick={() => void commit()} disabled={busy} className={BUTTON}>
                {busy && <Loader2 size={13} className="animate-spin" />}
                {zh ? '确认导入' : 'Confirm import'}
              </button>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
