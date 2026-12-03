/**
 * 系统资源库上传的共享逻辑：单 HTML 文件与完整文件夹。
 *
 * 抽出来是为了让「系统资源库弹窗」和「互动组件设置面板里的 ResourcePicker」
 * 共用同一份上传实现，避免两处 FileReader / payload 结构漂移。
 * 上传一律走 POST /api/resources —— 写入 system_resources 即为「加入系统资源库」。
 */

/** 单次上传的原始文件总字节上限。 */
// 服务端解析上限 110MB，文件夹里的图片以 base64 内联（约膨胀 1.37 倍），
// 70MB 原始数据留出余量，避免前端放行后服务端裸 413。
export const RESOURCE_UPLOAD_MAX_BYTES = 70 * 1024 * 1024;

const BINARY_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico']);

export interface ResourceUploadResult {
  id: string;
  name: string;
  type: 'html' | 'folder';
  aiAutoSubmitCreated?: boolean;
}

interface ResourceFolderFile {
  path: string;
  content: string;
}

function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function assertWithinLimit(files: File[]): void {
  const total = files.reduce((sum, file) => sum + file.size, 0);
  if (total > RESOURCE_UPLOAD_MAX_BYTES) {
    throw new Error(
      `文件总大小 ${formatMegabytes(total)} 超过 ${formatMegabytes(RESOURCE_UPLOAD_MAX_BYTES)} 上限，请精简后重试。`,
    );
  }
}

function readAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`读取文件 ${file.name} 失败`));
    reader.readAsText(file);
  });
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`读取文件 ${file.name} 失败`));
    reader.readAsDataURL(file);
  });
}

async function postResource(payload: {
  name: string;
  type: 'html' | 'folder';
  content: string;
}): Promise<ResourceUploadResult> {
  const res = await fetch('/api/resources', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = (await res.json().catch(() => ({}))) as Partial<ResourceUploadResult> & { error?: string };
  if (!res.ok || typeof body.id !== 'string') {
    throw new Error(body.error ?? '上传失败，请稍后重试');
  }
  return {
    id: body.id,
    name: body.name ?? payload.name,
    type: payload.type,
    ...(body.aiAutoSubmitCreated ? { aiAutoSubmitCreated: true } : {}),
  };
}

/** 上传单个 HTML / HTM 文件，按 type=html 入系统资源库。 */
export async function uploadHtmlResource(file: File): Promise<ResourceUploadResult> {
  const ext = file.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? '';
  if (!['.html', '.htm'].includes(ext)) {
    throw new Error('仅支持 .html / .htm 单文件');
  }
  assertWithinLimit([file]);
  return postResource({ name: file.name, type: 'html', content: await readAsText(file) });
}

/** 上传整个文件夹（webkitdirectory 的 FileList），按 type=folder 入系统资源库。 */
export async function uploadFolderResource(fileList: FileList | File[]): Promise<ResourceUploadResult> {
  const files = Array.from(fileList);
  if (files.length === 0) {
    throw new Error('文件夹为空，没有可上传的文件');
  }
  assertWithinLimit(files);

  const payloadFiles: ResourceFolderFile[] = [];
  let folderName = '';
  for (const file of files) {
    const relPath = file.webkitRelativePath || file.name;
    if (!folderName) {
      folderName = relPath.split('/')[0] || 'library_resource';
    }
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const content = BINARY_EXTENSIONS.has(ext) ? await readAsDataUrl(file) : await readAsText(file);
    payloadFiles.push({ path: relPath, content });
  }

  return postResource({
    name: folderName,
    type: 'folder',
    content: JSON.stringify(payloadFiles),
  });
}
