/**
 * 题目 Markdown 的 URL 白名单（Issue IL01UJ）。
 *
 * react-markdown 默认会拦 javascript: 等危险协议；这里在保留该能力的同时放开
 * http/https 外链图片（维护者已确认允许）与本平台的 /api/files/ 私有图片地址。
 * 不经过 sanitizeRichTextHtml —— 那个白名单是为教师私有备忘设计的，没有 img。
 */
const ALLOWED_DATA_IMAGE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/i;

export type MarkdownUrlTransform = (url: string, key?: string) => string;

export const bankUrlTransform: MarkdownUrlTransform = (url, key) => {
  const raw = String(url ?? '').trim();
  if (!raw) return '';
  // 外链图片（http/https 与协议相对）。
  if (/^(?:https?:)?\/\//i.test(raw)) return raw;
  // 本平台私有图片 / 文件。
  if (raw.startsWith('/api/files/')) return raw;
  // 同站相对路径与页内锚点。
  if (/^\.?\//.test(raw) || raw.startsWith('#')) return raw;
  // 仅图片 src 允许内联 data URL；链接 href 不允许。
  if (key === 'src' && ALLOWED_DATA_IMAGE.test(raw)) return raw;
  // javascript: / vbscript: / file: 等一律丢弃。
  return '';
};
