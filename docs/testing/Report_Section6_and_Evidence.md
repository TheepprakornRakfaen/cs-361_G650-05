# ร่างหัวข้อ 6 + Evidence Index (สำหรับวางในรายงาน Final)

> ใช้เฉพาะผลที่ทดสอบจริงแล้ว ช่อง ⏳ = ยังไม่ได้ทดสอบ ห้ามเติมผลก่อนทดสอบจริง

---

## 6. Integrated Quality & Well-Architected

### 6.1 Security / Access Control — Security Pillar

**การยืนยันตัวตน** ทุก API อยู่หลัง Amazon Cognito Authorizer ของ API Gateway ทดสอบยิง 20 endpoint (คำขอ, ประวัติ, หลักฐาน, workflow, audit log, admin) โดยไม่มี token และด้วย JWT ปลอมที่อ้างว่าเป็น ADMIN รวม 40 คำขอ **ถูกปฏิเสธด้วย 401 ทั้งหมด (40/40)** ก่อนถึง Lambda ทดสอบทั้ง stage `deploy` และ `v2` เมื่อ 3 ธ.ค. 2569 [E10]

**การกำหนดสิทธิ์ตามบทบาท (RBAC) สองชั้น**
- หน้าเว็บ: ซ่อนเมนูและกันหน้าตามตารางสิทธิ์ 5 บทบาท (อาจารย์, TA, ผู้ตรวจสอบ, ผู้อนุมัติ, ผู้ดูแลระบบ) มี unit test ตรวจตารางนี้ [E11]
- Backend: Lambda ตรวจ `cognito:groups` ซ้ำทุกคำขอ เช่น ผู้ยื่นเห็นเฉพาะคำขอของตน (กรองด้วย `sub`), ผู้ตรวจสอบอนุมัติไม่ได้, ผู้อนุมัติตรวจผ่านแทนผู้ตรวจไม่ได้, ห้ามดำเนินการกับคำขอของตัวเอง, ส่งกลับ/ไม่อนุมัติต้องระบุเหตุผล, audit log ทั้งระบบเฉพาะ ADMIN/APPROVER [E12]

**การป้องกันข้อมูล** ไฟล์หลักฐานเก็บใน S3 แบบ private เปิดผ่าน presigned URL อายุสั้น object key ผูกกับ `sub` ของเจ้าของคำขอ คำขอที่ไม่มีสิทธิ์ตอบ 404 (ไม่บอกว่ามีคำขออยู่) รายละเอียด error เก็บใน CloudWatch ไม่ส่งกลับผู้ใช้ ไม่พบ credentials/API key ใน repository และ CI ใช้ GitHub Secrets [E12]

**ข้อที่พบและการจัดการ**
- ยืนยันบนระบบจริงว่า ADMIN เรียก API หลักฐานได้ presigned URL ของไฟล์ผู้ยื่น ขัดกับหลักแยกหน้าที่ (segregation of duties) → บันทึกเป็น Known Issue ให้แก้ที่ backend [E20]
- ทดสอบสิทธิ์ด้วยบัญชีจริงแต่ละบทบาท: อาจารย์ 9/9, ผู้ตรวจ 8/8, ผู้อนุมัติ 8/8, ผู้ดูแลระบบ 8/8 และพิมพ์ URL หน้าที่ไม่มีสิทธิ์ถูกปฏิเสธทั้ง 5 หน้า [E13]

### 6.2 End-to-End Validation — Operational Excellence

ทดสอบบนระบบจริงด้วยบัญชีทดสอบ 4 บทบาท เมื่อ 3 ธ.ค. 2569 (คำขอทดสอบมี `[TEST-V7]`)
- ✅ ยื่น → ตรวจผ่าน → อนุมัติ (`…-EEA8`) สถานะ "อนุมัติแล้ว รอจ่ายเงิน" [E15]
- ✅ ยื่น → ส่งกลับพร้อมเหตุผล → แก้ไข → ยื่นใหม่ (`…-54CF`) [E16]
- ✅ ยื่น → ตรวจผ่าน → ไม่อนุมัติพร้อมเหตุผล (`…-C0A2`) [E17]
- ✅ กฎ: ส่งกลับ/ไม่อนุมัติต้องมีเหตุผล, คืนโควตาชั่วโมงเมื่อส่งกลับ/ไม่อนุมัติ (22 → 28 → 24 จาก 45), audit log บันทึกครบทุกขั้น
- พบ bug วิกฤต: คำขอของอาจารย์ (ไม่ต้องแนบไฟล์) ถูกบล็อกตอนตรวจผ่าน แก้และทดสอบซ้ำผ่านแล้ว [E21]
- ⚠️ คำขอที่อนุมัติแล้วยังไม่เปลี่ยนเป็น "จ่ายเงินแล้ว" อัตโนมัติ (Known Issue)

### 6.3 Reliability — Reliability Pillar
⏳ ใส่ผลจาก V7-05 (API/Lambda error, timeout, retry)

---

## Evidence Index

| ID | หลักฐาน | ลิงก์ | สถานะ |
|---|---|---|---|
| E10 | ผล API security test (ไม่มี token / token ปลอม) 40/40 | `qa/security/results-unauthenticated.md` | ✅ |
| E11 | Unit test RBAC + workflow (`npm test` 32/32) | `teaching-claim-system/tests/` | ✅ |
| E12 | Security review (โค้ด backend + secrets) | `docs/testing/V7-04_Security.md` | ✅ |
| E13 | ผลทดสอบสิทธิ์ตามบทบาทด้วยบัญชีจริง + หน้าไม่มีสิทธิ์ | `docs/testing/V7_Test_Results.md`, `evidence/E13-01_*` | ✅ |
| E14 | ภาพหน้าจอผู้ดูแลระบบ | `docs/testing/evidence/E14-*`, `E18-*` | ✅ |
| E15–E17 | ภาพหน้าจอ E2E 3 เส้นทาง | `docs/testing/evidence/E15-*`, `E16-*`, `E17-*` | ✅ |
| E21 | Bug วิกฤตตอนตรวจผ่านคำขออาจารย์ (ก่อน/หลังแก้) | `evidence/E21-01_*`, `E15-06_*` | ✅ |
| E18 | Regression checklist | `docs/testing/V7-07_Regression.md` | ✅ |
| E19 | Final acceptance checklist | `docs/testing/V7-09_Acceptance.md` | ✅ |
| E20 | รายการ bug ที่พบระหว่าง V7 (Cognito 400, หน้าค้างโหลด, นำเข้า CSV จำลอง, ADMIN เปิดหลักฐานได้, ค่าตั้งเก็บในเบราว์เซอร์) | `docs/testing/V7-07_Regression.md` | ✅ |

(E01–E09 เว้นไว้ให้ V5/V6 ของเพื่อน)
