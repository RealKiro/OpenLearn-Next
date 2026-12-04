-- UP
-- 091_courseware_answer_details.sql
-- IL07DM：互动课件逐题作答明细。
--
-- 与 `assessment_answers` 同构（一次 attempt × 一题一行、UNIQUE(attempt_id, qid)），
-- 但归属「课件 attempt」而非测评 attempt：课件没有题库 item_id，题号来自课件自身的
-- `data-lms-qid` / 控件 name。完整改答轨迹仍留在 append-only 的 `submission_raw` /
-- `learning_surface_events`，本表只存每题的最新状态（与 submission_raw → submission_result
-- 的「原始流水 + 归一结果」分层一致）。
--
-- 设计取舍：
--   * 不存总分/派生统计 —— 聚合按需算，避免与 submission_result 形成两份真值；
--   * `is_correct` 允许 NULL —— 平台不猜判分，课件没标注时就是未知；
--   * `source` 记录采集者（`probe:<collector>` / `protocol:scorm-2004` / `plugin:<id>`），
--     便于教师判断明细可信度，也便于协议适配器接管后区分来源。
CREATE TABLE IF NOT EXISTS courseware_answer_details (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL,
  qid TEXT NOT NULL,
  -- 题库 item_id（探针 probe.itemMap 映射得到时才填，为将来打通题库预留）
  item_id TEXT,
  -- single / multiple / select / text / custom:<type>
  kind TEXT,
  stem TEXT,
  -- 作答值：单值为 JSON 字符串，多选/结构化作答为 JSON 数组或对象
  response_json TEXT,
  label TEXT,
  -- 1 / 0 / NULL（NULL = 课件未标注，平台不猜）
  is_correct INTEGER,
  score REAL,
  max_score REAL,
  elapsed_ms INTEGER,
  changes INTEGER NOT NULL DEFAULT 0,
  -- 谁采的：`probe:<owner>:<id>` / `protocol:<protocol>` / `plugin:<pluginId>`
  source TEXT,
  first_at INTEGER NOT NULL,
  last_at INTEGER NOT NULL,
  UNIQUE(attempt_id, qid)
);

CREATE INDEX IF NOT EXISTS idx_courseware_answer_details_attempt
  ON courseware_answer_details(attempt_id, last_at);

CREATE INDEX IF NOT EXISTS idx_courseware_answer_details_item
  ON courseware_answer_details(item_id)
  WHERE item_id IS NOT NULL;

-- DOWN
DROP INDEX IF EXISTS idx_courseware_answer_details_item;
DROP INDEX IF EXISTS idx_courseware_answer_details_attempt;
DROP TABLE IF EXISTS courseware_answer_details;
