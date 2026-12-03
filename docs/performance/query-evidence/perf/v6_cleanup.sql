-- =====================================================================
-- V6 Performance: ลบข้อมูลทดสอบที่ v6_seed.sql สร้างไว้
--   (เฉพาะแถวที่มีตัวระบุ perf/PERF และภาคการศึกษาปลอม year 1000-1999)
-- ไม่แตะข้อมูลจริง ทุกอย่างอยู่ในทรานแซกชันเดียว
-- =====================================================================
\set ON_ERROR_STOP on
\timing on

BEGIN;

DELETE FROM audit_log
 WHERE claim_id IN (SELECT id FROM claim
                     WHERE claimant_id IN (SELECT cognito_sub FROM app_user
                                            WHERE username LIKE 'perf%@example.com'));

-- ลบ claim -> claim_date / claim_evidence ถูกลบตามอัตโนมัติ (ON DELETE CASCADE)
DELETE FROM claim
 WHERE claimant_id IN (SELECT cognito_sub FROM app_user
                        WHERE username LIKE 'perf%@example.com');

-- ลบ section -> section_staff ถูกลบตามอัตโนมัติ
DELETE FROM section
 WHERE course_id IN (SELECT id FROM course WHERE code LIKE 'PERF%');

DELETE FROM course   WHERE code LIKE 'PERF%';
DELETE FROM app_user WHERE username LIKE 'perf%@example.com';

-- ภาคการศึกษาปลอม + รอบเบิกของภาคนั้น (ลบ claim ที่อ้างถึงรอบเหล่านี้ก่อน ถ้ามี)
DELETE FROM claim
 WHERE period_id IN (SELECT p.id FROM claim_period p JOIN academic_term t ON t.id = p.term_id
                      WHERE t.year BETWEEN 1000 AND 1999);
DELETE FROM claim_period
 WHERE term_id IN (SELECT id FROM academic_term WHERE year BETWEEN 1000 AND 1999);
DELETE FROM academic_term WHERE year BETWEEN 1000 AND 1999;

COMMIT;

ANALYZE academic_term;
ANALYZE claim_period;
ANALYZE claim;
ANALYZE claim_date;
ANALYZE audit_log;
ANALYZE section;
ANALYZE section_staff;

SELECT 'app_user' AS tbl, count(*) AS rows FROM app_user
UNION ALL SELECT 'academic_term', count(*) FROM academic_term
UNION ALL SELECT 'claim_period',  count(*) FROM claim_period
UNION ALL SELECT 'course',        count(*) FROM course
UNION ALL SELECT 'section',       count(*) FROM section
UNION ALL SELECT 'section_staff', count(*) FROM section_staff
UNION ALL SELECT 'claim',         count(*) FROM claim
UNION ALL SELECT 'claim_date',    count(*) FROM claim_date
UNION ALL SELECT 'audit_log',     count(*) FROM audit_log
ORDER BY 1;
