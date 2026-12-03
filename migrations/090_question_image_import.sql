-- UP
-- 090_question_image_import.sql
-- IL01UJ：题库题目图片（题干 / 选项，含 Markdown 外链与 XLSX 嵌入图）。
--
-- 1) 题库批量导入文件大小上限改为管理员可配置。NULL = 未配置，运行时取默认 10MB；
--    上限 20MB：请求体以 base64 传入（膨胀约 1.37 倍），须留在 30MB 中等上传解析器内。
ALTER TABLE site_settings ADD COLUMN question_import_max_file_mb INTEGER;

-- 2) 私有图片资产与题目 / 试卷的关联。图片本体存 file_assets（access_scope='question'，
--    author_id = 题主）；关联表用于证明「题目被组进某份试卷」后学生 / 批改教师可读。
--    bank_item_id 与 assessment_id 可分别独立存在（组卷前仅 bank_item_id）。
CREATE TABLE IF NOT EXISTS question_asset_links (
  id TEXT PRIMARY KEY,
  asset_id TEXT NOT NULL,
  bank_item_id TEXT,
  assessment_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_question_asset_links_asset ON question_asset_links(asset_id);
CREATE INDEX IF NOT EXISTS idx_question_asset_links_bank_item ON question_asset_links(bank_item_id);
CREATE INDEX IF NOT EXISTS idx_question_asset_links_assessment ON question_asset_links(assessment_id);

-- DOWN
DROP INDEX IF EXISTS idx_question_asset_links_assessment;
DROP INDEX IF EXISTS idx_question_asset_links_bank_item;
DROP INDEX IF EXISTS idx_question_asset_links_asset;
DROP TABLE IF EXISTS question_asset_links;
ALTER TABLE site_settings DROP COLUMN question_import_max_file_mb;
