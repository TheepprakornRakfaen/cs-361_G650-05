/*
 * V7-07 — การเปลี่ยนสถานะและปุ่มที่แต่ละบทบาทกดได้ (ฝั่งหน้าเว็บ)
 * backend ตรวจซ้ำอีกชั้น ส่วนนี้ยืนยันว่า UI ไม่โชว์ปุ่มเกินสิทธิ์
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

register("./helpers/resolve-extensionless.mjs", import.meta.url);

const { STATUS, normalizeStatus, getAllowedActions, EDITABLE_STATUSES, DELETABLE_STATUSES } =
  await import("../src/data/workflow.js");
const { ROLE } = await import("../src/data/roles.js");

const user = (role, sub = `sub-${role}`) => ({ roles: [role], cognitoSub: sub });
const claim = (status, ownerSub = "owner-1") => ({ status, ownerSub });
const keys = (result) => result.actions.map((a) => a.key);

test("แปลงรหัสสถานะจาก backend (0-6) ถูกต้อง และรหัสแปลกเป็น Unknown", () => {
  const expected = ["Draft", "Submitted", "Reviewed", "Approved", "Rejected", "Returned", "Paid"];
  expected.forEach((status, code) => assert.equal(normalizeStatus(code), status));
  assert.equal(normalizeStatus("2"), STATUS.REVIEWED);
  assert.equal(normalizeStatus(99), STATUS.UNKNOWN);
  assert.equal(normalizeStatus("pending_approval"), STATUS.REVIEWED);
});

test("รอตรวจ: ผู้ตรวจสอบตรวจผ่าน/ส่งกลับได้ ผู้อนุมัติยังทำไม่ได้", () => {
  assert.deepEqual(keys(getAllowedActions(claim(STATUS.SUBMITTED), user(ROLE.REVIEWER))).sort(),
    ["RETURN", "REVIEW_ESCALATE", "REVIEW_PASS"]);
  const approver = getAllowedActions(claim(STATUS.SUBMITTED), user(ROLE.APPROVER));
  assert.deepEqual(approver.actions, []);
  assert.ok(approver.blockedReason);
});

test("ตรวจแล้ว: ผู้อนุมัติอนุมัติ/ไม่อนุมัติ/ส่งกลับได้ ผู้ตรวจสอบทำไม่ได้", () => {
  assert.deepEqual(keys(getAllowedActions(claim(STATUS.REVIEWED), user(ROLE.APPROVER))).sort(),
    ["APPROVE", "REJECT", "RETURN"]);
  assert.deepEqual(getAllowedActions(claim(STATUS.REVIEWED), user(ROLE.REVIEWER)).actions, []);
});

test("ผู้ดูแลระบบไม่มีปุ่มตัดสินคำขอ และมีข้อความบอกเหตุผล", () => {
  for (const status of [STATUS.SUBMITTED, STATUS.REVIEWED]) {
    const result = getAllowedActions(claim(status), user(ROLE.ADMIN));
    assert.deepEqual(result.actions, []);
    assert.match(result.blockedReason, /ดูข้อมูลได้อย่างเดียว/);
  }
});

test("ห้ามตรวจหรืออนุมัติคำขอของตัวเอง", () => {
  const me = user(ROLE.APPROVER, "owner-1");
  const result = getAllowedActions(claim(STATUS.REVIEWED, "owner-1"), me);
  assert.deepEqual(result.actions, []);
  assert.match(result.blockedReason, /เจ้าของคำขอ/);
});

test("ผู้ยื่นไม่มีปุ่มตัดสินคำขอ", () => {
  for (const role of [ROLE.TEACHER, ROLE.TA]) {
    assert.deepEqual(getAllowedActions(claim(STATUS.SUBMITTED), user(role)).actions, []);
  }
});

test("สถานะสิ้นสุดไม่มีปุ่มให้กดอีก", () => {
  for (const status of [STATUS.DRAFT, STATUS.APPROVED, STATUS.PAID, STATUS.REJECTED, STATUS.RETURNED]) {
    assert.deepEqual(getAllowedActions(claim(status), user(ROLE.APPROVER)).actions, [], status);
  }
});

test("แก้ไขได้เฉพาะร่าง/ส่งคืน ลบได้เฉพาะร่าง", () => {
  assert.deepEqual([...EDITABLE_STATUSES].sort(), [STATUS.DRAFT, STATUS.RETURNED].sort());
  assert.deepEqual(DELETABLE_STATUSES, [STATUS.DRAFT]);
});
