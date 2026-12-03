# V7-09 Final System Acceptance & Evidence

ใช้ไฟล์นี้เป็น checklist ก่อนส่งงาน ติ๊กแล้วแนบลิงก์หลักฐาน เก็บรูปไว้ที่ `docs/testing/evidence/`

## 1. Final Version

| รายการ | ค่า |
|---|---|
| Branch ที่ส่ง | `development` → merge เข้า `main` |
| Commit | |
| Frontend URL | |
| API | `https://l355hrjxp9.execute-api.us-east-1.amazonaws.com/deploy` |
| วันที่ทดสอบ | |

## 2. Smoke Test

- [ ] หน้าเว็บเปิดได้ (HTTP 200) และ login ได้
- [ ] `npm test` ผ่าน · `npm run build` ผ่าน
- [ ] `node qa/security/api-security-check.mjs` ผ่าน
- [ ] GitHub Actions ของ commit ล่าสุดเขียวทั้ง frontend และ backend

## 3. Role สำคัญ

- [ ] อาจารย์ · [ ] TA · [ ] ผู้ตรวจสอบ · [ ] ผู้อนุมัติ · [ ] ผู้ดูแลระบบ เข้าได้และเห็นเมนูตรงบทบาท

## 4. End-to-End Workflow

- [ ] สร้าง → ร่าง → ยื่น → แนบหลักฐาน → ตรวจ → อนุมัติ → จ่ายเงินแล้ว → ดูในรายงาน
- [ ] ยื่น → ส่งกลับ → แก้ → ยื่นใหม่ → อนุมัติ
- [ ] ยื่น → ตรวจ → ไม่อนุมัติ

ใช้ checklist ละเอียดใน [V7-07](V7-07_Regression.md#3-checklist-บนระบบจริง)

## 5. หลักฐานแต่ละ Version

| Version | หลักฐาน | ที่เก็บ | ✓ |
|---|---|---|---|
| V5 Automation | IaC (`infra/`), CI/CD frontend + backend, run ที่เขียว | `infra/README.md`, `docs/V5_Frontend_CI_CD.md`, ลิงก์ Actions | |
| V6 Performance | Baseline / Before-After, EXPLAIN ANALYZE, index 007 | issue V6-01..06 | |
| V6 Cost | วิเคราะห์ Lambda/RDS/S3/API Gateway | issue V6-05 | |
| V7 Security | ผล API test, ตรวจโค้ด, ไม่มี secret | [V7-04](V7-04_Security.md) | |
| V7 Reliability | error/timeout/retry | issue V7-05 | |
| V7 Scalability | load test พร้อมกัน | issue V7-06 | |
| V7 Regression | `npm test`, checklist | [V7-07](V7-07_Regression.md) | |

## 6. Requirement (FR1-FR10)

| FR | เรื่อง | หน้า/ส่วนที่ทำ | ตรวจแล้ว |
|---|---|---|---|
| FR1 | สร้าง/ร่าง/ยื่น/ติดตาม | สร้างคำขอ, คำขอของฉัน | |
| FR2 | หลายประเภทค่าตอบแทน | ตาราง `compensation_type`, ฟอร์มยื่น | |
| FR3 | ข้อมูลประกอบ (วิชา ภาค ชั่วโมง หลักฐาน) | ฟอร์มยื่น, แอดมิน > ข้อมูลพื้นฐาน | |
| FR4 | กฎและเงื่อนไข | โควตาชั่วโมง (backend), ตรวจความผิดปกติ | |
| FR5 | Login และสิทธิ์ตามบทบาท | Cognito + RBAC | |
| FR6 | Workflow ตรวจ/อนุมัติ/ส่งกลับ + ประวัติ | คิวตรวจสอบ, ประวัติ | |
| FR7 | ตรวจความผิดปกติ | ป้ายผิดปกติในคิวตรวจ | |
| FR8 | ค้นหา กรอง สรุป | คิวตรวจ, รายงาน | |
| FR9 | สรุปการเบิกจ่าย + ส่งออก | รายงาน, แอดมิน > ภาพรวม | |
| FR10 | นำเข้า/แลกเปลี่ยนข้อมูล | แอดมิน > นำเข้า/ส่งออก CSV รายวิชา | |

## 7. Known Issues / Limitation

| # | เรื่อง | ผลกระทบ |
|---|---|---|
| 1 | ผู้ดูแลระบบเรียก API หลักฐานได้ (V7-04 S-1) รอแก้ฝั่ง backend | ขัดหลักแยกหน้าที่ |
| 2 | ประเภทค่าตอบแทน กฎ ภาค และรอบการยื่น ยังไม่มี API เพิ่ม/แก้ หน้าแอดมินดูจาก DB ได้ แต่แก้แล้วเก็บในเบราว์เซอร์ | แก้ค่าเหล่านี้ต้องทำผ่าน migration |
| 3 | ยังไม่เชื่อมระบบทะเบียนมหาวิทยาลัยจริง แลกเปลี่ยนข้อมูลผ่านไฟล์ CSV | FR10 รองรับแบบไฟล์ |
| 4 | Learner Lab credentials หมดอายุทุก ~4 ชม. CI ต้องอัปเดต secret ทุก session | deploy อัตโนมัติไม่ต่อเนื่อง |
| 5 | CORS ตั้งเป็น `*` | ควรจำกัดโดเมนก่อนใช้จริง |

## 8. ทีมยืนยัน

- [ ] Repository, Documentation และระบบพร้อมส่ง — ลงชื่อ: ______
