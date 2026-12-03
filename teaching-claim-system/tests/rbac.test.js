/*
 * V7-04 / V7-07 — ตารางสิทธิ์ตามบทบาท (RBAC) ฝั่งหน้าเว็บ
 * ยืนยันว่าแต่ละบทบาทเข้าหน้าได้/ไม่ได้ตามตารางในเอกสารโครงการ
 * และสิทธิ์ข้อมูลอ่อนไหว (เอกสาร, PII) ไม่หลุดไปบทบาทที่ไม่ควรเห็น
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  ROLE,
  PERMISSION as P,
  resolveRoles,
  can,
  canAccessView,
  canDecideClaims,
  getLandingView,
  maskBankAccount,
  maskEmail,
} from "../src/data/roles.js";
import {
  CLAIMANT_RESTRICTED_FIELDS,
  getEditableProfileFields,
  saveProfileEdits,
  applyProfileEdits,
  validateProfile,
} from "../src/data/profile.js";

const userOf = (...roles) => ({ roles, primaryRole: roles[0] });
const TEACHER = userOf(ROLE.TEACHER);
const TA = userOf(ROLE.TA);
const REVIEWER = userOf(ROLE.REVIEWER);
const APPROVER = userOf(ROLE.APPROVER);
const ADMIN = userOf(ROLE.ADMIN);
const NOBODY = userOf();

// หน้า -> บทบาทที่ต้องเข้าได้ (บทบาทอื่นต้องเข้าไม่ได้)
const VIEW_MATRIX = {
  dashboard: ["TEACHER", "TA"],
  myclaims: ["TEACHER", "TA"],
  create: ["TEACHER", "TA"],
  "claim-create": ["TEACHER", "TA"],
  assignments: ["TEACHER", "TA"],
  review: ["REVIEWER", "APPROVER", "ADMIN"],
  admin: ["REVIEWER", "APPROVER", "ADMIN"],
  report: ["APPROVER", "ADMIN"],
  auditlog: ["APPROVER", "ADMIN"],
  settings: ["ADMIN"],
};

const USERS = { TEACHER, TA, REVIEWER, APPROVER, ADMIN };

for (const [view, allowed] of Object.entries(VIEW_MATRIX)) {
  test(`หน้า ${view}: เข้าได้เฉพาะ ${allowed.join(", ")}`, () => {
    for (const [name, user] of Object.entries(USERS)) {
      assert.equal(canAccessView(user, view), allowed.includes(name), `${name} -> ${view}`);
    }
    assert.equal(canAccessView(NOBODY, view), false, `ไม่มีบทบาท -> ${view}`);
  });
}

test("Cognito groups ที่ไม่รู้จักไม่ได้สิทธิ์อะไร และบทบาทหลักเรียงตามลำดับความสำคัญ", () => {
  assert.deepEqual(resolveRoles(["HACKER", "root"]), { roles: [], primary: null });
  assert.equal(resolveRoles(["TA", "ADMIN"]).primary, ROLE.ADMIN);
  assert.equal(resolveRoles(["TEACHER", "REVIEWER"]).primary, ROLE.REVIEWER);
});

test("ผู้ดูแลระบบดูได้อย่างเดียว: ไม่ตัดสินคำขอ ไม่เห็นเอกสารแนบหรือข้อมูลส่วนบุคคล", () => {
  assert.equal(canDecideClaims(ADMIN), false);
  assert.equal(can(ADMIN, P.EVIDENCE_VIEW), false);
  assert.equal(can(ADMIN, P.PII_VIEW), false);
  assert.equal(can(ADMIN, P.CLAIM_CREATE), false);
  assert.equal(can(ADMIN, P.SETTINGS_MANAGE), true);
});

test("ผู้ตรวจสอบส่งกลับได้แต่อนุมัติไม่ได้ และไม่เห็นรายงาน/ประวัติทั้งระบบ", () => {
  assert.equal(can(REVIEWER, P.CLAIM_REVIEW), true);
  assert.equal(can(REVIEWER, P.CLAIM_APPROVE), false);
  assert.equal(can(REVIEWER, P.DATA_EXPORT), false);
  assert.equal(can(REVIEWER, P.AUDIT_VIEW_ALL), false);
});

test("ผู้ยื่นไม่เห็นคิวของคนอื่น ไม่ export ไม่ตั้งค่า", () => {
  for (const user of [TEACHER, TA]) {
    assert.equal(can(user, P.CLAIM_VIEW_ALL), false);
    assert.equal(can(user, P.DATA_EXPORT), false);
    assert.equal(can(user, P.SETTINGS_MANAGE), false);
    assert.equal(can(user, P.PII_VIEW), false);
  }
});

test("หน้าแรกหลังล็อกอินตามบทบาท", () => {
  assert.equal(getLandingView(TEACHER), "home");
  assert.equal(getLandingView(REVIEWER), "admin");
  assert.equal(getLandingView(APPROVER), "admin");
  assert.equal(getLandingView(ADMIN), "admin");
});

test("ข้อมูลการเงิน/ติดต่อถูกปิดบังก่อนแสดง", () => {
  assert.match(maskBankAccount("1234567890"), /7890$/);
  assert.doesNotMatch(maskBankAccount("1234567890"), /123456/);
  const email = maskEmail("somchai@example.com");
  assert.notEqual(email, "somchai@example.com");
});

test("อาจารย์และ TA แก้ไขข้อมูลส่วนตัวทางการและการเงินเองไม่ได้", () => {
  for (const user of [TEACHER, TA]) {
    const editable = getEditableProfileFields(user);
    assert.deepEqual(editable, ["name", "phone"]);
    for (const restricted of CLAIMANT_RESTRICTED_FIELDS) {
      assert.equal(editable.includes(restricted), false, restricted);
    }
  }
  assert.equal(getEditableProfileFields(ADMIN).includes("bankAccount"), true);

  const store = new Map();
  const prevStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  try {
    const taUser = {
      username: "ta01",
      roles: [ROLE.TA],
      primaryRole: ROLE.TA,
      name: "ผู้ช่วยสอน เดิม",
      staffId: "6509610001",
      faculty: "คณะวิทยาศาสตร์และเทคโนโลยี",
      department: "สาขาวิชาวิทยาการคอมพิวเตอร์",
      phone: "0811111111",
      bankName: "ธนาคารกรุงไทย",
      bankAccount: "1234567890",
    };
    const saved = saveProfileEdits(
      taUser.username,
      {
        name: "ผู้ช่วยสอน ใหม่",
        phone: "0899999999",
        staffId: "HACK999",
        faculty: "คณะอื่น",
        department: "สาขาอื่น",
        bankName: "ธนาคารอื่น",
        bankAccount: "9999999999",
      },
      taUser,
    );
    assert.deepEqual(Object.keys(saved), ["name", "phone"]);

    const merged = applyProfileEdits(taUser);
    assert.equal(merged.name, "ผู้ช่วยสอน ใหม่");
    assert.equal(merged.phone, "0899999999");
    assert.equal(merged.staffId, "6509610001");
    assert.equal(merged.bankAccount, "1234567890");

    const errs = validateProfile(
      { name: "ผู้ช่วยสอน ใหม่", phone: "0899999999", bankAccount: "bad" },
      taUser,
    );
    assert.deepEqual(errs, {});
  } finally {
    globalThis.localStorage = prevStorage;
  }
});
