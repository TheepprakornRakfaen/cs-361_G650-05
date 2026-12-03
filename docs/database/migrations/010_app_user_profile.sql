-- 010: ข้อมูลส่วนตัวของผู้ใช้ (เดิมเก็บใน localStorage ของเบราว์เซอร์)
--   staff_id / student_id : ผู้ดูแลระบบกำหนดตอนสร้างบัญชี ผู้ใช้แก้เองไม่ได้
--   phone                 : ผู้ใช้แก้เองได้ทุกเมื่อ
--   faculty, department, bank_name, bank_account_no
--                         : ผู้ใช้กรอกเองได้ 1 ครั้ง (profile_completed_at ถูกตั้งตอนบันทึก)
--                           หลังจากนั้นเฉพาะผู้ดูแลระบบแก้ได้ หรือปลดล็อกให้ผู้ใช้กรอกใหม่
ALTER TABLE app_user
  ADD COLUMN IF NOT EXISTS staff_id   TEXT
    CHECK (staff_id IS NULL OR staff_id ~ '^[A-Za-z0-9]{1,20}$'),
  ADD COLUMN IF NOT EXISTS student_id TEXT
    CHECK (student_id IS NULL OR student_id ~ '^[A-Za-z0-9]{1,20}$'),
  ADD COLUMN IF NOT EXISTS phone      TEXT
    CHECK (phone IS NULL OR phone ~ '^0[0-9]{8,9}$'),
  ADD COLUMN IF NOT EXISTS faculty    TEXT
    CHECK (faculty IS NULL OR char_length(faculty) <= 200),
  ADD COLUMN IF NOT EXISTS department TEXT
    CHECK (department IS NULL OR char_length(department) <= 200),
  ADD COLUMN IF NOT EXISTS profile_completed_at TIMESTAMPTZ;

-- รหัสบุคลากร / รหัสนักศึกษาห้ามซ้ำกันระหว่างผู้ใช้
CREATE UNIQUE INDEX IF NOT EXISTS idx_app_user_staff_id
  ON app_user (upper(staff_id)) WHERE staff_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_app_user_student_id
  ON app_user (upper(student_id)) WHERE student_id IS NOT NULL;

COMMENT ON COLUMN app_user.staff_id   IS 'รหัสบุคลากร (ผู้ดูแลระบบกำหนด)';
COMMENT ON COLUMN app_user.student_id IS 'รหัสนักศึกษา (ผู้ดูแลระบบกำหนด)';
COMMENT ON COLUMN app_user.phone      IS 'เบอร์โทรศัพท์ (ผู้ใช้แก้เองได้ทุกเมื่อ)';
COMMENT ON COLUMN app_user.profile_completed_at IS
  'เวลาที่ผู้ใช้บันทึกข้อมูลส่วนตัวครั้งแรก ไม่ NULL = ล็อกแล้ว แก้ได้เฉพาะเบอร์โทร';
