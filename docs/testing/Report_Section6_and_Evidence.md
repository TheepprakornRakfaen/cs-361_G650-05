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

ทดสอบทั้งบนระบบจริงด้วยบัญชีทดสอบ 4 บทบาท และชุดทดสอบ E2E อัตโนมัติ เมื่อ 3 ธ.ค. 2569 ([V7-02_Workflow.md](V7-02_Workflow.md), คำขอทดสอบบนระบบจริงมี `[TEST-V7]`)
- ✅ ยื่น → ตรวจผ่าน → อนุมัติ (`…-EEA8`) สถานะ "อนุมัติแล้ว รอจ่ายเงิน" [E15]
- ✅ ยื่น → ส่งกลับพร้อมเหตุผล → แก้ไข → ยื่นใหม่ (`…-54CF`) [E16]
- ✅ ยื่น → ตรวจผ่าน → ไม่อนุมัติพร้อมเหตุผล (`…-C0A2`) [E17]
- ✅ กฎ: ส่งกลับ/ไม่อนุมัติต้องมีเหตุผล, คืนโควตาชั่วโมงเมื่อส่งกลับ/ไม่อนุมัติ (22 → 28 → 24 จาก 45), audit log บันทึกครบทุกขั้น
- ✅ ทดสอบ E2E อัตโนมัติทั้งฝั่ง Backend Lambda 6 ตัว (`qa/workflow/e2e-workflow.test.mjs` **3/3**) และ Frontend Flow (`teaching-claim-system/tests/e2e-workflow.test.js`, `npm test` **42/42**) ครอบคลุม Draft, Submit + Evidence linkage, Review/Return/Resubmit/Reject/Approve/Auto-Pay, Self-approval block และ `claim_period_section` [E23]
- พบ bug วิกฤต: คำขอของอาจารย์ (ไม่ต้องแนบไฟล์) ถูกบล็อกตอนตรวจผ่าน แก้และทดสอบซ้ำผ่านแล้ว [E21] และแก้ `devMockApi.js` เรื่อง `resend`/batch evidence ในโหมดทดลองแล้ว
- ⚠️ คำขอที่อนุมัติแล้วยังไม่เปลี่ยนเป็น "จ่ายเงินแล้ว" อัตโนมัติบน AWS (Known Issue: ยังไม่มีตัวตั้งเวลาเรียก `autoPayClaim`)

### 6.3 Reliability — Reliability Pillar

ตรวจสอบความทนทานต่อ Error, Timeout, DB/Service Failure และ Request ซ้ำ เมื่อ 3 ธ.ค. 2569 ([V7-05_Reliability.md](V7-05_Reliability.md))
- **API จริง**: ทดสอบ CORS preflight, 401 พร้อม CORS header (`GatewayResponses`), route ไม่มีอยู่จริง และยิงพร้อมกัน 10 request ผ่าน **11/11** (`qa/reliability/results-live.md`) [E22]
- **Frontend error & retry**: ทดสอบ 401/403/500/502/504, network error, `lookupCache` recovery หลังล้มเหลว, GET deduplication, และ partial failure / stage-aware retry ของหลักฐาน ผ่าน **40/40** (`npm test`) [E11]
- **Backend Lambda & DB integrity**: ทดสอบ Lambda ทั้ง 7 ตัวภายใต้ DB `ETIMEDOUT`, `pool.on("error")`, `ROLLBACK` กลาง transaction (รวม `batchReviewPass` แบบ all-or-nothing), duplicate request (`409` / idempotent `AUTO_PAY`), S3 failure, และ Cognito compensating rollback ผ่าน **10/10** (`qa/reliability/lambda-reliability.test.mjs`) [E22]
- **ข้อที่พบและแก้ไข**: แก้ `ClaimCRUDUser` ที่ `pool.connect()` อยู่นอก `try/catch` (รอ deploy), เพิ่ม double-click guard ปุ่มบันทึกร่างใน `CreateClaim.jsx`, และแก้ป้ายสำเร็จเท็จเมื่อนำเข้า CSV ล้มเหลวทั้งหมดใน `AdminManagement.jsx` ส่วนการยิง API ตรงพร้อมกันกับข้อจำกัด RDS บน Learner Lab บันทึกเป็น Known Issue

---

## Evidence Index

| ID | หลักฐาน | ลิงก์ | สถานะ |
|---|---|---|---|
| E01 | IaC: CloudFormation network + backend (VPC, RDS, S3, Cognito, Lambda, API Gateway) และสคริปต์ deploy/destroy/update | [infra/](https://github.com/TheepprakornRakfaen/cs-361_G650-05/tree/development/infra), [infra/README.md](https://github.com/TheepprakornRakfaen/cs-361_G650-05/blob/development/infra/README.md) | ✅ |
| E02 | CI/CD frontend (build → Amplify deploy → smoke test) | [frontend-deploy.yml](https://github.com/TheepprakornRakfaen/cs-361_G650-05/blob/development/.github/workflows/frontend-deploy.yml), [V5_Frontend_CI_CD.md](https://github.com/TheepprakornRakfaen/cs-361_G650-05/blob/development/docs/V5_Frontend_CI_CD.md) | ✅ |
| E03 | CI/CD backend (build → package → deploy Lambda ทั้ง 7 ตัว) | [backend-deploy.yml](https://github.com/TheepprakornRakfaen/cs-361_G650-05/blob/development/.github/workflows/backend-deploy.yml) | ✅ |
| E04 | Pipeline run ที่ผ่าน (frontend) | [run 42596267958](https://github.com/TheepprakornRakfaen/cs-361_G650-05/actions/runs/42596267958), [run 46804530230](https://github.com/TheepprakornRakfaen/cs-361_G650-05/actions/runs/46804530230) | ✅ |
| E05 | Pipeline run ที่ผ่าน (backend deploy) | [run 42614296688](https://github.com/TheepprakornRakfaen/cs-361_G650-05/actions/runs/42614296688), [run 42649000601](https://github.com/TheepprakornRakfaen/cs-361_G650-05/actions/runs/42649000601) | ✅ |
| E06 | Database migration อัตโนมัติ + คู่มือ | [MIGRATION_GUIDE.md](https://github.com/TheepprakornRakfaen/cs-361_G650-05/blob/development/docs/database/MIGRATION_GUIDE.md), [migrate/index.mjs](https://github.com/TheepprakornRakfaen/cs-361_G650-05/blob/development/infra/deploy_script/migrate/index.mjs) | ✅ |
| E07 | V6-02 สคริปต์วัด Baseline / seed / cleanup (EXPLAIN ANALYZE ซ้ำ 30 รอบ) | [docs/database/perf/](https://github.com/TheepprakornRakfaen/cs-361_G650-05/tree/development/docs/database/perf) | ✅ สคริปต์มีแล้ว · ⏳ ยังไม่มีไฟล์ผลตัวเลข Before/After ใน repo หรือ issue |
| E08 | V6-02 ปรับ index (เพิ่ม idx_section_term, ลบ index ซ้ำ) | [007_v6_index_tuning.sql](https://github.com/TheepprakornRakfaen/cs-361_G650-05/blob/development/docs/database/migrations/007_v6_index_tuning.sql), PR [#98](https://github.com/TheepprakornRakfaen/cs-361_G650-05/pull/98), [#99](https://github.com/TheepprakornRakfaen/cs-361_G650-05/pull/99) | ✅ |
| E09 | V6-03 ปรับ Lambda (ใช้ DB connection ซ้ำ, ลด round trip ตอนสร้างคำขอ, ใช้ AWS SDK ของ runtime ลดขนาด package) | PR [#105](https://github.com/TheepprakornRakfaen/cs-361_G650-05/pull/105) | ✅ โค้ด · ⏳ ยังไม่มีผลวัด |
| E09b | V6-01 Baseline, V6-05 Cost, V6-06 Before–After | issue [#82](https://github.com/TheepprakornRakfaen/cs-361_G650-05/issues/82), [#86](https://github.com/TheepprakornRakfaen/cs-361_G650-05/issues/86), [#87](https://github.com/TheepprakornRakfaen/cs-361_G650-05/issues/87) | ⏳ ยังไม่มีผลใน issue หรือ repo ต้องขอจากคน 1 และคน 4 |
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
| E22 | ผลทดสอบ Reliability & Availability (V7-05: live API, Lambda rollback/failure, frontend error/retry) | `docs/testing/V7-05_Reliability.md`, `qa/reliability/` | ✅ |
| E23 | รายงานและชุดทดสอบ E2E Workflow & Business Rules (V7-02: Backend Lambdas + Frontend Flow) | `docs/testing/V7-02_Workflow.md`, `qa/workflow/e2e-workflow.test.mjs`, `teaching-claim-system/tests/e2e-workflow.test.js` | ✅ |


