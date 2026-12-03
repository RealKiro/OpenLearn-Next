-- UP
-- 089_courseware_metadata.sql
-- 课件元数据补全（Issue IL00IP）。
--
-- 背景：courseware 表此前只有 id / uuid / name / type / entry / created_at，
-- 上传时拿到的原始文件名、字节大小、MIME 与上传者全被丢弃，导致教师在建活动
-- 选课件时只能看到一句「已选择课件，点击更换」。
--
-- 1) original_name：上传时的原始文件名（ZIP 包保留 .zip 后缀），仅供展示与对账。
-- 2) size_bytes：落盘字节数。HTML 为文件大小，ZIP 为解包后文件总和。
-- 3) mime：按扩展名与 type 推断的展示用 MIME。
-- 4) uploader_id / uploader_name：上传者快照。与 third_party_themes 一致，存名不存指针，
--    避免用户改名后历史记录随动。存量数据无法恢复，写空串由前端降级为「历史导入」。
--
-- 本迁移只加列、不做 IO：存量回填由 scripts/backfill-courseware-meta.mjs 手动执行。

ALTER TABLE courseware ADD COLUMN original_name TEXT NOT NULL DEFAULT '';
ALTER TABLE courseware ADD COLUMN size_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE courseware ADD COLUMN mime TEXT NOT NULL DEFAULT '';
ALTER TABLE courseware ADD COLUMN uploader_id TEXT NOT NULL DEFAULT '';
ALTER TABLE courseware ADD COLUMN uploader_name TEXT NOT NULL DEFAULT '';

-- DOWN
ALTER TABLE courseware DROP COLUMN uploader_name;
ALTER TABLE courseware DROP COLUMN uploader_id;
ALTER TABLE courseware DROP COLUMN mime;
ALTER TABLE courseware DROP COLUMN size_bytes;
ALTER TABLE courseware DROP COLUMN original_name;
