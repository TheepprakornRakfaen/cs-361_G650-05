# ADR-003: Authentication ใช้ Cognito + API Gateway authorizer

- สถานะ: Accepted (V3)

## บริบท
ระบบมีข้อมูลการเงินและข้อมูลส่วนบุคคล มี 5 บทบาท (TEACHER, TA, REVIEWER, APPROVER, ADMIN) ที่ทำได้ต่างกัน

## ทางเลือก
- เขียนระบบ login เอง: ต้องจัดการรหัสผ่าน token และความปลอดภัยเอง
- Cognito User Pool + group

## การตัดสินใจ
ใช้ Cognito group เป็นบทบาท ให้ API Gateway ตรวจ ID token ก่อนเรียก Lambda และ Lambda ตรวจสิทธิ์ซ้ำตามบทบาทและเจ้าของข้อมูล

## ผลที่ตามมา
- request ที่ไม่มีหรือปลอม token ถูกปฏิเสธ 401 ก่อนถึงโค้ด
- ผูกกับ AWS และต้องซิงก์ผู้ใช้ลงตาราง `app_user` (`POST /api/auth/me`)
- หลักฐาน: `qa/security/` (40/40 ถูกปฏิเสธ), `docs/testing/V7_Test_Results.md`
