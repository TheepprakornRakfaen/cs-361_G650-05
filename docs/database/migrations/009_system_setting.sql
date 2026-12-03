-- 009: การตั้งค่าระบบที่ผู้ดูแลแก้ได้จากหน้าเว็บ (กฎ/เงื่อนไข, งบประมาณ, ประกาศ)
-- เดิมเก็บใน localStorage ของเบราว์เซอร์ผู้ดูแล ผู้ใช้เครื่องอื่นไม่ได้ค่าใหม่
-- เก็บเป็น key/value (jsonb) ตอนนี้ใช้ key = 'rules'
CREATE TABLE IF NOT EXISTS system_setting (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by  UUID REFERENCES app_user(cognito_sub) ON UPDATE CASCADE ON DELETE SET NULL
);

INSERT INTO system_setting (key, value)
VALUES ('rules', '{}'::jsonb)
ON CONFLICT (key) DO NOTHING;
