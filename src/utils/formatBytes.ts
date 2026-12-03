/**
 * 字节数的人类可读表示。
 *
 * 仓库里此前有 5 份各自实现的 formatBytes（作业文件、快照、存储面板……），
 * 新增的课件元数据渲染统一用这一份；旧的实现暂不动，避免扩大改动面。
 */
export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = unit === 0 || value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
}
