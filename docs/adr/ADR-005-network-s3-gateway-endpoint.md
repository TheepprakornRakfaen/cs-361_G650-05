# ADR-005: Network ใช้ S3 Gateway endpoint แทน NAT Gateway

- สถานะ: Accepted (V3)

## บริบท
Lambda ต้องอยู่ใน VPC เพื่อเข้าถึง RDS แต่ยังต้องเรียก S3

## ทางเลือก
- NAT Gateway: Lambda ออกอินเทอร์เน็ตได้ แต่มีค่าใช้จ่ายรายชั่วโมงและต่อ GB
- S3 Gateway endpoint: เข้าถึง S3 จาก VPC ได้โดยไม่มีค่าใช้จ่าย

## การตัดสินใจ
ใช้ S3 Gateway endpoint ไม่มี NAT Gateway

## ผลที่ตามมา
- ไม่มีค่า NAT
- Lambda ใน VPC เรียกบริการภายนอกอื่นไม่ได้ (ตอนนี้ใช้แค่ RDS และ S3)
- หลักฐาน: `infra/network.yaml`, `docs/AWS_Architecture/VPC.md`
