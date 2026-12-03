# V7-05 Reliability & Availability Verification

ตรวจสอบความสามารถของระบบในการรับมือกับ Error, Timeout, Service Failure, Database Error และ Request ซ้ำ โดยยืนยันว่าระบบไม่แสดงผลสำเร็จเมื่อ Operation จริงล้มเหลว และข้อมูลใน Database ยังคงถูกต้อง

## สรุปผลตาม Acceptance Criteria

| เกณฑ์ (Acceptance Criteria) | ผล | หลักฐาน |
|---|---|---|
| ระบบไม่แสดง Success เมื่อ Operation สำคัญล้มเหลว | ผ่าน (หลังแก้บั๊ก `AdminManagement.jsx`) | `teaching-claim-system/tests/reliability.test.js` + ส่วนที่ 2, 5 |
| Error ถูกส่งกลับและแสดงผลอย่างเหมาะสม | ผ่าน (หลังแก้บั๊ก `ClaimCRUDUser/index.mjs`) | `qa/reliability/lambda-reliability.test.mjs`, [results-live.md](../../qa/reliability/results-live.md) |
| Request ซ้ำไม่สร้างข้อมูลซ้ำโดยไม่ตั้งใจ | ผ่าน (หลังแก้บั๊กปุ่มบันทึกร่าง `CreateClaim.jsx`) | `tests/requestDeduper.test.js`, `lambda-reliability.test.mjs` |
| Error สำคัญมี Log ที่สามารถใช้ตรวจสอบได้ | ผ่าน | `lambda-reliability.test.mjs` (จับ `console.error` ของทุก Lambda) |
| ข้อมูลใน Database ยังคงถูกต้องหลัง Failure | ผ่าน | Transaction `BEGIN/ROLLBACK` + Row/Advisory Locks + DB `CHECK`/`UNIQUE` Constraints |

---

## 1. ทดสอบ API จริง (Live AWS API Gateway)

สคริปต์: [`qa/reliability/api-reliability-check.mjs`](../../qa/reliability/api-reliability-check.mjs) · ผลลัพธ์: [`qa/reliability/results-live.md`](../../qa/reliability/results-live.md)

```bash
node qa/reliability/api-reliability-check.mjs --out qa/reliability/results-live.md
```

(ถ้ามี token จริงของแต่ละบทบาท สามารถรันส่วน B เพิ่มเพื่อตรวจ malformed JSON / invalid UUID / duplicate batch IDs บนระบบจริงได้:)

```bash
TOKEN_TEACHER=... TOKEN_REVIEWER=... TOKEN_APPROVER=... node qa/reliability/api-reliability-check.mjs --out qa/reliability/results-live.md
```

**ผลส่วน A บน `https://l355hrjxp9.execute-api.us-east-1.amazonaws.com/v2` (3 ธ.ค. 2569): ผ่าน 11/11**
- `OPTIONS` CORS preflight ทั้ง 4 route (`/api/claims`, `/api/term`, `/api/audit-logs`, `/api/admin/users`) ตอบ `200` พร้อม header `Access-Control-Allow-Origin: *`
- Token หมดอายุ/ไม่ถูกต้อง ทั้ง 5 endpoint ตอบ `401` พร้อม CORS header (`GatewayResponses.DEFAULT_4XX` ใน `infra/backend.yaml`) ทำให้หน้าเว็บจับ 401 และพาผู้ใช้ไปหน้า Login ได้แทนที่จะติด CORS error
- Route ที่ไม่มีอยู่จริง (`/api/non-existent-reliability-probe`) ตอบ `403` (ไม่เกิด 500)
- ยิงคำขอพร้อมกัน 10 request (`Concurrent burst x10`) ตอบ `401` ครบ `10/10` ใน `864 ms` (เฉลี่ย `766 ms/req`) ไม่มี 5xx หรือ connection drop

---

## 2. ทดสอบ Frontend Error Handling, Retry และ Duplicate Guard

ไฟล์ทดสอบ: [`teaching-claim-system/tests/reliability.test.js`](../../teaching-claim-system/tests/reliability.test.js), [`teaching-claim-system/tests/requestDeduper.test.js`](../../teaching-claim-system/tests/requestDeduper.test.js)

```bash
cd teaching-claim-system && npm test
```

**ผลล่าสุด (3 ธ.ค. 2569): ผ่าน 40/40 (รวม 8 เคสใหม่ใน `reliability.test.js` + 2 เคสใน `requestDeduper.test.js`) และ `npm run build` ผ่าน**

| กลุ่มที่ทดสอบ | พฤติกรรมที่ยืนยันได้ |
|---|---|
| Auth / Session Error (`api.js`) | ไม่มี token หรือ API ตอบ `401` → dispatch `teaching-claim:auth-expired` และโยน Error (ไม่คืน success); `403` → โยนข้อความสิทธิ์ภาษาไทยโดยไม่เตะออกจากระบบ |
| Backend / Gateway Failure (`api.js`) | HTTP `500`, `502`, `504` และ `TypeError: Failed to fetch` → โยน Error พร้อม `status` ให้หน้าจอ (`App.jsx`, `ReviewActionPanel.jsx`, `ClaimDetail.jsx`) แสดงข้อความผิดพลาด |
| Retry & Negative-Cache Prevention | `lookupCache` (`getTerms`, `getCompensationTypes`) ลบ promise ที่ล้มเหลวออกจาก cache ทันที → ครั้งถัดไปลองใหม่และกู้คืนได้ |
| GET Deduplication (`requestDeduper.js`) | เรียก `GET /api/claims` ซ้ำพร้อมกันระหว่างรอ → ยิง `fetch` เพียง 1 ครั้ง; เมื่อล้มเหลวจะลบ key ออกใน `.finally()` ให้ลองใหม่ได้ |
| Partial Failure & Stage-Aware Retry (`evidence.js`) | แนบหลายไฟล์แล้วบางไฟล์พังที่ S3 (`upload`) หรือพังที่ DB (`register`) → เก็บไฟล์ที่สำเร็จไว้ ไม่โยนทิ้งทั้งชุด; รอบกด "ลองอีกครั้ง" สำหรับไฟล์ที่ `stage: "register"` จะข้ามขั้น presign + S3 PUT และส่งลงทะเบียน DB อย่างเดียว |
| Client Validation (`evidence.js`) | ไฟล์เกิน 10 MB หรือชนิดไม่ใช่ PDF/JPG/PNG ถูกปฏิเสธก่อนยิง API |

---

## 3. ทดสอบ Backend Lambda, DB Failure, Timeout, Rollback และ Logging

ไฟล์ทดสอบ: [`qa/reliability/lambda-reliability.test.mjs`](../../qa/reliability/lambda-reliability.test.mjs) (ใช้ [`lambda-mock-loader.mjs`](../../qa/reliability/lambda-mock-loader.mjs) ทดสอบ `handler` จริงของ Lambda ทั้ง 7 ตัว)

```bash
node --test qa/reliability/lambda-reliability.test.mjs
```

**ผลล่าสุด (3 ธ.ค. 2569): ผ่าน 10/10**

| เคสที่ทดสอบ | Lambda | ผลที่ตรวจพบ |
|---|---|---|
| DB Timeout / Connection Failure (`ETIMEDOUT`) | `ClaimsPeriodTermCourses`, `ClaimUserRequest`, `ClaimWorkflowAPI`, `ClaimCRUDUser` | ตอบ HTTP `500` ข้อความทั่วไป ไม่หลุด `DATABASE_URL`/รหัสผ่าน/stack trace และเขียน `console.error` ลง CloudWatch |
| Idle Connection Reset | ทั้ง 7 Lambda | `pool.on("error", ...)` ดักจับ idle error เมื่อ RDS รีสตาร์ต/ตัดการเชื่อมต่อ โดยไม่ทำให้ Lambda crash |
| Mid-Transaction Error (`audit_log` พัง) | `ClaimUserRequest`, `ClaimWorkflowAPI` | สั่ง `ROLLBACK`, เรียก `client.release()`, ตอบ `500` และเขียน log — ไม่มีแถว `claim`/`claim_date` ค้าง |
| Race Condition โควตาชั่วโมง | `ClaimUserRequest` (`reserveHours`) | `UPDATE section_staff ... WHERE hour + $3 <= max_hour` คืน 0 แถว → `ROLLBACK` และตอบ `400` |
| Batch Partial Failure | `ClaimWorkflowAPI` (`batchReviewPass`) | ใบที่ 2 ไม่อยู่ในสถานะ 1 → `ROLLBACK` ทั้งกลุ่ม (all-or-nothing) ใบที่ 1 ไม่ถูกเปลี่ยนสถานะ |
| Request ซ้ำ / Concurrency / Idempotency | `ClaimUserRequest`, `ClaimWorkflowAPI`, `ClaimEvidenceAPI` | วันสอนซ้ำตอบ `409` ก่อนเปิด tx; `resend` ซ้ำตอบ `409`; `APPROVE` ซ้ำตอบ `409`; `AUTO_PAY` ซ้ำบนสถานะ 6 ไม่เขียน audit log ซ้ำ; `evidence` ซ้ำตอบ `409` (`ON CONFLICT DO NOTHING`) |
| External Service Failure + Compensating Cleanup | `ClaimAdminMasterData` (`createUser`), `ClaimEvidenceAPI` | กำหนด Cognito group พังหลังสร้าง user → เรียก `AdminDeleteUserCommand` ลบ user คืนอัตโนมัติ (502 + log); S3 `NotFound` → 400; S3 `SlowDown` → 500 + log |
| Malformed Input | ทั้ง 5 Lambda ที่รับ body/UUID | JSON พัง หรือ UUID ผิดรูปแบบ → ตอบ `400` ทันที |

---

## 4. การตั้งค่า Timeout, Retry และ Data Integrity ในโค้ด/IaC

- **Lambda & API Gateway Timeout ([`infra/backend.yaml`](../../infra/backend.yaml))**:
  - API Gateway timeout สูงสุด `29` วินาที
  - Lambda ปกติ `Timeout: 15s`, `ClaimWorkflowAPI` `Timeout: 29s` (`MemorySize: 512 MB`), `ClaimMigrate` `Timeout: 300s`
  - `pg.Pool`: `connectionTimeoutMillis: 3000` (3 วิ), `idleTimeoutMillis: 240000` (4 นาที ป้องกัน connection ถูกตัดเงียบใน VPC), `max: 1` ต่อ container
- **Retry ที่มีอยู่ในระบบ**:
  - **มี Retry / Recovery**: `lookupCache` ไม่จำ error, `dedupeInFlightRequest` ลบ entry หลังจบให้ลองใหม่ได้, อัปโหลดหลักฐานมีปุ่ม "ลองอีกครั้ง" ที่ข้าม S3 upload เมื่อไฟล์ขึ้น S3 แล้ว, หน้าประวัติ/หลักฐานมีปุ่ม "ลองใหม่" (รวมถึงขอ presigned URL ใหม่เมื่อหมดอายุ 300 วินาที), และ CI smoke test ใน `.github/workflows/frontend-deploy.yml` ใช้ `curl --retry 3 --retry-delay 5`
  - **ตั้งใจไม่ Auto-Retry**: request เปลี่ยนข้อมูล (`POST`/`PUT`/`PATCH`/`DELETE`) ใน `api.js` ไม่ทำ auto-retry เพื่อกันการส่งคำขอหรืออนุมัติซ้ำโดยไม่ตั้งใจ
- **Database Integrity ([`001_schema.sql`](../database/migrations/001_schema.sql))**:
  - `section_staff_hour_check CHECK (hour >= 0 AND hour <= max_hour)` ป้องกันชั่วโมงติดลบหรือเกินโควตาที่ระดับ DB
  - `claim_status_check CHECK (status IN (0, 1, 2, 3, 4, 5, 6))`
  - `claim_evidence.object_key UNIQUE`, `claim_date UNIQUE (claim_id, teach_date)`
  - Locking: `FOR UPDATE OF c` (`ClaimWorkflowAPI`), `pg_advisory_xact_lock(36105, 1)` (`ClaimAdminMasterData`)

---

## 5. Bug / Reliability Gaps ที่พบระหว่างตรวจสอบ

| # | ระดับ | อาการ / ความเสี่ยง | ส่วน | สถานะ |
|---|---|---|---|---|
| REL-1 | 🟠 สูง | `ClaimCRUDUser` (`POST /api/auth/me`) เรียก `await pool.connect()` **นอก** `try/catch` → เมื่อ RDS ปิดหรือ timeout (`ETIMEDOUT`) Lambda throw unhandled error แทนที่จะตอบ 500 JSON พร้อม CORS header | backend (`ClaimCRUDUser/index.mjs`) | ✅ แก้แล้วใน repo (ครอบ `pool.connect()` ใน `try/catch/finally`) — **ต้อง deploy Lambda ใหม่** |
| REL-2 | 🟠 สูง | ปุ่ม "บันทึกร่าง" ใน `CreateClaim.jsx` ไม่มี `submittingRef` / `submitting` guard เหมือนปุ่ม "ยื่นคำขอ" → กดซ้ำเร็ว ๆ อาจส่ง `POST /api/claims` (`status: 0`) สร้างแบบร่างซ้ำ 2 ใบ | frontend (`CreateClaim.jsx`) | ✅ แก้แล้ว (ใช้ `runSubmission` ร่วมกับ `handleSubmit`) |
| REL-3 | 🟡 กลาง | นำเข้า CSV ใน `AdminManagement.jsx` แสดงป้ายเขียว `นำเข้าสำเร็จ 0 จาก N แถว` แม้ทุกแถวล้มเหลว (`ok === 0`) | frontend (`AdminManagement.jsx`) | ✅ แก้แล้ว (แสดงข้อความสำเร็จเฉพาะเมื่อ `ok > 0`) |
| REL-4 | 🟡 กลาง | `ClaimUserRequest.createClaim` ตรวจวันสอนซ้ำ (`validateClaim`) **ก่อน** `BEGIN` และตาราง `claim_date` ยังไม่มี unique constraint ข้ามคำขอ → หากยิง API ตรงพร้อมกัน 2 request โดยข้ามปุ่มหน้าเว็บ มีโอกาสผ่าน `dup_dates` พร้อมกัน (ยังถูกกันไม่ให้เกินโควตาด้วย `reserveHours`) | backend (`ClaimUserRequest/index.mjs`) | บันทึกเป็น Known Issue (แนะนำย้ายเช็กหรือ lock แถว `section_staff` ก่อน insert) |
| REL-5 | 🟢 ต่ำ | `api.js` `fetch` ยังไม่มี `AbortController` timeout ฝั่งเบราว์เซอร์ (พึ่ง timeout 29 วิ ของ API Gateway) และในช่วงที่ RDS ถูกปิดบน AWS Learner Lab API จะตอบ 500/502 จนกว่า RDS จะเปิดกลับมา (พบจริงระหว่างทดสอบ V7 ดู [V7_Test_Results.md](V7_Test_Results.md#4-ระหว่างทดสอบ)) | frontend / infra | บันทึกเป็น Known Issue |
