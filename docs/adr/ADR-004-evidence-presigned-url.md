# ADR-004: อัปโหลดหลักฐานด้วย S3 presigned URL

- สถานะ: Accepted (V2)

## บริบท
ผู้ยื่นต้องแนบไฟล์ PDF/รูป ขนาดไม่เกิน 10 MB ไฟล์ต้องไม่เปิดสาธารณะ

## ทางเลือก
- ส่งไฟล์ผ่าน API Gateway + Lambda: ติดขนาด payload และเปลือง Lambda
- Presigned URL ให้เบราว์เซอร์อัปโหลดตรงไป S3

## การตัดสินใจ
Lambda ออก presigned PUT หลังตรวจเจ้าของคำขอ แล้วลงทะเบียนไฟล์อีกขั้น (ตรวจชนิด/ขนาดด้วย HeadObject) การเปิดดูใช้ presigned GET อายุสั้น

## ผลที่ตามมา
- bucket เป็น private, key ผูกกับ sub ของเจ้าของคำขอ
- ต้องมีขั้นลงทะเบียนไฟล์และจัดการกรณีอัปโหลดสำเร็จแต่ลงทะเบียนไม่สำเร็จ (มีปุ่มลองใหม่)
- หลักฐาน: `backend/lambda/functions/ClaimEvidencePresign`, `ClaimEvidenceAPI`, `docs/testing/V7-05_Reliability.md`
