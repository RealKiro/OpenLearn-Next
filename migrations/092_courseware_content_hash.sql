-- UP
-- 092_courseware_content_hash.sql
-- 课件内容哈希（Issue IL0AY5 P3-a）。
--
-- 背景：同一课件被反复上传会产生多条内容相同的 courseware 行与 res_* 资源，
-- 管理员无法判断哪些是重复副本。上传时先算内容哈希，命中已存在课件就提示复用，
-- 能从源头减少重复。
--
-- 口径（与 packages/core/db/courseware-hash.ts 一致）：
-- 1) 统一「解包后文件树」规范化哈希：按相对路径字典序，逐条目喂入
--    `路径\0长度\0` + 内容；单 HTML 视为只含一个条目的树（路径取上传文件名）。
-- 2) 忽略 __MACOSX/、.DS_Store、Thumbs.db 与空目录，路径保留大小写。
-- 3) NULL 表示尚未计算（存量），由 scripts/backfill-courseware-hashes.mjs 回填。
--
-- 不加 UNIQUE：存量已存在重复内容，唯一约束会让迁移直接失败；命中判定放在命令层。

ALTER TABLE courseware ADD COLUMN content_sha256 TEXT;

CREATE INDEX IF NOT EXISTS idx_courseware_content_sha256 ON courseware(content_sha256);

-- DOWN
DROP INDEX IF EXISTS idx_courseware_content_sha256;
ALTER TABLE courseware DROP COLUMN content_sha256;
