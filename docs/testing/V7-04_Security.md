# V7-04 Security & Access Control

ตรวจว่าแต่ละบทบาทเข้าได้เฉพาะข้อมูลที่มีสิทธิ์ ทั้งที่หน้าเว็บและที่ API

## สรุปผล

| หัวข้อ (ตาม Task) | ผล | หลักฐาน |
|---|---|---|
| Authentication / Login | ผ่าน | API ทุกตัวต้องมี Cognito ID token ไม่มีหรือปลอม = 401 (ส่วน A) |
| Permission ของแต่ละ Role | ผ่าน (หน้าเว็บ) / รอรันส่วน B (API) | `tests/rbac.test.js`, `tests/workflow.test.js`, sweep หน้าเว็บด้านล่าง |
| เข้าถึง Claim ของ User อื่น | ผ่านจากการอ่านโค้ด / รอรันส่วน B | `scope=mine` กรองด้วย `claims.sub`, ประวัติเช็กเจ้าของหรือบทบาท |
| เข้าถึง Evidence ที่ไม่มีสิทธิ์ | ผ่านสำหรับผู้ยื่น / **ผู้ดูแลระบบยังเปิดได้** (ดูข้อ S-1) | `ClaimEvidenceAPI` ตอบ 404 ถ้าไม่ใช่เจ้าของหรือ staff |
| Protected API ไม่มี Authorization | ผ่าน 40/40 | [results-unauthenticated.md](../../qa/security/results-unauthenticated.md) |
| Secret / Credential ใน Source Code | ผ่าน | ไม่พบ AWS key, private key, รหัสผ่าน; ไม่มีไฟล์ `.env` ใน git; CI ใช้ GitHub Secrets |

## 1. ทดสอบ API อัตโนมัติ

สคริปต์: [`qa/security/api-security-check.mjs`](../../qa/security/api-security-check.mjs)

- **ส่วน A** ยิง 20 endpoint โดยไม่มี token และด้วย JWT ปลอมที่อ้างว่าเป็น ADMIN ต้องได้ 401/403 ทุกตัว
- **ส่วน B** ใช้ token จริงของแต่ละบทบาท ตรวจ 30+ เคส เช่น TEACHER ดูคิวตรวจไม่ได้, REVIEWER อนุมัติไม่ได้, ADMIN ตัดสินคำขอไม่ได้, TA เปิดหลักฐานของคนอื่นไม่ได้
- คำขอแบบเขียนใช้ claim id สุ่มที่ไม่มีจริง ถ้าระบบกันถูกได้ 403 ถ้าหลุดได้ 404 ไม่มีข้อมูลถูกแก้

```bash
node qa/security/api-security-check.mjs --out qa/security/results-unauthenticated.md
```

รันส่วน B (เอา ID token จาก DevTools > Application > Local Storage คีย์ที่ลงท้าย `.idToken` ห้าม commit token):

```bash
TOKEN_TEACHER=... TOKEN_TA=... TOKEN_REVIEWER=... TOKEN_APPROVER=... TOKEN_ADMIN=... OTHER_CLAIM_ID=... node qa/security/api-security-check.mjs --out qa/security/results-roles.md
```

ผลส่วน A (2 ธ.ค. 2569): **ผ่าน 40/40** ทุก endpoint ตอบ 401 ที่ Cognito authorizer ก่อนถึง Lambda

## 2. ตรวจโค้ด backend (อ่านอย่างเดียว)

| จุด | สิ่งที่พบ |
|---|---|
| ทุก Lambda | เช็ก `claims.sub` ก่อน ไม่มี = 401 |
| `ClaimUserRequest` | `scope=review` เฉพาะ REVIEWER/APPROVER/ADMIN, `scope=report` เฉพาะ APPROVER/ADMIN, `scope=mine` กรองตามเจ้าของ |
| `ClaimWorkflowAPI` | REVIEW_PASS เฉพาะ REVIEWER, APPROVE/REJECT เฉพาะ APPROVER, ห้ามดำเนินการกับคำขอของตัวเอง, REJECT/RETURN ต้องมีเหตุผล |
| `ClaimWorkflowAPI` audit log | เฉพาะ ADMIN/APPROVER |
| `ClaimEvidenceAPI` / `Presign` | เจ้าของหรือ staff เท่านั้น, ร่างของคนอื่นตอบ 404 (ไม่บอกว่ามีอยู่), object key ผูกกับ sub เจ้าของ, presigned URL อายุสั้น |
| `ClaimAdminMasterData` | เฉพาะ ADMIN ทุก route |
| Error | รายละเอียด error เก็บใน CloudWatch ไม่ส่งกลับผู้ใช้ |

## 3. หน้าเว็บ (โหมด mock)

เปิดทุกหน้าด้วยทุกบทบาท ผลตรงกับตารางสิทธิ์ทุกช่อง

| หน้า | TEACHER | TA | REVIEWER | APPROVER | ADMIN |
|---|---|---|---|---|---|
| ยื่น/คำขอของฉัน/งานสอน | ✅ | ✅ | ⛔ | ⛔ | ⛔ |
| คิวตรวจสอบ, ภาพรวม | ⛔ | ⛔ | ✅ | ✅ | ✅ (ดูอย่างเดียว) |
| รายงาน, ประวัติทั้งระบบ | ⛔ | ⛔ | ⛔ | ✅ | ✅ |
| จัดการระบบและสิทธิ์ | ⛔ | ⛔ | ⛔ | ⛔ | ✅ |

ตารางนี้อยู่ใน unit test (`tests/rbac.test.js`) แล้ว ถ้ามีคนแก้สิทธิ์ผิด `npm test` จะล้ม

## 4. ข้อที่พบ

| # | ระดับ | เรื่อง | ส่วน | สถานะ |
|---|---|---|---|---|
| S-1 | กลาง | `ClaimEvidenceAPI` และ `ClaimEvidencePresign` ใส่ ADMIN ใน `STAFF_GROUPS` ผู้ดูแลระบบจึงเปิด/แนบหลักฐานของผู้ยื่นได้ ขัดกับตารางสิทธิ์ (ผู้ดูแลระบบไม่ควรเห็นเอกสาร/PII) หน้าเว็บซ่อนปุ่มอยู่แล้ว แต่เรียก API ตรงได้ | backend | แจ้งคน 2 เอา ADMIN ออกจาก `STAFF_GROUPS` |
| S-2 | ต่ำ | `CorsAllowedOrigin` ค่าตั้งต้นเป็น `*` ควรตั้งเป็นโดเมน Amplify ตอน deploy จริง | infra | แจ้งคน 1 |
| S-3 | ต่ำ | หน้าเว็บยิง API รายงานก่อนพาผู้ไม่มีสิทธิ์ออกจากหน้า ได้ 403 กลับมา (ไม่หลุดข้อมูล) | frontend | แก้แล้ว |
