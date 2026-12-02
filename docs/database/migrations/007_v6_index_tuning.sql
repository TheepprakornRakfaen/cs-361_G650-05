-- ============================================================
-- CS361 : 007 ปรับ index ตามผล V6-02 (Database Query & Index Optimization)
--
--   1) เพิ่ม idx_section_term บน section(term_id)
--      GET /api/courses กรอง section ด้วย term_id แต่เดิมไม่มี index ที่ใช้ได้
--      (unique (course_id, term_id, section_no) ขึ้นต้นด้วย course_id จึงใช้กรอง term_id อย่างเดียวไม่ได้)
--      -> Seq Scan ทั้งตาราง section ทุกครั้ง และช้าลงตามจำนวนภาคที่สะสม
--
--   2) ลบ idx_claim_date_claim_id (index ซ้ำ)
--      unique (claim_id, teach_date) ขึ้นต้นด้วย claim_id อยู่แล้ว ค้นด้วย claim_id อย่างเดียวได้เหมือนกัน
--      การ INSERT/DELETE claim_date (ยื่น/แก้คำร้อง) จึงไม่ต้องอัปเดต index ซ้ำอีกตัว
--      unique constraint ยังอยู่ ON CONFLICT และการกันวันซ้ำทำงานเหมือนเดิม
--
--   ไม่เปลี่ยนตาราง คอลัมน์ หรือข้อมูล ไม่ต้องแก้โค้ด Lambda
--   runner รันไฟล์นี้ใน transaction เดียว จึงใช้ CREATE INDEX CONCURRENTLY ไม่ได้
--   (ตารางเล็ก สร้าง index ไม่ถึงวินาที แต่ระหว่างนั้นการเขียน section จะรอ)
--
--   ย้อนกลับ: docs/database/perf/v6_007_rollback.sql (รันด้วย psql)
--   ห้ามแก้ไฟล์นี้หลังรันบน DB แล้ว (runner เทียบ checksum จะ error) ถ้าต้องเปลี่ยนให้สร้าง 008
-- ============================================================
BEGIN;

CREATE INDEX IF NOT EXISTS idx_section_term ON section (term_id);

DROP INDEX IF EXISTS idx_claim_date_claim_id;

-- อัปเดตสถิติให้ planner รู้จัก index ใหม่ทันที (ไม่ต้องรอ autovacuum)
ANALYZE section;
ANALYZE claim_date;

COMMIT;
