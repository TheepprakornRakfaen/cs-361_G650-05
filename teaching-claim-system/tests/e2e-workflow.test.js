/*
 * V7-02 — End-to-End Workflow & Business Rule Verification (Frontend Flow + Dev Mock API)
 * ทดสอบ workflow ฝั่งหน้าเว็บครบวงจรผ่าน devAuth + devMockApi + claimMapper + workflow.js:
 *   - Login ตามบทบาท (TEACHER, REVIEWER, APPROVER)
 *   - Save Draft & Delete Draft
 *   - Submit Claim + Batch Register Evidence + เชื่อมโยงหลักฐานตลอดกระบวนการ
 *   - Review Pass → Return → Resubmit → Review Pass → Approve / Reject
 *   - getWorkflowSteps + getAllowedActions + Audit History
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

const store = new Map();
const storageStub = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.sessionStorage = storageStub;
Object.defineProperty(globalThis, "localStorage", {
  value: storageStub,
  configurable: true,
});
globalThis.__mockViteEnv = { DEV: true, VITE_DEV_AUTH_BYPASS: "true" };

register("./helpers/vite-service-loader.mjs", import.meta.url);

const { startDevSession, endDevSession } = await import("../src/services/devAuth.js");
const { devMockRequest } = await import("../src/services/devMockApi.js");
const { normalizeClaim, buildClaimApiPayload } = await import("../src/services/claimMapper.js");
const { STATUS, getAllowedActions, getWorkflowSteps } = await import("../src/data/workflow.js");
const { ROLE } = await import("../src/data/roles.js");
const { resolveEditSessionParts, sessionMinutes } = await import("../src/utils/time.js");

test("Frontend E2E: Draft → Submit + Evidence → Review → Return → Resubmit → Approve & Tracking", async () => {
  // 1. Login เป็นอาจารย์ (TEST_WIRAT)
  const teacher = startDevSession("TEST_WIRAT");
  assert.equal(teacher.roleKey, ROLE.TEACHER);

  // 2. Save Draft แล้วลบ Draft
  const draftPayload = buildClaimApiPayload({
    termId: 3,
    periodId: 2,
    sectionId: 3,
    status: 0,
    sessions: [{ date: "2026-10-05", hours: 2, minutes: 0 }],
    notes: "ร่าง E2E",
  });
  const createdDraft = await devMockRequest("/api/claims", { method: "POST", body: draftPayload });
  assert.equal(normalizeClaim(createdDraft.claim).status, STATUS.DRAFT);
  await devMockRequest("/api/claims", { method: "DELETE", body: { id: createdDraft.id } });

  // 3. Submit Claim จริง + Batch Register Evidence
  const submitPayload = buildClaimApiPayload({
    termId: 3,
    periodId: 2,
    sectionId: 3,
    status: 1,
    sessions: [{ date: "2026-10-06", hours: 3, minutes: 0 }],
    notes: "[TEST-V7] E2E Frontend",
  });
  const created = await devMockRequest("/api/claims", { method: "POST", body: submitPayload });
  const claimId = created.id;
  assert.equal(normalizeClaim(created.claim).status, STATUS.SUBMITTED);

  const regBatch = await devMockRequest(`/api/claims/${claimId}/evidence`, {
    method: "POST",
    body: {
      files: [
        {
          evidence_id: "11111111-1111-4111-8111-111111111111",
          object_key: `${teacher.cognitoSub}/${claimId}/111.pdf`,
          file_name: "signed-form.pdf",
          content_type: "application/pdf",
          file_size: 2048,
          evidence_type: "signed_form",
        },
      ],
    },
  });
  assert.equal(regBatch.results[0].ok, true);

  // 4. สลับเป็น REVIEWER → ตรวจสิทธิ์ปุ่ม + ส่งกลับแก้ไข (ต้องมีเหตุผล)
  const reviewer = startDevSession(ROLE.REVIEWER);
  const reviewList = await devMockRequest("/api/claims?scope=review");
  const target = reviewList.claims.map(normalizeClaim).find((c) => c.id === claimId);
  assert.ok(target);
  assert.deepEqual(
    getAllowedActions(target, reviewer).actions.map((a) => a.key).sort(),
    ["RETURN", "REVIEW_ESCALATE", "REVIEW_PASS"],
  );

  await assert.rejects(
    () =>
      devMockRequest(`/api/claims/${claimId}/actions`, {
        method: "POST",
        body: { action: "RETURN", comment: "" },
      }),
    (err) => err.status === 400,
  );

  const returned = await devMockRequest(`/api/claims/${claimId}/actions`, {
    method: "POST",
    body: { action: "RETURN", comment: "ขอให้แก้ชั่วโมง" },
  });
  assert.equal(normalizeClaim(returned.claim).status, STATUS.RETURNED);

  // 5. กลับเป็นอาจารย์ → Resubmit บนคำขอเดิม → สถานะกลับเป็น Submitted
  startDevSession("TEST_WIRAT");
  const resent = await devMockRequest(`/api/claims/${claimId}/resend`, {
    method: "POST",
    body: { ...submitPayload, hour: 4 },
  });
  assert.equal(normalizeClaim(resent.claim).status, STATUS.SUBMITTED);

  // 6. REVIEWER ตรวจผ่าน → APPROVER อนุมัติ
  startDevSession(ROLE.REVIEWER);
  const passed = await devMockRequest(`/api/claims/${claimId}/actions`, {
    method: "POST",
    body: { action: "REVIEW_PASS", comment: "ครบถ้วน" },
  });
  assert.equal(normalizeClaim(passed.claim).status, STATUS.REVIEWED);

  const approver = startDevSession(ROLE.APPROVER);
  assert.deepEqual(
    getAllowedActions(normalizeClaim(passed.claim), approver).actions.map((a) => a.key).sort(),
    ["APPROVE", "REJECT", "RETURN"],
  );
  const approved = await devMockRequest(`/api/claims/${claimId}/actions`, {
    method: "POST",
    body: { action: "APPROVE", comment: "อนุมัติ" },
  });
  assert.equal(normalizeClaim(approved.claim).status, STATUS.APPROVED);

  // 7. หลักฐานยังผูกกับคำขอ + Stepper + ประวัติครบทุกขั้น
  const ev = await devMockRequest(`/api/claims/${claimId}/evidence`);
  assert.equal(ev.count, 1);
  assert.equal(ev.evidence[0].file_name, "signed-form.pdf");

  const steps = getWorkflowSteps(STATUS.APPROVED);
  assert.deepEqual(
    steps.map((s) => s.state),
    ["done", "done", "done", "current"],
  );

  const hist = await devMockRequest(`/api/claims/${claimId}/history`);
  assert.deepEqual(
    hist.history.map((h) => h.action),
    ["APPROVE", "REVIEW_PASS", "RESUBMIT", "RETURN"],
  );

  endDevSession();
});

test("resolveEditSessionParts & normalizeClaim: คงชั่วโมงรวมหลายวัน, role, และ type_id ตอนเปิดแก้ไข", () => {
  // จำลองคำขอ 2 วัน (backend ส่ง date: [{date}, {date}] ไม่มีชั่วโมงรายวัน, hour: 3.5)
  const mapped = normalizeClaim({
    id: "claim-multi",
    status: 5,
    hour: 3.5,
    rate: 600,
    amount: 2100,
    type_id: 2,
    type_code: "TA",
    compensation_type: "ค่าตอบแทนผู้ช่วยสอน",
    claimant_role: "TA",
    date: [{ date: "2026-10-01" }, { date: "2026-10-02" }],
  });

  assert.equal(mapped.typeId, 2);
  assert.equal(mapped.claimantRole, "TA");
  assert.equal(mapped.compTypeName, "ค่าตอบแทนผู้ช่วยสอน");

  const editSessions = resolveEditSessionParts(mapped.sessions, mapped.hours);
  assert.equal(editSessions.length, 2);
  const totalMins = editSessions.reduce((sum, s) => sum + sessionMinutes(s), 0);
  assert.equal(totalMins, 210);
  assert.ok(editSessions.every((s) => sessionMinutes(s) > 0));

  // กรณีมีชั่วโมงรายวันอยู่แล้ว ต้องไม่เขียนทับ
  const preserved = resolveEditSessionParts(
    [
      { date: "2026-10-01", hours: 1, minutes: 0 },
      { date: "2026-10-02", hours: 2, minutes: 30 },
    ],
    3.5,
  );
  assert.deepEqual(preserved, [
    { date: "2026-10-01", hours: "1", minutes: "" },
    { date: "2026-10-02", hours: "2", minutes: "30" },
  ]);
});
