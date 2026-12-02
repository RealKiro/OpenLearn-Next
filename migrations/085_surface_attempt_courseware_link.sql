-- UP
-- 085_surface_attempt_courseware_link.sql
-- 把 learning_surface_attempts 与 LMS Bridge 的 courseware_attempt 显式关联。
-- 统一成绩视图优先按该 id 合并同一次作答，避免同一学生在同一课件有多条 attempt
-- 时只能按 (coursewareUuid, studentId) 推测而把不同尝试的分数混在一起。

ALTER TABLE learning_surface_attempts ADD COLUMN courseware_attempt_id TEXT;

CREATE INDEX IF NOT EXISTS idx_lsa_courseware_attempt
  ON learning_surface_attempts(courseware_attempt_id)
  WHERE courseware_attempt_id IS NOT NULL;

-- DOWN
DROP INDEX IF EXISTS idx_lsa_courseware_attempt;
ALTER TABLE learning_surface_attempts DROP COLUMN courseware_attempt_id;
