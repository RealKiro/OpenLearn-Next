/**
 * 题库私有图片（Issue IL01UJ）。
 *
 * 图片本体走统一文件资产（file_assets，access_scope='question'，author_id=题主），
 * 题目/Markdown 文本里只保存 `/api/files/<assetId>` 引用。关联表记录「这张图属于哪道题 /
 * 哪份试卷」，供 files.ts 在读取时判定题主、同校教师与关联学生是否可见。
 */
import { kernelContainer } from '../../packages/core/kernel/index.js';
import { randomId } from '../utils/id.js';
import { validateMagicBytes } from '../utils/upload.js';
import { getFileStorageService } from './file-storage/index.js';

/** 单张图片上限，与 /api/uploads/image 保持一致。 */
export const QUESTION_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

const IMAGE_MIME: Readonly<Record<string, string>> = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
});

export interface StoredQuestionImage {
  assetId: string;
  fileUrl: string;
}

/** 从 Markdown / 题干文本中找出本平台私有图片引用。 */
export function extractQuestionAssetIds(text: string): string[] {
  return [...String(text ?? '').matchAll(/\/api\/files\/([A-Za-z0-9_-]+)/g)].map((match) => match[1]);
}

function linkAsset(assetId: string, bankItemId: string | null, assessmentId: string | null): void {
  if (!bankItemId && !assessmentId) return;
  kernelContainer.db
    .prepare(
      'INSERT INTO question_asset_links (id, asset_id, bank_item_id, assessment_id, created_at) VALUES (?, ?, ?, ?, ?)',
    )
    .run(randomId('qal_'), assetId, bankItemId ?? null, assessmentId ?? null, Date.now());
}

/** 给已有资产补关联（编辑器插图、组卷快照）。重复关联不会重复建行。 */
export function linkQuestionAsset(
  assetId: string,
  refs: { bankItemId?: string | null; assessmentId?: string | null } = {},
): void {
  const bankItemId = refs.bankItemId ?? null;
  const assessmentId = refs.assessmentId ?? null;
  if (!bankItemId && !assessmentId) return;
  const existing = kernelContainer.db
    .prepare(
      'SELECT id FROM question_asset_links WHERE asset_id = ? AND bank_item_id IS ? AND assessment_id IS ? LIMIT 1',
    )
    .get(assetId, bankItemId, assessmentId) as { id: string } | undefined;
  if (!existing) linkAsset(assetId, bankItemId, assessmentId);
}

/** 把一段（题干或选项）Markdown 里的所有图片引用关联到题目 / 试卷。 */
export function linkQuestionAssetsFromText(
  text: string,
  refs: { bankItemId?: string | null; assessmentId?: string | null } = {},
): void {
  for (const assetId of new Set(extractQuestionAssetIds(text))) {
    linkQuestionAsset(assetId, refs);
  }
}

/** 存储一张私有图片并关联到题主（写库前题目 id 未知时可不传 bankItemId）。 */
export async function storeQuestionImage(input: {
  buffer: Buffer;
  originalName: string;
  ownerId: string;
  bankItemId?: string | null;
}): Promise<StoredQuestionImage> {
  const ext = (input.originalName.match(/\.[^.]+$/)?.[0] ?? '').toLowerCase();
  const mime = IMAGE_MIME[ext];
  if (!mime) throw new Error('仅支持 jpg / png / gif / webp 图片');
  if (input.buffer.length > QUESTION_IMAGE_MAX_BYTES) throw new Error('单张图片不能超过 5MB');
  if (!validateMagicBytes(input.buffer, input.originalName)) throw new Error('图片内容与实际格式不符');

  const stored = await getFileStorageService().store({
    buffer: input.buffer,
    originalName: input.originalName,
    mime,
    context: {
      purpose: 'question-image',
      accessScope: 'question',
      authorId: input.ownerId,
    },
  });
  if (input.bankItemId) linkQuestionAsset(stored.assetId, { bankItemId: input.bankItemId });
  return { assetId: stored.assetId, fileUrl: stored.fileUrl };
}

/** 事务失败时回滚本次新建、尚未被任何题目/试卷引用的资产。 */
export function cleanupQuestionAssets(assetIds: string[]): void {
  const db = kernelContainer.db;
  for (const assetId of new Set(assetIds)) {
    const linked = db.prepare('SELECT 1 FROM question_asset_links WHERE asset_id = ? LIMIT 1').get(assetId);
    if (!linked) getFileStorageService().softDelete(assetId);
  }
}
