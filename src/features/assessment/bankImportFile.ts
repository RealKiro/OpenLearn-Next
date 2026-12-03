/**
 * 题库批量导入的浏览器侧文件读取（Issue IL011H）。
 *
 * CSV 直接读文本；XLSX 读成 ArrayBuffer 后转 base64 随 JSON 提交 —— 仓库已弃用
 * 前端 xlsx 依赖（exceljs 仅在服务端沙箱可用），解析统一交给服务端做。
 */
export type BankImportFormat = 'csv' | 'xlsx';

/** 大数组一次性展开进 String.fromCharCode 会爆栈，按 32KB 分块。 */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + CHUNK));
  }
  return btoa(binary);
}

export async function readBankImportFile(file: File): Promise<{ format: BankImportFormat; payload: string }> {
  const name = String(file?.name ?? '').toLowerCase();
  let format: BankImportFormat;
  if (name.endsWith('.xlsx')) format = 'xlsx';
  else if (name.endsWith('.csv')) format = 'csv';
  else throw new Error('文件类型不支持，请选择 .csv 或 .xlsx 文件');

  if (format === 'csv') return { format, payload: await file.text() };
  return { format, payload: bytesToBase64(new Uint8Array(await file.arrayBuffer())) };
}
