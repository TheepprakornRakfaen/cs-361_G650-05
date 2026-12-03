#!/usr/bin/env node
/*
 * V7-05 Reliability & Availability Verification — ทดสอบ API จริงแบบอัตโนมัติ
 *
 * ส่วน A (ไม่ต้องล็อกอิน, ปลอดภัยต่อข้อมูล):
 *   - CORS Preflight (OPTIONS) ของ route สำคัญ -> 200/204 + มี CORS header
 *   - GatewayResponses 401/403 (token หมดอายุ/ปลอม) -> 401 พร้อม Access-Control-Allow-Origin
 *     (กันเบราว์เซอร์มองเป็น CORS error แล้วจัดการเซสชันหมดอายุไม่ได้)
 *   - Route ที่ไม่มีอยู่จริง -> 401/403/404 (ไม่ 500)
 *   - ยิงพร้อมกัน 10 request -> ตอบสม่ำเสมอ ไม่มี 5xx/network drop
 *
 * ส่วน B (ต้องมี ID token ของบทบาทผ่าน env, ปลอดภัยต่อข้อมูล):
 *   - ทดสอบ malformed JSON -> 400
 *   - ทดสอบ invalid UUID / non-existent claim -> 400 / 404
 *   - ทดสอบ batch-actions ที่มี claimId ซ้ำใน request เดียว -> 400
 *   - ทดสอบ action/query ไม่ถูกต้อง -> 400
 *
 * ใช้:
 *   node qa/reliability/api-reliability-check.mjs --out qa/reliability/results-live.md
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";

const API = (
  process.env.API_URL ||
  "https://l355hrjxp9.execute-api.us-east-1.amazonaws.com/v2"
).replace(/\/$/, "");
const outIdx = process.argv.indexOf("--out");
const OUT = outIdx > -1 ? process.argv[outIdx + 1] : null;

const FAKE_ID = randomUUID();
const EXPIRED_JWT =
  "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9." +
  Buffer.from(JSON.stringify({ sub: FAKE_ID, exp: 1000000000 })).toString("base64url") +
  ".invalidsig";

async function call(method, path, { body, token, rawBody, timeoutMs = 15000 } = {}) {
  const headers = {};
  if (body !== undefined || rawBody !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (token) headers.Authorization = token;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const res = await fetch(API + path, {
      method,
      headers,
      signal: controller.signal,
      body:
        rawBody !== undefined
          ? rawBody
          : body !== undefined && method !== "GET" && method !== "OPTIONS"
            ? JSON.stringify(body)
            : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return {
      status: res.status,
      ms: Date.now() - started,
      cors: res.headers.get("access-control-allow-origin") || "",
      message: json?.message || "",
    };
  } catch (error) {
    return {
      status: 0,
      ms: Date.now() - started,
      cors: "",
      message: error.message,
    };
  } finally {
    clearTimeout(timer);
  }
}

const rows = [];
let failed = 0;

function record(group, name, method, path, expected, got, checkExtra = () => true) {
  const statusOk = expected.includes(got.status);
  const extraOk = checkExtra(got);
  const pass = statusOk && extraOk;
  if (!pass) failed += 1;
  rows.push({
    group,
    name,
    method,
    path: path.replace(FAKE_ID, "{random-id}"),
    expected: expected.join("/"),
    got: got.status,
    cors: got.cors || "-",
    pass,
    ms: got.ms,
    note: got.message || "",
  });
  console.log(
    `${pass ? "PASS" : "FAIL"}  [${group}] ${name}  ${method} ${path} -> ${got.status} (cors=${got.cors || "-"}, ${got.ms}ms)`,
  );
}

// ---------- ส่วน A: ทดสอบความเสถียร + Error GatewayResponses + Concurrency ----------
for (const path of ["/api/claims", "/api/term", "/api/audit-logs", "/api/admin/users"]) {
  record(
    "A",
    "CORS Preflight",
    "OPTIONS",
    path,
    [200, 204],
    await call("OPTIONS", path),
    (g) => Boolean(g.cors),
  );
}

for (const [method, path, body] of [
  ["GET", "/api/claims?scope=mine"],
  ["POST", "/api/claims", {}],
  ["POST", `/api/claims/${FAKE_ID}/actions`, { action: "APPROVE" }],
  ["GET", `/api/claims/${FAKE_ID}/evidence`],
  ["GET", "/api/term"],
]) {
  record(
    "A",
    "401 พร้อม CORS header",
    method,
    path,
    [401],
    await call(method, path, { body, token: EXPIRED_JWT }),
    (g) => Boolean(g.cors),
  );
}

record(
  "A",
  "Route ที่ไม่มีอยู่จริงไม่ 500",
  "GET",
  "/api/non-existent-reliability-probe",
  [401, 403, 404],
  await call("GET", "/api/non-existent-reliability-probe"),
);

// Burst concurrency: 10 requests พร้อมกัน
const burstStarted = Date.now();
const burstResults = await Promise.all(
  Array.from({ length: 10 }, () =>
    call("GET", "/api/claims?scope=mine", { token: EXPIRED_JWT }),
  ),
);
const burstElapsed = Date.now() - burstStarted;
const burstAll401 = burstResults.every((r) => r.status === 401 && Boolean(r.cors));
const avgMs = Math.round(burstResults.reduce((s, r) => s + r.ms, 0) / burstResults.length);
if (!burstAll401) failed += 1;
rows.push({
  group: "A",
  name: "Concurrent burst x10",
  method: "GET",
  path: "/api/claims?scope=mine",
  expected: "10x401",
  got: `${burstResults.filter((r) => r.status === 401).length}/10`,
  cors: burstResults.every((r) => Boolean(r.cors)) ? "*" : "partial",
  pass: burstAll401,
  ms: burstElapsed,
  note: `avg=${avgMs}ms`,
});
console.log(
  `${burstAll401 ? "PASS" : "FAIL"}  [A] Concurrent burst x10 -> ${burstResults.filter((r) => r.status === 401).length}/10 (total ${burstElapsed}ms, avg ${avgMs}ms)`,
);

// ---------- ส่วน B: ทดสอบ Error Handling ด้วย token จริง (ถ้ามีใน env) ----------
const T = {
  TEACHER: process.env.TOKEN_TEACHER,
  REVIEWER: process.env.TOKEN_REVIEWER,
  APPROVER: process.env.TOKEN_APPROVER,
  ADMIN: process.env.TOKEN_ADMIN,
};

const authCases = [
  ["TEACHER", "Malformed JSON body → 400", "POST", "/api/claims", { rawBody: "{bad-json" }, [400]],
  ["TEACHER", "Invalid UUID history → 400", "GET", "/api/claims/not-a-uuid/history", {}, [400]],
  ["TEACHER", "Invalid UUID evidence → 400", "GET", "/api/claims/not-a-uuid/evidence", {}, [400]],
  ["TEACHER", "คำขอไม่มีอยู่จริง history → 404", "GET", `/api/claims/${FAKE_ID}/history`, {}, [404]],
  ["TEACHER", "คำขอไม่มีอยู่จริง delete → 404", "DELETE", "/api/claims", { body: { id: FAKE_ID } }, [404]],
  ["TEACHER", "Query param ผิด → 400", "GET", "/api/claims?bad_param=1", {}, [400]],
  ["REVIEWER", "Batch actions มี claimId ซ้ำ → 400", "POST", "/api/claims/batch-actions", { body: { action: "REVIEW_PASS", claimIds: [FAKE_ID, FAKE_ID] } }, [400]],
  ["APPROVER", "REJECT ไม่มีเหตุผล → 400", "POST", `/api/claims/${FAKE_ID}/actions`, { body: { action: "REJECT", comment: "" } }, [400]],
  ["APPROVER", "Action ไม่ถูกต้อง → 400", "POST", `/api/claims/${FAKE_ID}/actions`, { body: { action: "UNKNOWN_ACTION" } }, [400]],
];

for (const [role, name, method, path, opts, expected] of authCases) {
  if (!T[role]) continue;
  record("B", `${role}: ${name}`, method, path, expected, await call(method, path, { ...opts, token: T[role] }));
}

const skipped = Object.entries(T).filter(([, v]) => !v).map(([k]) => k);
const passCount = rows.filter((r) => r.pass).length;
console.log(
  `\nผลรวม: ผ่าน ${passCount}/${rows.length}${skipped.length ? `  (ข้ามส่วน B ของบทบาทที่ไม่ได้ใส่ token: ${skipped.join(", ")})` : ""}`,
);

if (OUT) {
  const now = new Date().toISOString();
  const md = [
    `# ผลทดสอบ API Reliability (V7-05)`,
    ``,
    `- เวลา: ${now}`,
    `- API: \`${API}\``,
    `- ผ่าน ${passCount}/${rows.length}${skipped.length ? ` · ข้ามส่วน B (ไม่มี token): ${skipped.join(", ")}` : ""}`,
    ``,
    `| ส่วน | เคส | Request | คาด | ได้ | CORS | ผล | ms | หมายเหตุ |`,
    `|---|---|---|---|---|---|---|---|---|`,
    ...rows.map(
      (r) =>
        `| ${r.group} | ${r.name} | \`${r.method} ${r.path}\` | ${r.expected} | ${r.got} | ${r.cors} | ${r.pass ? "✅" : "❌"} | ${r.ms} | ${r.note} |`,
    ),
    ``,
  ].join("\n");
  writeFileSync(OUT, md);
  console.log(`บันทึกผลที่ ${OUT}`);
}

process.exit(failed ? 1 : 0);
