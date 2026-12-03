# ADR-007: V6–V7 คง architecture เดิม ปรับที่ query และ configuration

- สถานะ: Accepted (V6)

## บริบท
V6 ต้องหา bottleneck และปรับ performance/cost ทีมพิจารณาว่าจะเพิ่มบริการ (เช่น cache, RDS Proxy) หรือไม่

## ทางเลือก
- เพิ่ม ElastiCache / RDS Proxy: เพิ่มค่าใช้จ่ายและความซับซ้อน
- ปรับ index, ลด round trip, ใช้ connection ซ้ำ และตั้ง log retention

## การตัดสินใจ
คงโครงสร้างเดิม ปรับ index (migration 007), รวม statement ตอนยื่นคำขอ, ใช้ pool ซ้ำใน Lambda และตั้ง CloudWatch log retention 1 สัปดาห์

## ผลที่ตามมา
- ผลวัด k6 ที่ 5/10/20 VU ไม่มี error, RDS CPU ไม่เกิน ~14%, Lambda throttle 0 จึงยังไม่จำเป็นต้องเพิ่มบริการ
- ยังยืนยันผล before/after ได้ไม่เต็มที่ (deployment และชุดข้อมูลของสองรอบยืนยันไม่ได้)
- หลักฐาน: `docs/performance/`, `docs/cost/V6-05_COST_OPTIMIZATION.md`, PR #98 #99 #105
