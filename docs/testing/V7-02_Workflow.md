# V7-02 End-to-End Workflow & Business Rule Verification

ตรวจสอบการทำงานครบวงจรตั้งแต่ Login จนถึงสถานะสุดท้ายของ Claim ทั้งในระดับ UI, API/Lambda, Business Rules, การเชื่อมโยง Evidence, และ Audit Log

## สรุปผลตาม Acceptance Criteria

| เกณฑ์ (Acceptance Criteria) | ผล | หลักฐาน |
|---|---|---|
| สามารถทำ Workflow หลักตั้งแต่ต้นจนจบได้ | ผ่าน (บนระบบจริงถึงขั้น Approved `E15` · อัตโนมัติครบถึง Paid `3/3`) | [V7_Test_Results.md](V7_Test_Results.md#1-end-to-end-workflow-v7-07-v7-09), `qa/workflow/e2e-workflow.test.mjs` |
| Status ของ Claim เปลี่ยนตาม Workflow ที่กำหนด | ผ่าน | `0 → 1 → 2 → 3 → 6`, `1 → 5 → 1`, `2 → 4` (`tests/workflow.test.js`, `e2e-workflow.test.mjs`) |
| แต่ละ Role สามารถทำเฉพาะ Action ที่ได้รับอนุญาต | ผ่าน | `tests/rbac.test.js` (16 เคส), `tests/workflow.test.js` (8 เคส), `V7_Test_Results.md` §2.2 |
| Approve, Reject, Return และ Resubmit ทำงานถูกต้อง | ผ่าน | `E15-06`, `E15-07`, `E16-01..03`, `E17-01` และ `e2e-workflow.test.mjs` |
| Validation และ Business Rule สำคัญทำงานถูกต้อง | ผ่าน | บังคับเหตุผล, คืนโควตาชั่วโมง, ห้ามตรวจ/อนุมัติคำขอตัวเอง, รอบปิด/นอกเทอม/เกินโควตา/section ที่อนุญาต |
| Claim และ Evidence ยังคงเชื่อมโยงกันตลอด Workflow | ผ่าน | `ClaimEvidencePresign` + `ClaimEvidenceAPI` + `e2e-workflow.test.mjs` + `tests/e2e-workflow.test.js` |

---

## 1. ทดสอบบนระบบจริง (AWS Live E2E)

อ้างอิงรายละเอียดและรูปภาพจาก [V7_Test_Results.md](V7_Test_Results.md#1-end-to-end-workflow-v7-07-v7-09) (ทดสอบด้วยบัญชีจริง 4 บทบาท: `teacher01`, `reviewer01`, `approver01`, `admin01` เมื่อ 3 ธ.ค. 2569):

| เส้นทาง | รหัสคำขอ | ลำดับที่ทดสอบจริง | ผล | หลักฐาน |
|---|---|---|---|---|
| อนุมัติ (Happy Path) | `#CS341-1/69-R11-031269-EEA8` | อาจารย์ยื่น → ผู้ตรวจ `REVIEW_PASS` → ผู้อนุมัติ `APPROVE` | ✅ สถานะ "อนุมัติแล้ว รอจ่ายเงิน" ประวัติครบ 3 ขั้น | [E15-01](evidence/E15-01_teacher_rounds.jpg)…[E15-08](evidence/E15-08_audit_log.jpg) |
| ส่งกลับ → แก้ไข → ยื่นใหม่ | `#CS341-1/69-R11-031269-54CF` | ยื่น → ผู้ตรวจ `RETURN` (พร้อมเหตุผล) → อาจารย์แก้ 2→3 ชม. แล้วยื่นใหม่ (`resend`) | ✅ กลับเป็น "รอตรวจสอบ" ยอดใหม่ ฿1,800 ประวัติต่อเนื่อง | [E16-01](evidence/E16-01_return_requires_reason.jpg)…[E16-03](evidence/E16-03_54CF_resubmitted.jpg) |
| ไม่อนุมัติ | `#CS341-1/69-R11-031269-C0A2` | ยื่น → `REVIEW_PASS` → ผู้อนุมัติ `REJECT` (พร้อมเหตุผล) | ✅ สถานะ "ไม่อนุมัติ" เหตุผลแสดงในประวัติ | [E17-01](evidence/E17-01_C0A2_rejected.jpg) |
| การคืนโควตาชั่วโมง | รอบทดสอบ 3 ใบ | 22 → ยื่น +6 (=28) → ส่งกลับ/ไม่อนุมัติ −4 (=24 จาก 45) | ✅ โควตาคืนถูกต้อง | [V7_Test_Results.md](V7_Test_Results.md) |

---

## 2. ทดสอบ E2E อัตโนมัติ (Backend Lambdas + Frontend Flow)

### 2.1 Backend Lambdas E2E (`qa/workflow/e2e-workflow.test.mjs`)
รัน handler จริงของ Lambda 6 ตัว (`ClaimCRUDUser`, `ClaimsPeriodTermCourses`, `ClaimUserRequest`, `ClaimEvidencePresign`, `ClaimEvidenceAPI`, `ClaimWorkflowAPI`) กับ stateful in-memory PostgreSQL + S3:

```bash
node --test qa/workflow/e2e-workflow.test.mjs
```

**ผลล่าสุด (3 ธ.ค. 2569): ผ่าน 3/3**

| เคส | สิ่งที่ตรวจ | ผล |
|---|---|---|
| **Flow 1 (Happy Path + Evidence + Auto-Pay)** | Login/sync ทั้ง 5 บทบาท → Lookup ภาค/รอบ/วิชา/อัตรา → Save Draft (ไม่หักโควตา) → Delete Draft → Submit Claim (หักโควตา) → Presign + S3 + Batch Register Evidence → `REVIEW_PASS` (`1→2`) → `APPROVE` (`2→3`) → `AUTO_PAY` (`3→6`) → ตรวจประวัติ 4 ขั้น, หลักฐาน 2 ไฟล์ยังผูกอยู่, และ Report แสดงสถานะ `6` | ✅ ผ่าน |
| **Flow 2 (TA + Return → Resubmit → Reject)** | TA ยื่น 4 ชม. + แนบ `signed_form` → `RETURN` ไม่มีเหตุผล (`400`) → `RETURN` พร้อมเหตุผล (`1→5`, คืนโควตา 4→0) → `resend` ปรับเป็น 5 ชม. บน `claim.id` เดิม (`5→1`, จองโควตา 5 ชม., หลักฐานเดิมยังอยู่) → `REVIEW_PASS` → `REJECT` ไม่มีเหตุผล (`400`) → `REJECT` พร้อมเหตุผล (`2→4`, คืนโควตา 5→0) → ห้าม `APPROVE` ต่อ (`409`) → ประวัติครบ `SUBMIT → RETURN → RESUBMIT → REVIEW_PASS → REJECT` | ✅ ผ่าน |
| **Flow 3 (Role & Business Rules)** | รอบปิดรับ (`400`), วันสอนนอกภาค (`400`), เกินโควตา (`400`), ห้ามตรวจคำขอตัวเอง (`403`), APPROVER ข้ามขั้นมากด `APPROVE` สถานะ 1 (`409`), ADMIN กดตัดสิน (`403`), และรอบที่จำกัด section ใน `claim_period_section` ห้ามเบิก section นอกรายการ (`400`) | ✅ ผ่าน |

### 2.2 Frontend E2E & Workflow/RBAC Tests (`teaching-claim-system`)

```bash
cd teaching-claim-system && npm test && npm run build
```

**ผลล่าสุด (3 ธ.ค. 2569): ผ่าน 42/42 และ `vite build` ผ่าน**
- [`tests/e2e-workflow.test.js`](../../teaching-claim-system/tests/e2e-workflow.test.js): จำลอง Flow ตั้งแต่ Login ด้วย `devAuth`, บันทึก/ลบร่าง, ยื่นคำขอ + ลงทะเบียนหลักฐานแบบ batch, `REVIEWER` ส่งกลับแก้ไข, `TEACHER` กด `resend` บนคำขอเดิม, `REVIEW_PASS` → `APPROVE`, ตรวจ `getWorkflowSteps`, `getAllowedActions`, ความเชื่อมโยงหลักฐาน และประวัติคำขอครบทุกขั้น
- [`tests/workflow.test.js`](../../teaching-claim-system/tests/workflow.test.js) (8 เคส) + [`tests/rbac.test.js`](../../teaching-claim-system/tests/rbac.test.js) (16 เคส): ตรวจตารางสิทธิ์ 10 หน้า × 5 บทบาท และสถานะ `0–6`

---

## 3. ตาราง Status Transition & Business Rules ที่ยืนยันแล้ว

| จากสถานะ | Action / เหตุการณ์ | Role ที่ทำได้ | ไปสถานะ | ผลต่อโควตา (`section_staff.hour`) |
|---|---|---|---|---|
| — | `CREATE` (`status=0`) | TEACHER, TA | `0 (Draft)` | ไม่จองชั่วโมง |
| `0 (Draft)` | `DELETE /api/claims` | เจ้าของ (TEACHER, TA) | (ลบแถว) | — |
| — | `SUBMIT` (`status=1`) | TEACHER, TA | `1 (Submitted)` | `+hour` (ตรวจ `hour <= max_hour`) |
| `1 (Submitted)` | `REVIEW_PASS` | REVIEWER (ไม่ใช่เจ้าของ) | `2 (Reviewed)` | คงเดิม |
| `1 (Submitted)` | `RETURN` (บังคับเหตุผล) | REVIEWER (ไม่ใช่เจ้าของ) | `5 (Returned)` | `-hour` (คืนโควตา) |
| `5 (Returned)` | `RESUBMIT` (`/resend`) | เจ้าของ (TEACHER, TA) | `1 (Submitted)` | `+hour` ใหม่บนคำขอเดิม (หลักฐานเดิมอยู่ครบ) |
| `2 (Reviewed)` | `APPROVE` | APPROVER (ไม่ใช่เจ้าของ) | `3 (Approved)` | คงเดิม |
| `2 (Reviewed)` | `RETURN` / `REJECT` (บังคับเหตุผล) | APPROVER (ไม่ใช่เจ้าของ) | `5` / `4 (Rejected)` | `-hour` (คืนโควตา) |
| `3 (Approved)` | `AUTO_PAY` (`cs361.claim.autopay`) | SYSTEM | `6 (Paid)` | คงเดิม (idempotent) |

---

## 4. Bug ที่พบและข้อจำกัดระหว่างทดสอบ V7-02

| # | ระดับ | อาการ / สิ่งที่พบ | สถานะ |
|---|---|---|---|
| WF-1 | 🟠 สูง | โหมดทดลอง ([`devMockApi.js`](../../teaching-claim-system/src/services/devMockApi.js)) ตอนเรียก `POST /api/claims/{id}/resend` เดิมค้างสถานะเป็น `"RETURNED"` แทน `"SUBMITTED"` และไม่บันทึก `RESUBMIT` ลงประวัติ รวมถึง `POST /api/claims/{id}/evidence` แบบ batch (`{ files }`) ยังไม่บันทึกรายการ | ✅ แก้แล้วใน `devMockApi.js` และตรวจซ้ำผ่าน `tests/e2e-workflow.test.js` |
| WF-2 | 🔴 วิกฤต | คำขอของอาจารย์ (ไม่ต้องแนบเอกสารลงนาม) ถูกบล็อกตอนผู้ตรวจ/ผู้อนุมัติกดผ่านบนหน้าเว็บ ([E21-01](evidence/E21-01_bug_review_blocked_no_signed_form.jpg)) | ✅ แก้แล้ว commit `535460b` ทดสอบซ้ำบนระบบจริงผ่าน ([E15-06](evidence/E15-06_EEA8_review_passed.jpg), [E15-07](evidence/E15-07_EEA8_approved.jpg)) |
| WF-3 | 🟡 กลาง | คำขอที่อนุมัติแล้วบน AWS ยังไม่เปลี่ยนจาก `3 (Approved)` เป็น `6 (Paid)` อัตโนมัติ (ดู `B-4` ใน [V7_Test_Results.md](V7_Test_Results.md#3-bug-ที่พบ)) — โค้ด `autoPayClaim` ใน `ClaimWorkflowAPI` พร้อมแล้วและผ่านใน E2E test แต่ยังไม่มีตัวตั้งเวลา (EventBridge scheduler) เรียกบน AWS | Known Issue (รอต่อ EventBridge บน infra) |
