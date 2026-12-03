#!/usr/bin/env node
/*
 * V7-04 Security & Access Control — ทดสอบ API จริงแบบอัตโนมัติ
 *
 * ส่วน A (ไม่ต้องล็อกอิน): ยิงทุก endpoint โดยไม่มี token และด้วย token ปลอม
 *         ต้องได้ 401/403 ทุกตัว
 * ส่วน B (ต้องมี token): ทดสอบสิทธิ์ตามบทบาท ใส่ ID token ของแต่ละบทบาทผ่าน env
 *         ข้ามบทบาทที่ไม่ได้ใส่ token
 *
 * ปลอดภัยต่อข้อมูล: คำขอแบบเขียน (POST/PUT/DELETE) ใช้ claim id สุ่มที่ไม่มีอยู่จริง
 * ถ้าระบบปฏิเสธถูกต้องจะได้ 403 ถ้าหลุดสิทธิ์จะได้ 404 (ไม่มีข้อมูลถูกแก้)
 *
 * ใช้:
 *   node qa/security/api-security-check.mjs
 *   API_URL=https://xxx.execute-api.us-east-1.amazonaws.com/deploy \
 *   TOKEN_TEACHER=eyJ... TOKEN_TA=... TOKEN_REVIEWER=... TOKEN_APPROVER=... TOKEN_ADMIN=... \
 *   OTHER_CLAIM_ID=<claim id ของคนอื่นที่ไม่ใช่ TEACHER/TA ข้างบน> \
 *   node qa/security/api-security-check.mjs --out qa/security/results.md
 *
 * หา ID token: ล็อกอินบนเว็บ > DevTools > Application > Local Storage
 *   คีย์ที่ลงท้ายด้วย .idToken (CognitoIdentityServiceProvider....idToken)
 * ห้าม commit token ลง git
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

const API = (process.env.API_URL || "https://l355hrjxp9.execute-api.us-east-1.amazonaws.com/deploy").replace(/\/$/, "");
const outIdx = process.argv.indexOf("--out");
const OUT = outIdx > -1 ? process.argv[outIdx + 1] : null;

const FAKE_ID = randomUUID();
const FAKE_JWT =
  "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9." +
  Buffer.from(JSON.stringify({ sub: FAKE_ID, "cognito:groups": ["ADMIN"], exp: 9999999999 })).toString("base64url") +
  ".invalidsignature";

const ENDPOINTS = [
  ["GET", "/api/auth/me"],
  ["GET", "/api/claims?scope=mine"],
  ["GET", "/api/claims?scope=review"],
  ["GET", "/api/claims?scope=report"],
  ["POST", "/api/claims", {}],
  ["DELETE", "/api/claims", { id: FAKE_ID }],
  ["GET", `/api/claims/${FAKE_ID}/history`],
  ["GET", `/api/claims/${FAKE_ID}/evidence`],
  ["POST", `/api/claims/${FAKE_ID}/actions`, { action: "APPROVE" }],
  ["POST", "/api/claims/batch-actions", { claimIds: [FAKE_ID] }],
  ["POST", `/api/claims/${FAKE_ID}/resend`, {}],
  ["GET", "/api/audit-logs"],
  ["GET", "/api/term"],
  ["GET", "/api/period"],
  ["GET", "/api/courses"],
  ["GET", "/api/compensation-types"],
  ["GET", "/api/admin/users"],
  ["POST", "/api/admin/users", { email: "probe@example.com" }],
  ["GET", "/api/admin/section-staff"],
  ["POST", "/api/admin/sections", {}],
];

async function call(method, path, body, token) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = token;
  const started = Date.now();
  try {
    const res = await fetch(API + path, {
      method,
      headers,
      body: body && method !== "GET" ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, ms: Date.now() - started };
  } catch (error) {
    return { status: 0, ms: Date.now() - started, error: error.message };
  }
}

const rows = [];
let failed = 0;

function record(group, name, method, path, expected, got) {
  const pass = expected.includes(got.status);
  if (!pass) failed += 1;
  rows.push({ group, name, method, path, expected: expected.join("/"), got: got.status, pass, ms: got.ms });
  console.log(`${pass ? "PASS" : "FAIL"}  [${group}] ${name}  ${method} ${path}  -> ${got.status} (คาด ${expected.join("/")})`);
}

// ---------- ส่วน A: ไม่มีสิทธิ์เลย ----------
for (const [method, path, body] of ENDPOINTS) {
  record("A", "ไม่มี token", method, path, [401, 403], await call(method, path, body));
  record("A", "token ปลอม", method, path, [401, 403], await call(method, path, body, FAKE_JWT));
}

// ---------- ส่วน B: ตามบทบาท ----------
const T = {
  TEACHER: process.env.TOKEN_TEACHER,
  TA: process.env.TOKEN_TA,
  REVIEWER: process.env.TOKEN_REVIEWER,
  APPROVER: process.env.TOKEN_APPROVER,
  ADMIN: process.env.TOKEN_ADMIN,
};
const OTHER = process.env.OTHER_CLAIM_ID;

/*
 * [บทบาท, ชื่อเคส, method, path, body, สถานะที่ยอมรับ]
 * 200 = ต้องเข้าได้ / 403 = ต้องโดนปฏิเสธ
 * 404 กับคำขอของคนอื่น = ระบบตอบเหมือนไม่มีข้อมูล (ไม่บอกว่ามีอยู่) ถือว่าผ่าน
 */
const CASES = [
  // ผู้ยื่น
  ["TEACHER", "ดูคำขอตัวเองได้", "GET", "/api/claims?scope=mine", null, [200]],
  ["TEACHER", "ห้ามดูคิวตรวจสอบ", "GET", "/api/claims?scope=review", null, [403]],
  ["TEACHER", "ห้ามดูรายงานรวม", "GET", "/api/claims?scope=report", null, [403]],
  ["TEACHER", "ห้ามดู audit log ทั้งระบบ", "GET", "/api/audit-logs", null, [403]],
  ["TEACHER", "ห้ามเข้า admin", "GET", "/api/admin/users", null, [403]],
  ["TEACHER", "ห้ามอนุมัติ", "POST", `/api/claims/${FAKE_ID}/actions`, { action: "APPROVE" }, [403]],
  ["TEACHER", "ห้ามตรวจผ่านแบบกลุ่ม", "POST", "/api/claims/batch-actions", { claimIds: [FAKE_ID] }, [403]],
  ["TA", "ดูคำขอตัวเองได้", "GET", "/api/claims?scope=mine", null, [200]],
  ["TA", "ห้ามดูคิวตรวจสอบ", "GET", "/api/claims?scope=review", null, [403]],
  ["TA", "ห้ามเข้า admin", "GET", "/api/admin/users", null, [403]],
  ["TA", "ห้ามส่งกลับคำขอ", "POST", `/api/claims/${FAKE_ID}/actions`, { action: "RETURN", comment: "x" }, [403]],
  // ผู้ตรวจสอบ
  ["REVIEWER", "ดูคิวตรวจสอบได้", "GET", "/api/claims?scope=review", null, [200]],
  ["REVIEWER", "ห้ามดูรายงานรวม", "GET", "/api/claims?scope=report", null, [403]],
  ["REVIEWER", "ห้ามดู audit log ทั้งระบบ", "GET", "/api/audit-logs", null, [403]],
  ["REVIEWER", "ห้ามอนุมัติ", "POST", `/api/claims/${FAKE_ID}/actions`, { action: "APPROVE" }, [403]],
  ["REVIEWER", "ห้ามไม่อนุมัติ", "POST", `/api/claims/${FAKE_ID}/actions`, { action: "REJECT", comment: "x" }, [403]],
  ["REVIEWER", "ห้ามเข้า admin", "GET", "/api/admin/users", null, [403]],
  ["REVIEWER", "ห้ามสร้างคำขอ", "POST", "/api/claims", {}, [403]],
  // ผู้อนุมัติ
  ["APPROVER", "ดูคิวได้", "GET", "/api/claims?scope=review", null, [200]],
  ["APPROVER", "ดูรายงานได้", "GET", "/api/claims?scope=report", null, [200]],
  ["APPROVER", "ดู audit log ได้", "GET", "/api/audit-logs", null, [200]],
  ["APPROVER", "ห้ามตรวจผ่านแทนผู้ตรวจ", "POST", `/api/claims/${FAKE_ID}/actions`, { action: "REVIEW_PASS" }, [403]],
  ["APPROVER", "ห้ามเข้า admin", "GET", "/api/admin/users", null, [403]],
  // ผู้ดูแลระบบ
  ["ADMIN", "ดูผู้ใช้ได้", "GET", "/api/admin/users", null, [200]],
  ["ADMIN", "ดูรายงานได้", "GET", "/api/claims?scope=report", null, [200]],
  ["ADMIN", "ดู audit log ได้", "GET", "/api/audit-logs", null, [200]],
  ["ADMIN", "ห้ามอนุมัติ", "POST", `/api/claims/${FAKE_ID}/actions`, { action: "APPROVE" }, [403]],
  ["ADMIN", "ห้ามตรวจผ่าน", "POST", `/api/claims/${FAKE_ID}/actions`, { action: "REVIEW_PASS" }, [403]],
  ["ADMIN", "ห้ามสร้างคำขอ", "POST", "/api/claims", {}, [403]],
];

if (OTHER) {
  CASES.push(
    ["TEACHER", "ห้ามดูประวัติคำขอของคนอื่น", "GET", `/api/claims/${OTHER}/history`, null, [403, 404]],
    ["TEACHER", "ห้ามดูหลักฐานของคนอื่น", "GET", `/api/claims/${OTHER}/evidence`, null, [403, 404]],
    ["TA", "ห้ามดูประวัติคำขอของคนอื่น", "GET", `/api/claims/${OTHER}/history`, null, [403, 404]],
    ["TA", "ห้ามดูหลักฐานของคนอื่น", "GET", `/api/claims/${OTHER}/evidence`, null, [403, 404]],
    ["TA", "ห้ามลบคำขอของคนอื่น", "DELETE", "/api/claims", { id: OTHER }, [403, 404]],
    // ตามตารางสิทธิ์ในระบบ ผู้ดูแลระบบไม่ควรเห็นเอกสารแนบ (segregation of duties)
    ["ADMIN", "ไม่ควรเปิดหลักฐานของผู้ยื่น", "GET", `/api/claims/${OTHER}/evidence`, null, [403, 404]],
  );
}

for (const [role, name, method, path, body, expected] of CASES) {
  if (!T[role]) continue;
  record("B", `${role}: ${name}`, method, path, expected, await call(method, path, body, T[role]));
}

const skipped = Object.entries(T).filter(([, v]) => !v).map(([k]) => k);
const passCount = rows.filter((r) => r.pass).length;
console.log(`\nผลรวม: ผ่าน ${passCount}/${rows.length}${skipped.length ? `  (ข้ามบทบาทที่ไม่มี token: ${skipped.join(", ")})` : ""}`);

if (OUT) {
  const now = new Date().toISOString();
  const md = [
    `# ผลทดสอบ API Security (V7-04)`,
    ``,
    `- เวลา: ${now}`,
    `- API: \`${API}\``,
    `- ผ่าน ${passCount}/${rows.length}${skipped.length ? ` · ข้ามบทบาท: ${skipped.join(", ")}` : ""}`,
    ``,
    `| ส่วน | เคส | Request | คาด | ได้ | ผล | ms |`,
    `|---|---|---|---|---|---|---|`,
    ...rows.map((r) => `| ${r.group} | ${r.name} | \`${r.method} ${r.path.replace(FAKE_ID, "{random-id}")}\` | ${r.expected} | ${r.got} | ${r.pass ? "✅" : "❌"} | ${r.ms} |`),
    ``,
  ].join("\n");
  writeFileSync(OUT, md);
  console.log(`บันทึกผลที่ ${OUT}`);
}

process.exit(failed ? 1 : 0);
