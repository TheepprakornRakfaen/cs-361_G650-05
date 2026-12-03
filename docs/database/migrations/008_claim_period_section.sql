-- 008: ผูกรอบการยื่น (claim_period) กับ section ที่เปิดให้เบิกในรอบนั้น
-- ไม่มีแถวของรอบใด = รอบนั้นเปิดให้ทุก section ในภาค (พฤติกรรมเดิม)
CREATE TABLE IF NOT EXISTS claim_period_section (
  period_id  INT NOT NULL REFERENCES claim_period(id) ON DELETE CASCADE,
  section_id INT NOT NULL REFERENCES section(id)      ON DELETE CASCADE,
  PRIMARY KEY (period_id, section_id)
);
CREATE INDEX IF NOT EXISTS idx_claim_period_section_section ON claim_period_section (section_id);
