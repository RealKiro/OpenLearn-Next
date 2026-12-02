-- UP
-- 087_progress_revision.sql
-- 进度行版本号：只读服务（IProgressReadService）的 sinceRevision 增量对账依据。
--
-- 背景：进度事件（activity.progress_updated / student.progress_updated）带 revision，
-- 插件丢事件后按 sinceRevision 拉快照补差。若快照侧没有持久化 revision，
-- 就只能用 last_activity_at 等业务时间凑，事件与会话的版本对不上，增量会漏。
--
-- 口径：写入路径在**同一次写库**里取 nextProgressRevision()，并把这个值同时写进行
-- 与事件，保证「事件 revision == 快照 revision」。默认 0 表示该行由旧版本写入、
-- 未登记版本；按 sinceRevision 过滤时视为最旧。
ALTER TABLE student_lesson_progress ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;
ALTER TABLE activity_progress ADD COLUMN revision INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_student_lesson_progress_lesson_revision
  ON student_lesson_progress(lesson_id, revision);

CREATE INDEX IF NOT EXISTS idx_activity_progress_revision
  ON activity_progress(activity_id, revision);

-- DOWN
DROP INDEX IF EXISTS idx_activity_progress_revision;
DROP INDEX IF EXISTS idx_student_lesson_progress_lesson_revision;
ALTER TABLE activity_progress DROP COLUMN revision;
ALTER TABLE student_lesson_progress DROP COLUMN revision;