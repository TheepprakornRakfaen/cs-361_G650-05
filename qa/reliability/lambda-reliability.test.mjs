/*
 * V7-05 — Reliability & Availability Verification (Backend Lambdas)
 * ทดสอบ Lambda handler ทั้ง 7 ตัวภายใต้สถานการณ์:
 *   1. DB Connection Failure / Timeout (ECONNREFUSED, ETIMEDOUT, pool idle error)
 *   2. Mid-transaction Failure + ROLLBACK + client.release() + ไม่ทำให้ข้อมูลเพี้ยน
 *   3. Request ซ้ำ / Concurrency / Idempotency (วันสอนซ้ำ, resend ซ้ำ, approve ซ้ำ, auto-pay ซ้ำ, evidence ซ้ำ)
 *   4. Service Failure (S3 / Cognito) + Compensating Rollback (ลบ user ใน Cognito เมื่อกำหนด group ล้มเหลว)
 *   5. Malformed Input & Error Response (ไม่ส่ง stack trace/DATABASE_URL กลับผู้ใช้)
 *   6. Logging สำหรับ Error สำคัญ (ตรวจ console.error ที่เขียนลง CloudWatch)
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

// ตั้ง ENV ก่อนโหลด Lambda modules (EVIDENCE_BUCKET, COGNITO_USER_POOL_ID อ่านตอน top-level)
process.env.DATABASE_URL = "postgres://fake_user:super_secret_pw@db.internal:5432/claims";
process.env.EVIDENCE_BUCKET = "cs361-evidence-test";
process.env.COGNITO_USER_POOL_ID = "us-east-1_TestPool";

const txLog = [];
let releasedCount = 0;
let activeMocks = {};

function resetMocks(overrides = {}) {
  txLog.length = 0;
  releasedCount = 0;
  activeMocks = {
    onQuery: async () => ({ rows: [], rowCount: 0 }),
    onConnect: async () => ({
      async query(sql, params) {
        const upper = String(sql).trim().toUpperCase();
        if (upper === "BEGIN" || upper === "COMMIT" || upper === "ROLLBACK") {
          txLog.push(upper);
          return { rows: [], rowCount: 0 };
        }
        return activeMocks.onQuery(sql, params, true);
      },
      release() {
        releasedCount += 1;
      },
    }),
    onS3Send: async () => ({ ContentLength: 100, ContentType: "application/pdf" }),
    onGetSignedUrl: async (cmd) => `https://s3.signed.test/${cmd.input.Key}`,
    onCognitoSend: async () => ({}),
    ...overrides,
  };
}

globalThis.__lambdaMocks = {
  pools: [],
  onQuery: (...args) => activeMocks.onQuery(...args),
  onConnect: (...args) => activeMocks.onConnect(...args),
  onS3Send: (...args) => activeMocks.onS3Send(...args),
  onGetSignedUrl: (...args) => activeMocks.onGetSignedUrl(...args),
  onCognitoSend: (...args) => activeMocks.onCognitoSend(...args),
};

register("./lambda-mock-loader.mjs", import.meta.url);

const claimUserMod = await import("../../backend/lambda/functions/ClaimUserRequest/index.mjs");
const workflowMod = await import("../../backend/lambda/functions/ClaimWorkflowAPI/index.mjs");
const evidenceApiMod = await import("../../backend/lambda/functions/ClaimEvidenceAPI/index.mjs");
const presignMod = await import("../../backend/lambda/functions/ClaimEvidencePresign/index.mjs");
const lookupMod = await import("../../backend/lambda/functions/ClaimsPeriodTermCourses/index.mjs");
const crudUserMod = await import("../../backend/lambda/functions/ClaimCRUDUser/index.mjs");
const adminMod = await import("../../backend/lambda/functions/ClaimAdminMasterData/index.mjs");

const SUB_TEACHER = "11111111-1111-4111-8111-111111111111";
const SUB_REVIEWER = "22222222-2222-4222-8222-222222222222";
const SUB_APPROVER = "33333333-3333-4333-8333-333333333333";
const SUB_ADMIN = "44444444-4444-4444-8444-444444444444";
const CLAIM_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CLAIM_ID_2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EVIDENCE_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function makeEvent({ method = "GET", resource = "", pathParameters = {}, queryStringParameters = null, body = null, sub = SUB_TEACHER, groups = ["TEACHER"] } = {}) {
  return {
    httpMethod: method,
    resource,
    path: resource,
    pathParameters,
    queryStringParameters,
    body: body === null ? null : typeof body === "string" ? body : JSON.stringify(body),
    requestContext: sub ? { authorizer: { claims: { sub, "cognito:groups": groups, email: "user@example.com", email_verified: "true", name: "Test User" } } } : {},
  };
}

async function captureLogs(fn) {
  const errors = [];
  const infos = [];
  const origErr = console.error;
  const origInfo = console.info;
  console.error = (...args) => errors.push(args.map(String).join(" "));
  console.info = (...args) => infos.push(args.map(String).join(" "));
  try {
    const result = await fn();
    return { result, errors, infos };
  } finally {
    console.error = origErr;
    console.info = origInfo;
  }
}

// ---------- 1. DB Connection Failure / Timeout & Pool Error ----------
test("DB connection error / timeout → ตอบ 500, ไม่หลุด DATABASE_URL, และเขียน log", async () => {
  const dbErr = Object.assign(new Error("connect ETIMEDOUT 10.0.1.5:5432"), { code: "ETIMEDOUT" });
  resetMocks({
    onQuery: async () => { throw dbErr; },
    onConnect: async () => { throw dbErr; },
  });

  const checks = [
    [lookupMod.handler, makeEvent({ method: "GET", resource: "/api/term" })],
    [claimUserMod.handler, makeEvent({ method: "GET", resource: "/api/claims" })],
    [workflowMod.handler, makeEvent({ method: "GET", resource: "/api/audit-logs", sub: SUB_APPROVER, groups: ["APPROVER"] })],
    [crudUserMod.handler, makeEvent({ method: "POST", resource: "/api/auth/me" })],
  ];

  for (const [handler, event] of checks) {
    const { result, errors } = await captureLogs(() => handler(event));
    assert.equal(result.statusCode, 500);
    assert.doesNotMatch(result.body, /super_secret_pw|db\.internal|ETIMEDOUT/i);
    assert.ok(errors.length >= 1, "ต้องมี error log ใน CloudWatch");
  }
});

test("pg Pool idle client error → ถูกจับด้วย pool.on('error') ไม่ทำให้ Lambda crash", async () => {
  assert.ok(globalThis.__lambdaMocks.pools.length >= 7);
  const { errors } = await captureLogs(async () => {
    for (const pool of globalThis.__lambdaMocks.pools) {
      pool.emitError(new Error("Connection terminated unexpectedly"));
    }
  });
  assert.equal(errors.length, globalThis.__lambdaMocks.pools.length);
  assert.match(errors[0], /pg pool idle client error:/);
});

// ---------- 2. Mid-Transaction Failure & Rollback Integrity ----------
test("ClaimUserRequest createClaim: audit_log พังกลาง transaction → ROLLBACK, release client, ตอบ 500", async () => {
  resetMocks({
    onQuery: async (sql, _params, inTx) => {
      if (!inTx) {
        // validateClaim query
        return {
          rows: [{
            section_term: 1,
            period_term: 1,
            period_open: true,
            staff_role: "INSTRUCTOR",
            section_in_period: true,
            remaining_hour: 10,
            date_in_term: true,
            type_id: 1,
            dup_dates: null,
          }],
        };
      }
      if (sql.includes("WITH new_claim")) {
        return { rows: [{ id: CLAIM_ID, status: 1, submitted_at: "2026-12-03", created_at: "2026-12-03" }] };
      }
      if (sql.includes("UPDATE section_staff")) {
        return { rowCount: 1 };
      }
      if (sql.includes("INSERT INTO audit_log")) {
        throw Object.assign(new Error("audit_log disk full"), { code: "53100" });
      }
      return { rows: [], rowCount: 0 };
    },
  });

  const event = makeEvent({
    method: "POST",
    resource: "/api/claims",
    body: { academic_term: 1, period_id: 1, section_id: 1, status: 1, hour: 2, date: ["2026-09-01"] },
  });

  const { result, errors } = await captureLogs(() => claimUserMod.handler(event));
  assert.equal(result.statusCode, 500);
  assert.deepEqual(txLog, ["BEGIN", "ROLLBACK"]);
  assert.equal(releasedCount, 1);
  assert.ok(errors.some((e) => e.includes("53100")));
});

test("ClaimUserRequest createClaim: โควตาชั่วโมงไม่พอตอน reserveHours → ROLLBACK และตอบ 400", async () => {
  resetMocks({
    onQuery: async (sql, _params, inTx) => {
      if (!inTx) {
        return {
          rows: [{
            section_term: 1,
            period_term: 1,
            period_open: true,
            staff_role: "INSTRUCTOR",
            section_in_period: true,
            remaining_hour: 5,
            date_in_term: true,
            type_id: 1,
            dup_dates: null,
          }],
        };
      }
      if (sql.includes("WITH new_claim")) {
        return { rows: [{ id: CLAIM_ID, status: 1, submitted_at: "2026-12-03", created_at: "2026-12-03" }] };
      }
      if (sql.includes("UPDATE section_staff")) {
        return { rowCount: 0 }; // race condition: โควตาถูกจองตัดหน้า
      }
      return { rows: [], rowCount: 0 };
    },
  });

  const event = makeEvent({
    method: "POST",
    resource: "/api/claims",
    body: { academic_term: 1, period_id: 1, section_id: 1, status: 1, hour: 3, date: ["2026-09-01"] },
  });

  const res = await claimUserMod.handler(event);
  assert.equal(res.statusCode, 400);
  assert.match(JSON.parse(res.body).message, /ชั่วโมงเกิน/);
  assert.deepEqual(txLog, ["BEGIN", "ROLLBACK"]);
  assert.equal(releasedCount, 1);
});

test("ClaimWorkflowAPI handleClaimAction: พังกลาง transaction → ROLLBACK, release client, ตอบ 500", async () => {
  resetMocks({
    onQuery: async (sql) => {
      if (sql.includes("FOR UPDATE OF c")) {
        return { rows: [{ id: CLAIM_ID, claimant_id: SUB_TEACHER, status: 2, section_id: 1, hour: 3 }] };
      }
      if (sql.includes("UPDATE claim")) {
        return { rows: [{ id: CLAIM_ID, status: 3 }] };
      }
      if (sql.includes("INSERT INTO audit_log")) {
        throw Object.assign(new Error("deadlock detected"), { code: "40P01" });
      }
      return { rows: [], rowCount: 0 };
    },
  });

  const event = makeEvent({
    method: "POST",
    resource: "/api/claims/{id}/actions",
    pathParameters: { id: CLAIM_ID },
    sub: SUB_APPROVER,
    groups: ["APPROVER"],
    body: { action: "APPROVE" },
  });

  const { result, errors } = await captureLogs(() => workflowMod.handler(event));
  assert.equal(result.statusCode, 500);
  assert.deepEqual(txLog, ["BEGIN", "ROLLBACK"]);
  assert.equal(releasedCount, 1);
  assert.ok(errors.some((e) => e.includes("40P01")));
});

test("ClaimWorkflowAPI batchReviewPass: ใบที่ 2 ไม่ผ่านสถานะ → ROLLBACK ทั้งกลุ่ม (all-or-nothing)", async () => {
  resetMocks({
    onQuery: async (sql, params) => {
      if (sql.includes("FOR UPDATE")) {
        const id = params[0];
        return {
          rows: [{
            id,
            claimant_id: SUB_TEACHER,
            status: id === CLAIM_ID ? 1 : 2, // ใบที่ 2 ไม่ใช่สถานะ 1
          }],
        };
      }
      if (sql.includes("UPDATE claim")) {
        return { rows: [{ id: params[0], status: 2 }] };
      }
      if (sql.includes("SELECT name")) {
        return { rows: [{ name: "Reviewer" }] };
      }
      return { rows: [], rowCount: 1 };
    },
  });

  const event = makeEvent({
    method: "POST",
    resource: "/api/claims/batch-actions",
    sub: SUB_REVIEWER,
    groups: ["REVIEWER"],
    body: { action: "REVIEW_PASS", claimIds: [CLAIM_ID, CLAIM_ID_2] },
  });

  const { result, errors } = await captureLogs(() => workflowMod.handler(event));
  assert.equal(result.statusCode, 400);
  assert.deepEqual(txLog, ["BEGIN", "ROLLBACK"]);
  assert.equal(releasedCount, 1);
  assert.ok(errors.some((e) => e.includes("Batch review error:")));
});

// ---------- 3. Duplicate Requests & Idempotency ----------
test("Request ซ้ำ: วันสอนซ้ำ (createClaim) / resend ซ้ำ / approve ซ้ำ / auto-pay ซ้ำ / evidence ซ้ำ", async () => {
  // 3.1 วันสอนซ้ำ
  resetMocks({
    onQuery: async () => ({
      rows: [{
        section_term: 1,
        period_term: 1,
        period_open: true,
        staff_role: "INSTRUCTOR",
        section_in_period: true,
        remaining_hour: 20,
        date_in_term: true,
        type_id: 1,
        dup_dates: ["2026-09-01"],
      }],
    }),
  });
  const dupDateRes = await claimUserMod.handler(
    makeEvent({
      method: "POST",
      resource: "/api/claims",
      body: { academic_term: 1, period_id: 1, section_id: 1, status: 1, hour: 2, date: ["2026-09-01"] },
    }),
  );
  assert.equal(dupDateRes.statusCode, 409);
  assert.equal(txLog.length, 0, "ต้องไม่เปิด transaction insert เมื่อพบวันซ้ำ");

  // 3.2 resend ซ้ำพร้อมกัน (status เปลี่ยนจาก 5 เป็น 1 แล้ว)
  resetMocks({
    onQuery: async (sql, _params, inTx) => {
      if (!inTx && sql.includes("SELECT status FROM claim")) return { rows: [{ status: 5 }] };
      if (!inTx) {
        return {
          rows: [{
            section_term: 1, period_term: 1, period_open: true,
            staff_role: "INSTRUCTOR", section_in_period: true, remaining_hour: 20, date_in_term: true, type_id: 1, dup_dates: null,
          }],
        };
      }
      if (sql.includes("UPDATE claim")) return { rows: [] }; // ถูกส่งซ้ำตัดหน้าแล้ว
      return { rows: [], rowCount: 0 };
    },
  });
  const dupResend = await claimUserMod.handler(
    makeEvent({
      method: "POST",
      resource: "/api/claims/{id}/resend",
      pathParameters: { id: CLAIM_ID },
      body: { academic_term: 1, period_id: 1, section_id: 1, hour: 2, date: ["2026-09-02"] },
    }),
  );
  assert.equal(dupResend.statusCode, 409);
  assert.deepEqual(txLog, ["BEGIN", "ROLLBACK"]);

  // 3.3 APPROVE ซ้ำ (status เป็น 3 แล้ว)
  resetMocks({
    onQuery: async () => ({ rows: [{ id: CLAIM_ID, claimant_id: SUB_TEACHER, status: 3, section_id: 1, hour: 2 }] }),
  });
  const dupApprove = await workflowMod.handler(
    makeEvent({
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: CLAIM_ID },
      sub: SUB_APPROVER,
      groups: ["APPROVER"],
      body: { action: "APPROVE" },
    }),
  );
  assert.equal(dupApprove.statusCode, 409);
  assert.deepEqual(txLog, ["BEGIN", "ROLLBACK"]);

  // 3.4 autoPayClaim ซ้ำเมื่อ status เป็น 6 (Paid) แล้ว → idempotent ไม่เขียน audit log ซ้ำ
  let autoPayUpdates = 0;
  resetMocks({
    onQuery: async (sql) => {
      if (sql.includes("FOR UPDATE")) return { rows: [{ id: CLAIM_ID, status: 6 }] };
      if (sql.includes("UPDATE claim")) { autoPayUpdates += 1; return { rows: [] }; }
      return { rows: [] };
    },
  });
  const dupAutoPay = await workflowMod.handler({
    source: "cs361.claim.autopay",
    detail: { claimId: CLAIM_ID },
  });
  assert.equal(dupAutoPay.statusCode, 200);
  assert.equal(autoPayUpdates, 0);
  assert.deepEqual(txLog, ["BEGIN", "ROLLBACK"]);

  // 3.5 ลงทะเบียน evidence ซ้ำ (batch ON CONFLICT DO NOTHING → ตอบ 409)
  resetMocks({
    onQuery: async (sql) => {
      if (sql.includes("SELECT claimant_id, status")) return { rows: [{ claimant_id: SUB_TEACHER, status: 1 }] };
      if (sql.includes("INSERT INTO claim_evidence")) return { rows: [] }; // ถูกข้ามเพราะซ้ำ
      return { rows: [] };
    },
  });
  const dupEv = await evidenceApiMod.handler(
    makeEvent({
      method: "POST",
      resource: "/api/claims/{id}/evidence",
      pathParameters: { id: CLAIM_ID },
      body: {
        files: [{
          evidence_id: EVIDENCE_ID,
          object_key: `${SUB_TEACHER}/${CLAIM_ID}/${EVIDENCE_ID}.pdf`,
          file_name: "signed.pdf",
          content_type: "application/pdf",
          file_size: 100,
          evidence_type: "signed_form",
        }],
      },
    }),
  );
  assert.equal(dupEv.statusCode, 200);
  const dupEvBody = JSON.parse(dupEv.body);
  assert.equal(dupEvBody.results[0].ok, false);
  assert.equal(dupEvBody.results[0].status, 409);
});

// ---------- 4. External Service Failures (S3 / Cognito) ----------
test("ClaimAdminMasterData createUser: AddUserToGroup พัง → ลบบัญชี Cognito คืนอัตโนมัติ (Compensating Rollback)", async () => {
  const cognitoCommands = [];
  resetMocks({
    onQuery: async () => ({ rowCount: 0, rows: [] }),
    onCognitoSend: async (cmd) => {
      cognitoCommands.push(cmd.commandName);
      if (cmd.commandName === "AdminCreateUserCommand") {
        return {
          User: {
            Username: "newuser@example.com",
            Attributes: [{ Name: "sub", Value: SUB_TEACHER }],
          },
        };
      }
      if (cmd.commandName === "AdminAddUserToGroupCommand") {
        throw Object.assign(new Error("Cognito throttled"), { name: "TooManyRequestsException" });
      }
      return {};
    },
  });

  const { result, errors } = await captureLogs(() =>
    adminMod.handler(
      makeEvent({
        method: "POST",
        pathParameters: { proxy: "users" },
        sub: SUB_ADMIN,
        groups: ["ADMIN"],
        body: { email: "newuser@example.com", name: "New User", roles: ["TEACHER"] },
      }),
    ),
  );

  assert.equal(result.statusCode, 502);
  assert.deepEqual(cognitoCommands, [
    "AdminCreateUserCommand",
    "AdminAddUserToGroupCommand",
    "AdminDeleteUserCommand",
  ]);
  assert.ok(errors.some((e) => e.includes("Cognito request failed:")));
});

test("ClaimEvidenceAPI: S3 ไม่พบไฟล์ → 400, S3 service พัง → 500 + error log", async () => {
  resetMocks({
    onQuery: async () => ({ rows: [{ claimant_id: SUB_TEACHER, status: 1 }] }),
    onS3Send: async () => {
      throw Object.assign(new Error("Not Found"), { name: "NotFound" });
    },
  });

  const evBody = {
    evidence_id: EVIDENCE_ID,
    object_key: `${SUB_TEACHER}/${CLAIM_ID}/${EVIDENCE_ID}.pdf`,
    file_name: "signed.pdf",
    content_type: "application/pdf",
    file_size: 100,
    evidence_type: "signed_form",
  };

  const notFoundRes = await evidenceApiMod.handler(
    makeEvent({
      method: "POST",
      resource: "/api/claims/{id}/evidence",
      pathParameters: { id: CLAIM_ID },
      body: evBody,
    }),
  );
  assert.equal(notFoundRes.statusCode, 400);
  assert.match(JSON.parse(notFoundRes.body).message, /ยังไม่พบไฟล์ใน S3/);

  resetMocks({
    onQuery: async () => ({ rows: [{ claimant_id: SUB_TEACHER, status: 1 }] }),
    onS3Send: async () => {
      throw Object.assign(new Error("S3 SlowDown"), { name: "SlowDown" });
    },
  });
  const { result: s3DownRes, errors } = await captureLogs(() =>
    evidenceApiMod.handler(
      makeEvent({
        method: "POST",
        resource: "/api/claims/{id}/evidence",
        pathParameters: { id: CLAIM_ID },
        body: evBody,
      }),
    ),
  );
  assert.equal(s3DownRes.statusCode, 500);
  assert.ok(errors.some((e) => e.includes("evidence error:")));
});

// ---------- 5. Malformed JSON / Invalid UUID ----------
test("Malformed JSON & Invalid UUID → ปฏิเสธด้วย HTTP 400 ทุก Lambda ที่รับ payload/UUID", async () => {
  resetMocks();

  const badJsonEvents = [
    [claimUserMod.handler, makeEvent({ method: "POST", resource: "/api/claims", body: "{broken-json" })],
    [workflowMod.handler, makeEvent({ method: "POST", resource: "/api/claims/{id}/actions", pathParameters: { id: CLAIM_ID }, sub: SUB_APPROVER, groups: ["APPROVER"], body: "{broken-json" })],
    [presignMod.handler, makeEvent({ method: "POST", resource: "/api/claims/{id}/evidence/upload-url", pathParameters: { id: CLAIM_ID }, body: "{broken-json" })],
    [evidenceApiMod.handler, makeEvent({ method: "POST", resource: "/api/claims/{id}/evidence", pathParameters: { id: CLAIM_ID }, body: "{broken-json" })],
    [adminMod.handler, makeEvent({ method: "POST", pathParameters: { proxy: "sections" }, sub: SUB_ADMIN, groups: ["ADMIN"], body: "{broken-json" })],
  ];

  for (const [handler, event] of badJsonEvents) {
    const res = await handler(event);
    assert.equal(res.statusCode, 400);
  }

  const badUuidRes = await workflowMod.handler(
    makeEvent({
      method: "GET",
      resource: "/api/claims/{id}/history",
      pathParameters: { id: "not-a-uuid" },
    }),
  );
  assert.equal(badUuidRes.statusCode, 400);
});

// ---------- 6. Admin Periods CRUD & Reliability ----------
test("ClaimAdminMasterData periods: สร้าง แก้ไข ลบ และกันซ้ำ/กันลบเมื่อมีคำขอแล้ว", async () => {
  // 1) สร้างรอบสำเร็จ (201)
  resetMocks({
    onQuery: async (sql) => {
      if (sql.includes("FROM academic_term")) {
        return { rowCount: 1, rows: [{ id: 3, term_label: "1/2569" }] };
      }
      if (sql.includes("INSERT INTO claim_period")) {
        return {
          rowCount: 1,
          rows: [{
            id: 10,
            term_id: 3,
            month: 12,
            open_at: "2026-12-01T00:00:00.000Z",
            close_at: "2026-12-20T00:00:00.000Z",
            status: 1,
            is_open_now: true,
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
  });

  const { result: createdRes, infos } = await captureLogs(() =>
    adminMod.handler(
      makeEvent({
        method: "POST",
        pathParameters: { proxy: "periods" },
        sub: SUB_ADMIN,
        groups: ["ADMIN"],
        body: {
          term_id: 3,
          month: 12,
          open_at: "2026-12-01T00:00:00.000Z",
          close_at: "2026-12-20T00:00:00.000Z",
          status: 1,
        },
      }),
    ),
  );
  assert.equal(createdRes.statusCode, 201);
  assert.equal(JSON.parse(createdRes.body).period.term_label, "1/2569");
  assert.ok(infos.some((l) => l.includes("admin.period.created")));

  // 2) เดือนซ้ำในภาคเดียวกัน (23505) → 409
  resetMocks({
    onQuery: async (sql) => {
      if (sql.includes("FROM academic_term")) {
        return { rowCount: 1, rows: [{ id: 3, term_label: "1/2569" }] };
      }
      if (sql.includes("INSERT INTO claim_period")) {
        throw Object.assign(new Error("duplicate"), { code: "23505" });
      }
      return { rowCount: 0, rows: [] };
    },
  });
  const dupRes = await adminMod.handler(
    makeEvent({
      method: "POST",
      pathParameters: { proxy: "periods" },
      sub: SUB_ADMIN,
      groups: ["ADMIN"],
      body: {
        term_id: 3,
        month: 12,
        open_at: "2026-12-01T00:00:00.000Z",
        close_at: "2026-12-20T00:00:00.000Z",
      },
    }),
  );
  assert.equal(dupRes.statusCode, 409);

  // 3) ลบรอบที่มีคำขอเบิกอ้างถึงแล้ว → 409
  resetMocks({
    onQuery: async (sql) => {
      if (sql.includes("FROM claim WHERE period_id")) {
        return { rowCount: 1, rows: [{ "?column?": 1 }] };
      }
      return { rowCount: 0, rows: [] };
    },
  });
  const delBlocked = await adminMod.handler(
    makeEvent({
      method: "DELETE",
      pathParameters: { proxy: "periods/10" },
      sub: SUB_ADMIN,
      groups: ["ADMIN"],
    }),
  );
  assert.equal(delBlocked.statusCode, 409);

  // 4) สิทธิ์ไม่ใช่ ADMIN → 403
  const forbidden = await adminMod.handler(
    makeEvent({
      method: "POST",
      pathParameters: { proxy: "periods" },
      sub: SUB_TEACHER,
      groups: ["TEACHER"],
      body: { term_id: 3, month: 12, open_at: "2026-12-01T00:00:00Z", close_at: "2026-12-20T00:00:00Z" },
    }),
  );
  assert.equal(forbidden.statusCode, 403);
});
