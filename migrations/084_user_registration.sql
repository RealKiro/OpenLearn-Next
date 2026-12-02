-- UP
-- 084_user_registration.sql
-- 教师自助注册：注册申请直接落在 users 表，status='pending' 表示待审核
-- （审核通过 → active；拒绝 → 删除该行释放用户名，审计留痕）。
-- site_settings 增加注册入口开关，默认 0（关闭）：关闭时登录页不渲染入口，
-- 且 POST /api/auth/register 直接 403。
ALTER TABLE users ADD COLUMN email TEXT;
ALTER TABLE users ADD COLUMN registration_note TEXT;
ALTER TABLE users ADD COLUMN reviewed_by TEXT;
ALTER TABLE users ADD COLUMN reviewed_at INTEGER;

ALTER TABLE site_settings ADD COLUMN allow_teacher_registration INTEGER DEFAULT 0;

-- DOWN
ALTER TABLE site_settings DROP COLUMN allow_teacher_registration;

ALTER TABLE users DROP COLUMN reviewed_at;
ALTER TABLE users DROP COLUMN reviewed_by;
ALTER TABLE users DROP COLUMN registration_note;
ALTER TABLE users DROP COLUMN email;