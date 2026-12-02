-- UP
-- 086_courseware_bridge_policies.sql
-- 课件桥接策略与幂等/诊断基础设施。
--
-- 1) courseware.auto_submit_policy：课件是否允许自动提交。
--    默认 'off'（opt-in）。优先级：课件 HTML 显式声明 > 宿主注入的课件元数据 > 默认关闭。
--    HTML 可以打开自动提交，但永远不能放大网络策略。
-- 2) courseware.network_policy：课件文档 CSP 的 connect-src 范围，管理员唯一可改。
--    'self' = connect-src 'self' blob: data:；'https' = 追加 https:。
--    存量课件与新建课件一律收紧为 'self'，老行为需用
--    scripts/backfill-courseware-policies.mjs 显式恢复。
-- 3) courseware_idempotency：宿主重试的请求级幂等账本。
--    主键 (attempt_id, message_id)：同 key + 同 request_hash 重放首次结果，
--    同 key + 不同 hash 返回 409。7 天 TTL，由启动/每日清理任务回收。
-- 4) courseware_bridge_events：课件桥接诊断事件（legacy_fallback / submit_failed /
--    ack_timeout / host_command_timeout / idempotency_conflict）。只存事件名与
--    白名单错误码，绝不落作答内容。

ALTER TABLE courseware ADD COLUMN auto_submit_policy TEXT NOT NULL DEFAULT 'off';
ALTER TABLE courseware ADD COLUMN network_policy TEXT NOT NULL DEFAULT 'self';

CREATE TABLE IF NOT EXISTS courseware_idempotency (
  attempt_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_status INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (attempt_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_courseware_idempotency_created_at
  ON courseware_idempotency(created_at);

CREATE TABLE IF NOT EXISTS courseware_bridge_events (
  id TEXT PRIMARY KEY,
  courseware_id TEXT,
  attempt_id TEXT,
  student_id TEXT,
  lesson_id TEXT,
  class_id TEXT,
  event_type TEXT NOT NULL,
  error_code TEXT,
  detail_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_courseware_bridge_events_created_at
  ON courseware_bridge_events(created_at);

CREATE INDEX IF NOT EXISTS idx_courseware_bridge_events_type_created_at
  ON courseware_bridge_events(event_type, created_at);

CREATE INDEX IF NOT EXISTS idx_courseware_bridge_events_lesson_created_at
  ON courseware_bridge_events(lesson_id, created_at);

-- DOWN
DROP INDEX IF EXISTS idx_courseware_bridge_events_lesson_created_at;
DROP INDEX IF EXISTS idx_courseware_bridge_events_type_created_at;
DROP INDEX IF EXISTS idx_courseware_bridge_events_created_at;
DROP TABLE IF EXISTS courseware_bridge_events;

DROP INDEX IF EXISTS idx_courseware_idempotency_created_at;
DROP TABLE IF EXISTS courseware_idempotency;

ALTER TABLE courseware DROP COLUMN network_policy;
ALTER TABLE courseware DROP COLUMN auto_submit_policy;