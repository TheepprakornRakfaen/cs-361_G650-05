-- =====================================================================
-- ย้อนกลับ migration 007_v6_index_tuning.sql (ใช้เมื่อวัดผลแล้วไม่คุ้ม หรือเกิดปัญหา)
--
-- วิธีรัน (PowerShell):
--   psql "host=<endpoint> port=5432 dbname=claims user=<user> sslmode=require" -f v6_007_rollback.sql
--
-- ไฟล์นี้อยู่ใน docs/database/perf/ (ไม่ใช่ migrations/) runner จึงไม่รันเอง
-- ลบแถว 007 ออกจาก schema_migrations ด้วย ไม่งั้น runner จะถือว่ายังรันอยู่
-- หมายเหตุ: ถ้ายังมีไฟล์ 007 อยู่ใน migrations/ ตอน deploy ครั้งถัดไป runner จะรัน 007 ซ้ำ
--          จึงต้องลบไฟล์ 007 ออกจาก repo ด้วย หรือสร้าง 008 ที่ย้อนค่าแทน (แนะนำ 008 ถ้า 007 ถูก push ไปแล้ว)
-- =====================================================================
\set ON_ERROR_STOP on
BEGIN;
CREATE INDEX IF NOT EXISTS idx_claim_date_claim_id ON claim_date (claim_id);
DROP INDEX IF EXISTS idx_section_term;
ANALYZE section;
ANALYZE claim_date;
COMMIT;

SELECT tablename, indexname FROM pg_indexes
WHERE tablename IN ('section', 'claim_date') ORDER BY tablename, indexname;
