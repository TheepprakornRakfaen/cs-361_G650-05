# ADR-002: Database ใช้ RDS PostgreSQL

- สถานะ: Accepted (V2)

## บริบท
ข้อมูลภาคการศึกษา รอบการยื่น รายวิชา section ผู้สอน และโควตาชั่วโมงสัมพันธ์กัน การยื่นคำขอต้องตรวจเงื่อนไขข้ามหลายตาราง (โควตา วันซ้ำ รอบเปิด) ในครั้งเดียว

## ทางเลือก
- DynamoDB: serverless แต่ต้องออกแบบ access pattern ล่วงหน้า และ join/ตรวจเงื่อนไขข้ามตารางยาก
- RDS PostgreSQL: รองรับ foreign key, transaction, CHECK/UNIQUE constraint

## การตัดสินใจ
ใช้ RDS PostgreSQL (db.t3.micro, Single-AZ) ใน private subnet

## ผลที่ตามมา
- ใช้ transaction และ constraint กันข้อมูลผิด เช่น `section_staff_hour_check`, `UNIQUE (claim_id, teach_date)`
- ต้องอยู่ใน VPC และมีค่าใช้จ่ายคงที่ต่อชั่วโมง (ค่าใช้จ่ายหลักของระบบ)
- หลักฐาน: `docs/database/migrations/001_schema.sql`, `docs/cost/V6-05_COST_OPTIMIZATION.md`
