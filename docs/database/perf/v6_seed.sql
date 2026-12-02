-- =====================================================================
-- V6 Performance: สร้างข้อมูลทดสอบปริมาณมาก (รันด้วย psql เท่านั้น)
--
-- ข้อมูลที่สร้างทุกแถวมี "ตัวระบุ" ให้ลบทิ้งได้ครบด้วย v6_cleanup.sql
--   ผู้ใช้      username  LIKE 'perf%@example.com'   (ไม่มีบัญชีใน Cognito)
--   วิชา        code      LIKE 'PERF%'
--   ภาคการศึกษา  year BETWEEN 1000 AND 1999   (ปีปลอม เรียงท้ายสุด ไม่กลายเป็น "ภาคล่าสุด")
--   รอบเบิก      claim_period ของภาคการศึกษาปลอมข้างบน
--   section/staff/claim/claim_date/audit_log ผูกกับผู้ใช้หรือวิชาข้างบน
--
-- ปริมาณเริ่มต้น (เปลี่ยนได้ด้วย -v ตอนรัน เช่น -v courses=300):
--   users=1000  courses=200  claims_per_staff=10  open_terms=20
--   รอบเปิด  = open_terms x 12 เดือน (เปิดตั้งแต่ตอน seed - 7 วัน ถึง + 90 วัน)
--              ภาคปลอมมีแค่รอบเบิก ไม่มี section/claim ปริมาณข้อมูลอื่นจึงเท่าเดิม
--   section  = courses x จำนวนภาคการศึกษา x 3
--   staff    = section x 3
--   claim    = staff x claims_per_staff
--   claim_date = claim x 3,   audit_log = claim x 1
--
-- ต้องมีข้อมูลอ้างอิงอยู่ก่อน (academic_term, claim_period, compensation_type)
-- ทุกอย่างอยู่ในทรานแซกชันเดียว ถ้าล้มจะไม่ทิ้งข้อมูลค้าง
-- ไฟล์มีภาษาไทย: บน PowerShell ให้รันด้วย  -c "\encoding UTF8" -f v6_seed.sql
-- =====================================================================
\set ON_ERROR_STOP on
\timing on
\if :{?users}            \else \set users 1000           \endif
\if :{?courses}          \else \set courses 200          \endif
\if :{?claims_per_staff} \else \set claims_per_staff 10  \endif
\if :{?open_terms}       \else \set open_terms 20        \endif

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM academic_term)
     OR NOT EXISTS (SELECT 1 FROM claim_period)
     OR NOT EXISTS (SELECT 1 FROM compensation_type) THEN
    RAISE EXCEPTION 'ไม่พบข้อมูลอ้างอิง (academic_term / claim_period / compensation_type) ตรวจ seed ก่อน';
  END IF;
  IF EXISTS (SELECT 1 FROM app_user WHERE username LIKE 'perf%@example.com')
     OR EXISTS (SELECT 1 FROM academic_term WHERE year BETWEEN 1000 AND 1999) THEN
    RAISE EXCEPTION 'มีข้อมูลทดสอบอยู่แล้ว ให้รัน v6_cleanup.sql ก่อน';
  END IF;
END $$;

-- 0) ภาคการศึกษาปลอม + รอบเบิกที่เปิดอยู่ตอนนี้ (ภาคละ 12 รอบ ตาม UNIQUE (term_id, month))
INSERT INTO academic_term (year, semester, start_date, end_date)
SELECT 1001 + g / 3, g % 3 + 1, current_date - 30, current_date + 120
FROM generate_series(0, :open_terms - 1) g;

INSERT INTO claim_period (term_id, month, open_at, close_at, status)
SELECT t.id, m, now() - interval '7 days', now() + interval '90 days', 1
FROM academic_term t
CROSS JOIN generate_series(1, 12) m
WHERE t.year BETWEEN 1000 AND 1999;

-- 1) ผู้ใช้
INSERT INTO app_user (cognito_sub, username, name)
SELECT gen_random_uuid(), 'perf' || g || '@example.com', 'Perf User ' || g
FROM generate_series(1, :users) g;

-- 2) วิชา
INSERT INTO course (code, name_th, name_en)
SELECT 'PERF' || lpad(g::text, 4, '0'), 'วิชาทดสอบ ' || g, 'Perf Course ' || g
FROM generate_series(1, :courses) g;

-- 3) section: ทุกวิชา x ทุกภาคการศึกษา (ยกเว้นภาคปลอม) x 3 section
INSERT INTO section (course_id, term_id, section_no)
SELECT c.id, t.id, 'P' || lpad(n::text, 3, '0')
FROM course c
CROSS JOIN academic_term t
CROSS JOIN generate_series(1, 3) n
WHERE c.code LIKE 'PERF%'
  AND t.year NOT BETWEEN 1000 AND 1999;

-- 4) ผู้สอน/TA: แต่ละ section มี 3 คน (คนแรกเป็น INSTRUCTOR) โควตา 20 ชม.
WITH u AS (
  SELECT cognito_sub, row_number() OVER (ORDER BY username) AS rn
  FROM app_user WHERE username LIKE 'perf%@example.com'
), s AS (
  SELECT sec.id, row_number() OVER (ORDER BY sec.id) AS sn
  FROM section sec JOIN course c ON c.id = sec.course_id
  WHERE c.code LIKE 'PERF%'
)
INSERT INTO section_staff (section_id, user_id, role, hour, max_hour)
SELECT s.id, u.cognito_sub,
       CASE WHEN k = 1 THEN 'INSTRUCTOR' ELSE 'TA' END, 0, 20
FROM s
CROSS JOIN generate_series(1, 3) k
JOIN u ON u.rn = ((s.sn * 7 + k * 131) % :users) + 1;

-- 5) คำร้อง: ทุกแถวใน section_staff x claims_per_staff
--    รอบ/ประเภท/สถานะ/ชั่วโมง/วันที่ สุ่มต่อแถว (รอบสุ่มจากภาคการศึกษาเดียวกับ section)
INSERT INTO claim (claimant_id, period_id, type_id, section_id, status, hour, submitted_at, created_at)
SELECT ss.user_id, p.id, ct.id, ss.section_id, x.status,
       round((1 + random() * 8)::numeric, 2),
       CASE WHEN x.status > 0 THEN x.ts END,
       x.ts
FROM section_staff ss
JOIN section sec ON sec.id = ss.section_id
JOIN course c ON c.id = sec.course_id AND c.code LIKE 'PERF%'
CROSS JOIN generate_series(1, :claims_per_staff) g
CROSS JOIN LATERAL (
  SELECT p0.id FROM claim_period p0
  WHERE p0.term_id = sec.term_id AND g > 0
  ORDER BY random() LIMIT 1) p
CROSS JOIN LATERAL (
  SELECT ct0.id FROM compensation_type ct0
  WHERE g > 0
  ORDER BY random() LIMIT 1) ct
CROSS JOIN LATERAL (
  SELECT (random() * 5)::int AS status,
         now() - random() * interval '180 days' AS ts
  WHERE g > 0) x;

-- 6) วันที่สอน 3 วันต่อคำร้อง
INSERT INTO claim_date (claim_id, teach_date)
SELECT c.id, (c.created_at::date - k)
FROM claim c
CROSS JOIN generate_series(0, 2) k
WHERE c.claimant_id IN (SELECT cognito_sub FROM app_user WHERE username LIKE 'perf%@example.com');

-- 7) ประวัติ 1 แถวต่อคำร้อง
INSERT INTO audit_log (claim_id, action, actor_sub, actor_name, actor_role, from_status, to_status, created_at)
SELECT c.id,
       CASE WHEN c.status = 0 THEN 'CREATE' ELSE 'SUBMIT' END,
       c.claimant_id, 'Perf User', 'TEACHER', NULL, c.status::text, c.created_at
FROM claim c
WHERE c.claimant_id IN (SELECT cognito_sub FROM app_user WHERE username LIKE 'perf%@example.com');

COMMIT;

-- ให้ planner มีสถิติล่าสุด (สำคัญต่อ EXPLAIN)
ANALYZE academic_term;
ANALYZE claim_period;
ANALYZE app_user;
ANALYZE course;
ANALYZE section;
ANALYZE section_staff;
ANALYZE claim;
ANALYZE claim_date;
ANALYZE audit_log;

-- สรุปจำนวนแถวหลังสร้าง
SELECT 'app_user' AS tbl, count(*) AS rows FROM app_user
UNION ALL SELECT 'academic_term', count(*) FROM academic_term
UNION ALL SELECT 'claim_period',  count(*) FROM claim_period
UNION ALL SELECT 'claim_period (open now)', count(*) FROM claim_period
           WHERE status = 1 AND now() BETWEEN open_at AND close_at
UNION ALL SELECT 'course',        count(*) FROM course
UNION ALL SELECT 'section',       count(*) FROM section
UNION ALL SELECT 'section_staff', count(*) FROM section_staff
UNION ALL SELECT 'claim',         count(*) FROM claim
UNION ALL SELECT 'claim_date',    count(*) FROM claim_date
UNION ALL SELECT 'audit_log',     count(*) FROM audit_log
ORDER BY 1;
