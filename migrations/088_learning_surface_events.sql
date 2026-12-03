-- UP
-- 088_learning_surface_events.sql
-- 把逐事件流水从 submission_raw 迁到 Surface attempt：一个 Surface attempt 拥有
-- 自己的 append-only 事件序列，成绩归集与教师复盘优先读这里。
--
-- 口径：
-- - seq 由服务端在同一 attempt 内单调分配（UNIQUE(attempt_id, seq)），客户端不传；
-- - payload_json 沿用 64KB 单条上限（与 state_json 一致），避免事件表变成内容仓库；
-- - 旧 submission_raw 不回填，读取侧在无 Surface 事件时回退，保证历史 attempt 仍可复盘。
CREATE TABLE IF NOT EXISTS learning_surface_events (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  payload_json TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(attempt_id, seq)
);

CREATE INDEX IF NOT EXISTS idx_learning_surface_events_attempt_created
  ON learning_surface_events(attempt_id, created_at);

-- DOWN
DROP INDEX IF EXISTS idx_learning_surface_events_attempt_created;
DROP TABLE IF EXISTS learning_surface_events;
