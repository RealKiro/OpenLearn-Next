-- UP
-- 093_lesson_default_lock_mode.sql
-- 课节级「学生进入默认锁定」（Issue IL0P8P）。
--
-- 背景：教师能在课中对全班下发专注锁定（students.locked_lesson_id / lock_mode），
-- 但那是学生级瞬时状态：晚进课节、掉线重进的学生默认不被锁，教师得再点一次。
--
-- 口径（复用 students.lock_mode 的同一套模式，避免出现第二套锁定语义）：
-- 1) 'none'        不锁定（默认值，等同升级前行为）
-- 2) 'full'        专注锁定：学生进入即停留在本课节，白板只读跟随
-- 3) 'navigation'  仅导航锁定：不能切走页面，但可以正常作答交互
--
-- 只作用于本课节自身，不写 students 表；学生进入课节时由服务端按该值落一次锁定。
-- 只在课中（进行中的课堂会话）应用，课前查看课节不锁。

ALTER TABLE lessons ADD COLUMN default_lock_mode TEXT NOT NULL DEFAULT 'none';

-- DOWN
ALTER TABLE lessons DROP COLUMN default_lock_mode;
