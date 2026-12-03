/*
 * V7-02 — End-to-End Workflow & Business Rule Verification (Backend Lambdas)
 * ทดสอบ Lambda จริง 6 ตัว (ClaimCRUDUser, ClaimsPeriodTermCourses, ClaimUserRequest,
 * ClaimEvidencePresign, ClaimEvidenceAPI, ClaimWorkflowAPI) ร่วมกับ stateful in-memory DB & S3:
 *   1. Login / Sync ผู้ใช้ทุก Role (TEACHER, TA, REVIEWER, APPROVER, ADMIN)
 *   2. Lookup ภาค, รอบเปิดรับ, รายวิชาพร้อมโควตา, ประเภทค่าตอบแทน
 *   3. Save Draft (ไม่หักโควตา) + Delete Draft (ลบได้เฉพาะ Draft)
 *   4. Submit Claim + Presign + S3 Upload + Batch Register Evidence (หักโควตา + ผูกหลักฐาน)
 *   5. Review Pass (1 → 2) → Approve (2 → 3) → Auto-Pay (3 → 6) → Audit Trail & Report
 *   6. Return for Edit (1 → 5 คืนโควตา) → Resubmit บน claim เดิม (5 → 1 จองโควตาใหม่ + เก็บหลักฐานเดิม) → Reject (2 → 4 คืนโควตา)
 *   7. Role Permissions, Self-Approval Block, Invalid Status Transitions & Business Rules
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";
import test from "node:test";

process.env.DATABASE_URL = "postgres://fake:fake@localhost:5432/claims";
process.env.EVIDENCE_BUCKET = "cs361-evidence-e2e";

// ---------- Stateful In-Memory DB & S3 Simulator ----------
const SUBS = {
  TEACHER: "11111111-1111-4111-8111-111111111111",
  TA: "22222222-2222-4222-8222-222222222222",
  REVIEWER: "33333333-3333-4333-8333-333333333333",
  APPROVER: "44444444-4444-4444-8444-444444444444",
  ADMIN: "55555555-5555-4555-8555-555555555555",
};

function createDbState() {
  return {
    users: new Map(),
    terms: [
      { id: 1, year: 2569, semester: 1, label: "1/2569", start_date: "2026-08-10", end_date: "2026-12-20" },
    ],
    periods: [
      {
        id: 1,
        term_id: 1,
        month: 10,
        open_at: "2026-08-01T00:00:00.000Z",
        close_at: "2026-12-31T23:59:59.000Z",
        status: 1,
        is_open_now: true,
      },
      {
        id: 2,
        term_id: 1,
        month: 9,
        open_at: "2026-08-01T00:00:00.000Z",
        close_at: "2026-08-31T23:59:59.000Z",
        status: 0,
        is_open_now: false,
      },
    ],
    compTypes: [
      { id: 1, code: "TEACHING", name: "ค่าตอบแทนการสอน", hourly_rate: 600 },
    ],
    sections: [
      { id: 101, term_id: 1, course_code: "CS341", course_name: "วิศวกรรมซอฟต์แวร์", course_name_en: "Software Engineering", section_no: "650001" },
      { id: 102, term_id: 1, course_code: "CS361", course_name: "คลาวด์คอมพิวติ้ง", course_name_en: "Cloud Computing", section_no: "650001" },
    ],
    periodSections: [],
    sectionStaff: [
      { section_id: 101, user_id: SUBS.TEACHER, role: "INSTRUCTOR", hour: 0, max_hour: 45 },
      { section_id: 102, user_id: SUBS.TEACHER, role: "INSTRUCTOR", hour: 0, max_hour: 45 },
      { section_id: 101, user_id: SUBS.TA, role: "TA", hour: 0, max_hour: 10 },
      { section_id: 101, user_id: SUBS.REVIEWER, role: "INSTRUCTOR", hour: 0, max_hour: 45 },
    ],
    claims: [],
    claimDates: [],
    evidences: [],
    auditLogs: [],
    s3Objects: new Map(),
  };
}

let db = createDbState();
let snapshot = null;

function cloneState(s) {
  return {
    ...s,
    users: new Map(s.users),
    sectionStaff: s.sectionStaff.map((x) => ({ ...x })),
    claims: s.claims.map((x) => ({ ...x })),
    claimDates: s.claimDates.map((x) => ({ ...x })),
    evidences: s.evidences.map((x) => ({ ...x })),
    auditLogs: s.auditLogs.map((x) => ({ ...x })),
    s3Objects: new Map(s.s3Objects),
  };
}

async function runSql(sql, params = []) {
  const q = String(sql).replace(/\s+/g, " ").trim();
  const upper = q.toUpperCase();

  if (upper === "BEGIN") {
    snapshot = cloneState(db);
    return { rows: [], rowCount: 0 };
  }
  if (upper === "COMMIT") {
    snapshot = null;
    return { rows: [], rowCount: 0 };
  }
  if (upper === "ROLLBACK") {
    if (snapshot) db = snapshot;
    snapshot = null;
    return { rows: [], rowCount: 0 };
  }

  // ClaimCRUDUser
  if (q.startsWith("UPDATE app_user SET cognito_sub")) {
    return { rows: [], rowCount: 0 };
  }
  if (q.includes("INSERT INTO app_user")) {
    const [sub, username, name] = params;
    const isNew = !db.users.has(sub);
    db.users.set(sub, { cognito_sub: sub, username, name, created_at: "2026-12-03T00:00:00Z" });
    return { rows: [{ ...db.users.get(sub), first_login: isNew }], rowCount: 1 };
  }

  // ClaimUserRequest: validateClaim (ตรวจก่อน query lookup ทั่วไป เพราะมี subquery อ้าง compensation_type/academic_term)
  if (q.includes("AS section_term") && q.includes("AS dup_dates")) {
    const [sectionId, periodId, dates, sub, typeId, _defCode, excludeId] = params;
    const section = db.sections.find((s) => s.id === sectionId);
    const term = section ? db.terms.find((t) => t.id === section.term_id) : null;
    const period = db.periods.find((p) => p.id === periodId);
    const staff = db.sectionStaff.find((ss) => ss.section_id === sectionId && ss.user_id === sub);
    const ct = typeId ? db.compTypes.find((t) => t.id === typeId) : db.compTypes[0];
    const dateInTerm = term
      ? dates.every((d) => d >= term.start_date && d <= term.end_date)
      : false;
    const dupDates = dates.filter((d) =>
      db.claimDates.some((cd) => {
        if (cd.teach_date !== d) return false;
        const cl = db.claims.find((c) => c.id === cd.claim_id);
        return (
          cl &&
          cl.claimant_id === sub &&
          cl.section_id === sectionId &&
          [1, 2, 3].includes(cl.status) &&
          (!excludeId || cl.id !== excludeId)
        );
      }),
    );
    const allowedSections = db.periodSections.filter((ps) => ps.period_id === periodId);
    const sectionInPeriod =
      allowedSections.length === 0 || allowedSections.some((ps) => ps.section_id === sectionId);
    return {
      rows: [
        {
          section_term: section?.term_id ?? null,
          period_term: period?.term_id ?? null,
          period_open: Boolean(period?.is_open_now),
          staff_role: staff?.role ?? null,
          section_in_period: sectionInPeriod,
          remaining_hour: staff ? staff.max_hour - staff.hour : null,
          date_in_term: dateInTerm,
          type_id: ct?.id ?? null,
          dup_dates: dupDates.length ? dupDates : null,
        },
      ],
      rowCount: 1,
    };
  }

  // ClaimsPeriodTermCourses
  if (q.includes("FROM academic_term")) {
    return { rows: db.terms, rowCount: db.terms.length };
  }
  if (q.includes("FROM compensation_type")) {
    return { rows: db.compTypes, rowCount: db.compTypes.length };
  }
  if (q.includes("FROM claim_period p")) {
    const [termId, all] = params;
    const rows = db.periods
      .filter((p) => (termId == null || p.term_id === termId) && (all || p.is_open_now))
      .map((p) => ({ ...p, term_label: "1/2569", total_count: 1 }));
    return { rows, rowCount: rows.length };
  }
  if (q.includes("FROM section s") && q.includes("total_count")) {
    const [sub, termId, all] = params;
    const rows = db.sections
      .filter((s) => termId == null || s.term_id === termId)
      .map((s) => {
        const staff = db.sectionStaff.find((ss) => ss.section_id === s.id && ss.user_id === sub);
        if (!all && !staff) return null;
        return {
          section_id: s.id,
          course_id: s.id,
          course_code: s.course_code,
          course_name_th: s.course_name,
          course_name_en: s.course_name_en,
          section_no: s.section_no,
          term_id: s.term_id,
          term_label: "1/2569",
          role: staff?.role ?? null,
          hour: staff?.hour ?? 0,
          max_hour: staff?.max_hour ?? 0,
          remaining_hour: staff ? staff.max_hour - staff.hour : 0,
          total_count: 1,
        };
      })
      .filter(Boolean);
    return { rows, rowCount: rows.length };
  }

  // ClaimUserRequest: createClaim CTE
  if (q.startsWith("WITH new_claim AS")) {
    const [claimant_id, period_id, type_id, section_id, status, hour, note, dates] = params;
    const id = randomUUID();
    const now = new Date().toISOString();
    const claim = {
      id,
      claimant_id,
      period_id,
      type_id,
      section_id,
      status: Number(status),
      hour: Number(hour),
      note,
      submitted_at: Number(status) === 1 ? now : null,
      created_at: now,
      paid_at: null,
    };
    db.claims.push(claim);
    for (const d of dates) {
      db.claimDates.push({ claim_id: id, teach_date: d });
    }
    return { rows: [{ id, status: claim.status, submitted_at: claim.submitted_at, created_at: claim.created_at }], rowCount: 1 };
  }

  // reserveHours
  if (q.startsWith("UPDATE section_staff SET hour = hour +")) {
    const [sectionId, userId, hour] = params;
    const staff = db.sectionStaff.find((ss) => ss.section_id === sectionId && ss.user_id === userId);
    if (!staff || staff.hour + Number(hour) > staff.max_hour) {
      return { rows: [], rowCount: 0 };
    }
    staff.hour += Number(hour);
    return { rows: [], rowCount: 1 };
  }

  // releaseHours on REJECT/RETURN
  if (q.startsWith("UPDATE section_staff SET hour = GREATEST")) {
    const [hour, sectionId, userId] = params;
    const staff = db.sectionStaff.find((ss) => ss.section_id === sectionId && ss.user_id === userId);
    if (!staff) return { rows: [], rowCount: 0 };
    staff.hour = Math.max(0, staff.hour - Number(hour));
    return { rows: [{ hour: staff.hour }], rowCount: 1 };
  }

  // writeAuditLog
  if (q.includes("INSERT INTO audit_log")) {
    if (q.includes("CASE WHEN $3::uuid IS NULL")) {
      const [claim_id, action, actor_sub, actor_role, from_status, to_status, comment] = params;
      const actor_name = actor_sub ? db.users.get(actor_sub)?.name ?? "" : "ระบบ";
      db.auditLogs.push({
        id: db.auditLogs.length + 1,
        claim_id,
        action,
        actor_sub,
        actor_name,
        actor_role,
        from_status,
        to_status,
        comment,
        created_at: new Date().toISOString(),
      });
    } else {
      const [claim_id, action, actor_sub, actor_name, actor_role, from_status, to_status, comment] = params;
      db.auditLogs.push({
        id: db.auditLogs.length + 1,
        claim_id,
        action,
        actor_sub,
        actor_name,
        actor_role,
        from_status,
        to_status,
        comment,
        created_at: new Date().toISOString(),
      });
    }
    return { rows: [], rowCount: 1 };
  }

  // ClaimUserRequest: queryClaims + anomaly context
  if (q.includes("AS claimant_name") && q.includes("FROM claim c")) {
    const sub = params[0];
    const rows = db.claims
      .filter((c) => (sub == null ? c.status !== 0 : c.claimant_id === sub))
      .map((c) => {
        const u = db.users.get(c.claimant_id);
        const s = db.sections.find((sec) => sec.id === c.section_id);
        const ct = db.compTypes.find((t) => t.id === c.type_id);
        const p = db.periods.find((per) => per.id === c.period_id);
        const staff = db.sectionStaff.find((ss) => ss.section_id === c.section_id && ss.user_id === c.claimant_id);
        const dates = db.claimDates.filter((cd) => cd.claim_id === c.id).map((cd) => ({ date: cd.teach_date }));
        return {
          id: c.id,
          claimant_name: u?.name ?? "",
          claimant_role: staff?.role ?? null,
          status: c.status,
          type_id: c.type_id,
          type_code: ct?.code ?? null,
          compensation_type: ct?.name ?? null,
          date: dates,
          hour: c.hour,
          rate: ct?.hourly_rate ?? 600,
          amount: c.hour * (ct?.hourly_rate ?? 600),
          note: c.note,
          submitted_at: c.submitted_at,
          created_at: c.created_at,
          section_id: c.section_id,
          course_code: s?.course_code ?? "",
          course_name: s?.course_name ?? "",
          course_name_en: s?.course_name_en ?? "",
          academic_term: s?.term_id ?? 1,
          term: "1/2569",
          period_id: c.period_id,
          period_month: p?.month ?? 10,
        };
      });
    return { rows, rowCount: rows.length };
  }
  if (q.includes("AS evidence_count") && q.includes("ANY($1::uuid[])")) {
    const ids = params[0];
    const rows = ids.map((id) => {
      const c = db.claims.find((x) => x.id === id);
      const staff = db.sectionStaff.find((ss) => ss.section_id === c.section_id && ss.user_id === c.claimant_id);
      return {
        id: c.id,
        status: c.status,
        claim_hour: c.hour,
        section_id: c.section_id,
        period_id: c.period_id,
        type_id: c.type_id,
        claimant_id: c.claimant_id,
        quota_used: staff?.hour ?? 0,
        quota_max: staff?.max_hour ?? 0,
        evidence_count: db.evidences.filter((e) => e.claim_id === c.id).length,
        date_count: db.claimDates.filter((d) => d.claim_id === c.id).length,
        outside_term_date: null,
        duplicate_match: null,
      };
    });
    return { rows, rowCount: rows.length };
  }

  // resendClaim
  if (q === "SELECT status FROM claim WHERE id = $1::uuid AND claimant_id = $2::uuid") {
    const [id, sub] = params;
    const c = db.claims.find((x) => x.id === id && x.claimant_id === sub);
    return { rows: c ? [{ status: c.status }] : [], rowCount: c ? 1 : 0 };
  }
  if (q.startsWith("UPDATE claim SET period_id = $3")) {
    const [id, sub, period_id, section_id, note, hour, type_id] = params;
    const c = db.claims.find((x) => x.id === id && x.claimant_id === sub && x.status === 5);
    if (!c) return { rows: [], rowCount: 0 };
    Object.assign(c, { period_id, section_id, note, hour: Number(hour), type_id, status: 1, submitted_at: new Date().toISOString() });
    return { rows: [{ id: c.id, status: c.status, submitted_at: c.submitted_at, created_at: c.created_at }], rowCount: 1 };
  }
  if (q.startsWith("DELETE FROM claim_date WHERE claim_id")) {
    const [id] = params;
    db.claimDates = db.claimDates.filter((d) => d.claim_id !== id);
    return { rows: [], rowCount: 1 };
  }
  if (q.startsWith("INSERT INTO claim_date (claim_id, teach_date)")) {
    const [id, dates] = params;
    for (const d of dates) db.claimDates.push({ claim_id: id, teach_date: d });
    return { rows: [], rowCount: dates.length };
  }

  // deleteRequest
  if (q.startsWith("DELETE FROM claim WHERE claimant_id")) {
    const [sub, id] = params;
    const idx = db.claims.findIndex((x) => x.claimant_id === sub && x.id === id && x.status === 0);
    if (idx === -1) return { rows: [], rowCount: 0 };
    db.claims.splice(idx, 1);
    db.claimDates = db.claimDates.filter((d) => d.claim_id !== id);
    return { rows: [{ id }], rowCount: 1 };
  }

  // EvidencePresign & EvidenceAPI
  if (q === "SELECT claimant_id, status FROM claim WHERE id = $1::uuid") {
    const c = db.claims.find((x) => x.id === params[0]);
    return { rows: c ? [{ claimant_id: c.claimant_id, status: c.status }] : [], rowCount: c ? 1 : 0 };
  }
  if (q.includes("FROM claim_evidence WHERE claim_id =")) {
    const rows = db.evidences.filter((e) => e.claim_id === params[0]);
    return { rows, rowCount: rows.length };
  }
  if (q.startsWith("INSERT INTO claim_evidence") && q.includes("FROM unnest")) {
    const [claimId, uploadedBy, ids, keys, names, types, sizes, evTypes] = params;
    const inserted = [];
    for (let i = 0; i < ids.length; i += 1) {
      if (db.evidences.some((e) => e.id === ids[i] || e.object_key === keys[i])) continue;
      const ev = {
        id: ids[i].toLowerCase(),
        claim_id: claimId,
        object_key: keys[i],
        file_name: names[i],
        content_type: types[i],
        file_size: sizes[i],
        evidence_type: evTypes[i],
        uploaded_by: uploadedBy,
        created_at: new Date().toISOString(),
      };
      db.evidences.push(ev);
      inserted.push(ev);
    }
    return { rows: inserted, rowCount: inserted.length };
  }

  // ClaimWorkflowAPI
  if (q.includes("FOR UPDATE OF c")) {
    const c = db.claims.find((x) => x.id === params[0]);
    return { rows: c ? [{ ...c }] : [], rowCount: c ? 1 : 0 };
  }
  if (q.startsWith("UPDATE claim SET status = $2 WHERE id = $1::uuid AND status = $3")) {
    const [id, toStatus, fromStatus] = params;
    const c = db.claims.find((x) => x.id === id && x.status === fromStatus);
    if (!c) return { rows: [], rowCount: 0 };
    c.status = toStatus;
    return { rows: [{ id: c.id, status: c.status }], rowCount: 1 };
  }
  if (q.includes("SELECT id, status FROM claim WHERE id = $1::uuid FOR UPDATE")) {
    const c = db.claims.find((x) => x.id === params[0]);
    return { rows: c ? [{ id: c.id, status: c.status }] : [], rowCount: c ? 1 : 0 };
  }
  if (q.includes("SET status = 6, paid_at = NOW()")) {
    const c = db.claims.find((x) => x.id === params[0] && x.status === 3);
    if (!c) return { rows: [], rowCount: 0 };
    c.status = 6;
    c.paid_at = new Date().toISOString();
    return { rows: [{ id: c.id, status: 6, paid_at: c.paid_at }], rowCount: 1 };
  }
  if (q.startsWith("SELECT name FROM app_user")) {
    const u = db.users.get(params[0]);
    return { rows: u ? [{ name: u.name }] : [], rowCount: u ? 1 : 0 };
  }
  if (q.startsWith("SELECT claimant_id::text AS claimant_id FROM claim")) {
    const c = db.claims.find((x) => x.id === params[0]);
    return { rows: c ? [{ claimant_id: c.claimant_id }] : [], rowCount: c ? 1 : 0 };
  }
  if (q.includes("FROM audit_log WHERE claim_id")) {
    const rows = db.auditLogs.filter((l) => l.claim_id === params[0]).reverse();
    return { rows, rowCount: rows.length };
  }
  if (q.includes("FROM audit_log") && q.includes("ORDER BY created_at DESC")) {
    const rows = [...db.auditLogs].reverse();
    return { rows, rowCount: rows.length };
  }

  throw new Error(`Unhandled SQL in E2E simulator: ${q}`);
}

globalThis.__lambdaMocks = {
  pools: [],
  onQuery: (sql, params) => runSql(sql, params),
  onConnect: async () => ({
    query: (sql, params) => runSql(sql, params),
    release() {},
  }),
  onS3Send: async (cmd) => {
    if (cmd.name === "HeadObjectCommand") {
      const obj = db.s3Objects.get(cmd.input.Key);
      if (!obj) throw Object.assign(new Error("NotFound"), { name: "NotFound" });
      return obj;
    }
    return {};
  },
  onGetSignedUrl: async (cmd) => `https://s3.e2e.test/${cmd.input.Key}`,
  onCognitoSend: async () => ({}),
};

register("../reliability/lambda-mock-loader.mjs", import.meta.url);

const authMod = await import("../../backend/lambda/functions/ClaimCRUDUser/index.mjs");
const lookupMod = await import("../../backend/lambda/functions/ClaimsPeriodTermCourses/index.mjs");
const claimMod = await import("../../backend/lambda/functions/ClaimUserRequest/index.mjs");
const presignMod = await import("../../backend/lambda/functions/ClaimEvidencePresign/index.mjs");
const evidenceMod = await import("../../backend/lambda/functions/ClaimEvidenceAPI/index.mjs");
const workflowMod = await import("../../backend/lambda/functions/ClaimWorkflowAPI/index.mjs");

function ev(role, { method = "GET", resource = "", pathParameters = {}, queryStringParameters = null, body = null, groups } = {}) {
  return {
    httpMethod: method,
    resource,
    path: resource,
    pathParameters,
    queryStringParameters,
    body: body === null ? null : JSON.stringify(body),
    requestContext: {
      authorizer: {
        claims: {
          sub: SUBS[role],
          "cognito:groups": groups || [role],
          email: `${role.toLowerCase()}@example.com`,
          email_verified: "true",
          name: `Test ${role}`,
        },
      },
    },
  };
}

const json = (res) => JSON.parse(res.body);

test("E2E Flow 1: Login → Lookup → Save/Delete Draft → Submit + Evidence → Review → Approve → Auto-Pay → History & Report", async () => {
  db = createDbState();

  // 1. Login / sync ผู้ใช้ทุกบทบาท
  for (const role of ["TEACHER", "TA", "REVIEWER", "APPROVER", "ADMIN"]) {
    const res = await authMod.handler(ev(role, { method: "POST", resource: "/api/auth/me" }));
    assert.equal(res.statusCode, 200);
    assert.deepEqual(json(res).groups, [role]);
  }
  assert.equal(db.users.size, 5);

  // 2. Lookup term, open period, courses & quota
  const periodRes = await lookupMod.handler(ev("TEACHER", { resource: "/api/period", queryStringParameters: { term_id: "1" } }));
  assert.equal(periodRes.statusCode, 200);
  assert.equal(json(periodRes).periods.length, 1);

  const coursesRes = await lookupMod.handler(ev("TEACHER", { resource: "/api/courses", queryStringParameters: { term_id: "1" } }));
  assert.equal(coursesRes.statusCode, 200);
  assert.equal(json(coursesRes).courses[0].remaining_hour, 45);

  // 3. Save Draft (status 0) → ต้องไม่หักโควตา และลบได้
  const draftRes = await claimMod.handler(
    ev("TEACHER", {
      method: "POST",
      resource: "/api/claims",
      body: { academic_term: 1, period_id: 1, section_id: 101, status: 0, hour: 3, date: ["2026-10-05"], note: "แบบร่าง" },
    }),
  );
  assert.equal(draftRes.statusCode, 201, draftRes.body);
  const draftId = json(draftRes).id;
  assert.equal(db.sectionStaff[0].hour, 0);

  const delDraftRes = await claimMod.handler(
    ev("TEACHER", { method: "DELETE", resource: "/api/claims", body: { id: draftId } }),
  );
  assert.equal(delDraftRes.statusCode, 200);

  // 4. Submit Claim (status 1) → หักโควตา 3 ชม.
  const submitRes = await claimMod.handler(
    ev("TEACHER", {
      method: "POST",
      resource: "/api/claims",
      body: { academic_term: 1, period_id: 1, section_id: 101, status: 1, hour: 3, date: ["2026-10-06"], note: "[TEST-V7] Happy" },
    }),
  );
  assert.equal(submitRes.statusCode, 201);
  assert.equal(submitRes.statusCode, 201, submitRes.body);
  const claimId = json(submitRes).id;
  assert.equal(db.sectionStaff[0].hour, 3);

  // ลบคำขอที่ยื่นแล้ว (status 1) ต้องไม่ได้
  const delSubmitted = await claimMod.handler(
    ev("TEACHER", { method: "DELETE", resource: "/api/claims", body: { id: claimId } }),
  );
  assert.equal(delSubmitted.statusCode, 404);

  // 5. แนบหลักฐาน (Presign → S3 → Batch Register → GET Evidence)
  const presignRes = await presignMod.handler(
    ev("TEACHER", {
      method: "POST",
      resource: "/api/claims/{id}/evidence/upload-url",
      pathParameters: { id: claimId },
      body: {
        files: [
          { fileName: "signed.pdf", contentType: "application/pdf", fileSize: 1200, evidenceType: "signed_form" },
          { fileName: "sheet.png", contentType: "image/png", fileSize: 800, evidenceType: "supporting" },
        ],
      },
    }),
  );
  assert.equal(presignRes.statusCode, 200);
  const presignedFiles = json(presignRes).files;
  assert.equal(presignedFiles.length, 2);

  // จำลองอัปโหลดขึ้น S3
  db.s3Objects.set(presignedFiles[0].objectKey, { ContentLength: 1200, ContentType: "application/pdf" });
  db.s3Objects.set(presignedFiles[1].objectKey, { ContentLength: 800, ContentType: "image/png" });

  const regRes = await evidenceMod.handler(
    ev("TEACHER", {
      method: "POST",
      resource: "/api/claims/{id}/evidence",
      pathParameters: { id: claimId },
      body: {
        files: [
          { evidence_id: presignedFiles[0].evidenceId, object_key: presignedFiles[0].objectKey, file_name: "signed.pdf", content_type: "application/pdf", file_size: 1200, evidence_type: "signed_form" },
          { evidence_id: presignedFiles[1].evidenceId, object_key: presignedFiles[1].objectKey, file_name: "sheet.png", content_type: "image/png", file_size: 800, evidence_type: "supporting" },
        ],
      },
    }),
  );
  assert.equal(regRes.statusCode, 200);
  assert.equal(json(regRes).results.every((r) => r.ok), true);

  // 6. Review Pass (1 → 2) โดย REVIEWER
  const reviewRes = await workflowMod.handler(
    ev("REVIEWER", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: claimId },
      body: { action: "REVIEW_PASS", comment: "เอกสารครบ" },
    }),
  );
  assert.equal(reviewRes.statusCode, 200);
  assert.equal(json(reviewRes).claim.status, 2);

  // 7. Approve (2 → 3) โดย APPROVER
  const approveRes = await workflowMod.handler(
    ev("APPROVER", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: claimId },
      body: { action: "APPROVE", comment: "อนุมัติ" },
    }),
  );
  assert.equal(approveRes.statusCode, 200);
  assert.equal(json(approveRes).claim.status, 3);

  // 8. Auto-Pay (3 → 6 Paid)
  const payRes = await workflowMod.handler({
    source: "cs361.claim.autopay",
    detail: { claimId },
  });
  assert.equal(payRes.statusCode, 200);
  assert.equal(json(payRes).claim.status, 6);

  // 9. Tracking: ประวัติเรียงครบ 4 ขั้น + หลักฐานยังอยู่ + Report เห็นรายการ
  const historyRes = await workflowMod.handler(
    ev("TEACHER", { method: "GET", resource: "/api/claims/{id}/history", pathParameters: { id: claimId } }),
  );
  assert.equal(historyRes.statusCode, 200);
  assert.deepEqual(
    json(historyRes).history.map((h) => h.action).reverse(),
    ["SUBMIT", "REVIEW_PASS", "APPROVE", "AUTO_PAY"],
  );

  const evGetRes = await evidenceMod.handler(
    ev("APPROVER", { method: "GET", resource: "/api/claims/{id}/evidence", pathParameters: { id: claimId } }),
  );
  assert.equal(evGetRes.statusCode, 200);
  assert.equal(json(evGetRes).count, 2);

  const reportRes = await claimMod.handler(
    ev("APPROVER", { method: "GET", resource: "/api/claims", queryStringParameters: { scope: "report" } }),
  );
  assert.equal(reportRes.statusCode, 200);
  const reportClaim = json(reportRes).claims[0];
  assert.equal(reportClaim.status, 6);
  assert.equal(reportClaim.claimant_role, "INSTRUCTOR");
  assert.equal(reportClaim.type_id, 1);
  assert.equal(reportClaim.type_code, "TEACHING");
  assert.equal(reportClaim.compensation_type, "ค่าตอบแทนการสอน");
});

test("E2E Flow 2: TA Submit + Evidence → Return (คืนโควตา) → Resubmit บนคำขอเดิม → Reject (คืนโควตา)", async () => {
  db = createDbState();
  for (const role of ["TA", "REVIEWER", "APPROVER"]) {
    await authMod.handler(ev(role, { method: "POST", resource: "/api/auth/me" }));
  }

  // TA ยื่น 4 ชม. (เพดาน TA = 10 ชม.)
  const submitRes = await claimMod.handler(
    ev("TA", {
      method: "POST",
      resource: "/api/claims",
      body: { academic_term: 1, period_id: 1, section_id: 101, status: 1, hour: 4, date: ["2026-10-10"] },
    }),
  );
  assert.equal(submitRes.statusCode, 201, submitRes.body);
  const claimId = json(submitRes).id;
  const taStaff = () => db.sectionStaff.find((ss) => ss.user_id === SUBS.TA);
  assert.equal(taStaff().hour, 4);

  // แนบเอกสารลงนาม 1 ไฟล์
  const presign = json(
    await presignMod.handler(
      ev("TA", {
        method: "POST",
        resource: "/api/claims/{id}/evidence/upload-url",
        pathParameters: { id: claimId },
        body: { fileName: "ta-form.pdf", contentType: "application/pdf", fileSize: 500, evidenceType: "signed_form" },
      }),
    ),
  );
  db.s3Objects.set(presign.objectKey, { ContentLength: 500, ContentType: "application/pdf" });
  await evidenceMod.handler(
    ev("TA", {
      method: "POST",
      resource: "/api/claims/{id}/evidence",
      pathParameters: { id: claimId },
      body: {
        files: [{ evidence_id: presign.evidenceId, object_key: presign.objectKey, file_name: "ta-form.pdf", content_type: "application/pdf", file_size: 500, evidence_type: "signed_form" }],
      },
    }),
  );

  // REVIEWER ส่งกลับโดยไม่ใส่เหตุผล → 400
  const returnNoReason = await workflowMod.handler(
    ev("REVIEWER", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: claimId },
      body: { action: "RETURN", comment: "" },
    }),
  );
  assert.equal(returnNoReason.statusCode, 400);

  // REVIEWER ส่งกลับพร้อมเหตุผล → 5 (Returned) + คืนโควตา 4 → 0
  const returned = await workflowMod.handler(
    ev("REVIEWER", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: claimId },
      body: { action: "RETURN", comment: "กรุณาแก้ชั่วโมง" },
    }),
  );
  assert.equal(returned.statusCode, 200);
  assert.equal(json(returned).claim.status, 5);
  assert.equal(taStaff().hour, 0);

  // TA แก้เป็น 5 ชม. แล้วยื่นใหม่บนคำขอเดิม (resend → 1)
  const resent = await claimMod.handler(
    ev("TA", {
      method: "POST",
      resource: "/api/claims/{id}/resend",
      pathParameters: { id: claimId },
      body: { academic_term: 1, period_id: 1, section_id: 101, hour: 5, date: ["2026-10-11"] },
    }),
  );
  assert.equal(resent.statusCode, 200);
  assert.equal(json(resent).id, claimId);
  assert.equal(json(resent).status, 1);
  assert.equal(taStaff().hour, 5);

  // หลักฐานเดิมยังผูกอยู่กับคำขอเดิม
  const evAfterResend = json(
    await evidenceMod.handler(
      ev("REVIEWER", { method: "GET", resource: "/api/claims/{id}/evidence", pathParameters: { id: claimId } }),
    ),
  );
  assert.equal(evAfterResend.count, 1);

  // REVIEW_PASS → APPROVER REJECT (ต้องมีเหตุผล) → คืนโควตา 5 → 0
  await workflowMod.handler(
    ev("REVIEWER", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: claimId },
      body: { action: "REVIEW_PASS" },
    }),
  );
  const rejectNoReason = await workflowMod.handler(
    ev("APPROVER", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: claimId },
      body: { action: "REJECT", comment: "  " },
    }),
  );
  assert.equal(rejectNoReason.statusCode, 400);

  const rejected = await workflowMod.handler(
    ev("APPROVER", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: claimId },
      body: { action: "REJECT", comment: "ข้อมูลไม่ตรงตารางสอน" },
    }),
  );
  assert.equal(rejected.statusCode, 200);
  assert.equal(json(rejected).claim.status, 4);
  assert.equal(taStaff().hour, 0);

  // สถานะสิ้นสุด (4) ห้ามเปลี่ยนต่อและห้ามส่งใหม่
  const afterRejectApprove = await workflowMod.handler(
    ev("APPROVER", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: claimId },
      body: { action: "APPROVE" },
    }),
  );
  assert.equal(afterRejectApprove.statusCode, 409);

  const history = json(
    await workflowMod.handler(
      ev("ADMIN", { method: "GET", resource: "/api/claims/{id}/history", pathParameters: { id: claimId } }),
    ),
  ).history;
  assert.deepEqual(
    history.map((h) => h.action).reverse(),
    ["SUBMIT", "RETURN", "RESUBMIT", "REVIEW_PASS", "REJECT"],
  );
});

test("E2E Flow 3: Role Authorization, Self-Approval Block & Business Rule Validation", async () => {
  db = createDbState();
  for (const role of ["TEACHER", "TA", "REVIEWER", "APPROVER", "ADMIN"]) {
    await authMod.handler(ev(role, { method: "POST", resource: "/api/auth/me" }));
  }

  // กฎ 1: รอบปิดรับ (period_id: 2) → 400
  const closedPeriod = await claimMod.handler(
    ev("TEACHER", {
      method: "POST",
      resource: "/api/claims",
      body: { academic_term: 1, period_id: 2, section_id: 101, status: 1, hour: 2, date: ["2026-10-01"] },
    }),
  );
  assert.equal(closedPeriod.statusCode, 400);

  // กฎ 2: วันสอนนอกภาคการศึกษา → 400
  const outsideTerm = await claimMod.handler(
    ev("TEACHER", {
      method: "POST",
      resource: "/api/claims",
      body: { academic_term: 1, period_id: 1, section_id: 101, status: 1, hour: 2, date: ["2026-01-15"] },
    }),
  );
  assert.equal(outsideTerm.statusCode, 400);

  // กฎ 3: เกินโควตาชั่วโมง (TA max_hour = 10, ขอ 12) → 400
  const overQuota = await claimMod.handler(
    ev("TA", {
      method: "POST",
      resource: "/api/claims",
      body: { academic_term: 1, period_id: 1, section_id: 101, status: 1, hour: 12, date: ["2026-10-01"] },
    }),
  );
  assert.equal(overQuota.statusCode, 400);

  // กฎ 4: ห้ามผู้ตรวจตรวจคำขอของตัวเอง (ผู้ใช้ที่มีทั้ง TEACHER+REVIEWER ยื่นเองแล้วกด REVIEW_PASS → 403)
  const reviewerOwnRes = await claimMod.handler(
    ev("REVIEWER", {
      method: "POST",
      resource: "/api/claims",
      groups: ["TEACHER", "REVIEWER"],
      body: { academic_term: 1, period_id: 1, section_id: 101, status: 1, hour: 2, date: ["2026-10-02"] },
    }),
  );
  assert.equal(reviewerOwnRes.statusCode, 201, reviewerOwnRes.body);
  const reviewerOwn = json(reviewerOwnRes);
  const selfReview = await workflowMod.handler(
    ev("REVIEWER", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: reviewerOwn.id },
      groups: ["TEACHER", "REVIEWER"],
      body: { action: "REVIEW_PASS" },
    }),
  );
  assert.equal(selfReview.statusCode, 403);

  // กฎ 5: APPROVER ข้ามขั้นมากด APPROVE ขณะสถานะยังเป็น 1 → 409; ADMIN กด → 403
  const teacherClaim = json(
    await claimMod.handler(
      ev("TEACHER", {
        method: "POST",
        resource: "/api/claims",
        body: { academic_term: 1, period_id: 1, section_id: 101, status: 1, hour: 2, date: ["2026-10-03"] },
      }),
    ),
  );
  const skipReview = await workflowMod.handler(
    ev("APPROVER", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: teacherClaim.id },
      body: { action: "APPROVE" },
    }),
  );
  assert.equal(skipReview.statusCode, 409);

  const adminDecide = await workflowMod.handler(
    ev("ADMIN", {
      method: "POST",
      resource: "/api/claims/{id}/actions",
      pathParameters: { id: teacherClaim.id },
      body: { action: "REVIEW_PASS" },
    }),
  );
  assert.equal(adminDecide.statusCode, 403);

  // กฎ 6: รอบที่จำกัด section (claim_period_section) → เบิก section นอกรายการไม่ได้ (400)
  db.periodSections.push({ period_id: 1, section_id: 101 });
  const disallowedSection = await claimMod.handler(
    ev("TEACHER", {
      method: "POST",
      resource: "/api/claims",
      body: { academic_term: 1, period_id: 1, section_id: 102, status: 1, hour: 2, date: ["2026-10-04"] },
    }),
  );
  assert.equal(disallowedSection.statusCode, 400);
  assert.match(json(disallowedSection).message, /section/);
});
