// =====================================================================
// CS361 - ClaimUserRequest (รุ่นหลัง migration 012)
//
//   GET    /api/claims                  -> คำร้องของตัวเอง
//   GET    /api/claims?scope=review     -> คิวตรวจ (REVIEWER / APPROVER) ทุกคน ยกเว้นร่าง
//   GET    /api/claims?scope=report     -> รายงานสรุปยอด (APPROVER / ADMIN) ทุกคน ยกเว้นร่าง
//   GET    /api/claims?limit=50&offset=0 -> รองรับ pagination (limit 1-100)
//   POST   /api/claims                  -> สร้างคำร้อง (status 0 ร่าง / 1 ยื่น)
//   POST   /api/claims/{id}/resend      -> แก้คำร้องที่ถูกส่งคืน (5) แล้วยื่นใหม่ (1)
//   DELETE /api/claims                  -> ลบร่างของตัวเอง  Body: { id }
//
// Body สร้าง/ส่งใหม่ (หลัง 012):
//   { academic_term, period_id, section_id, status?, hour, date: ["YYYY-MM-DD", ...], note }
//   - hour = ชั่วโมงรวมของคำร้อง (กรอกครั้งเดียว) เก็บที่ claim.hour
//   - date รับทั้ง ["2026-09-01"] และ [{ date: "2026-09-01" }]
//   - ถ้าไม่ส่ง hour แต่ date เป็น [{date, hour}] แบบเก่า จะรวม hour ให้ (เข้ากันได้ย้อนหลัง)
//
// ตัวนับ section_staff.hour = ชั่วโมงที่ผู้ยื่นคนนั้นเบิกไปแล้วใน section (คำร้องสถานะ 1,2,3)
//   - +hour ตอนยื่น (status 1) / ส่งใหม่  - ถ้าเกิน max_hour ปฏิเสธ
//   - ตอนไม่อนุมัติ (4) / ส่งคืนแก้ไข (5) ต้อง -hour ที่ ClaimReview / Workflow
//   - ไม่มี uq_claim_one_per_month แล้ว: ยื่นวิชาเดียวกันได้หลายครั้งต่อเดือน
//     แต่ห้ามวันสอนซ้ำกับคำร้องอื่นที่ยังไม่ถูกปฏิเสธ/ส่งคืน (ตรวจใน validateClaim)
//
// status: 0 ร่าง, 1 รอตรวจ, 2 รออนุมัติ, 3 อนุมัติ, 4 ไม่อนุมัติ, 5 ส่งคืนแก้ไข
//
// Issue #43: ส่งกลับเฉพาะข้อมูลที่หน้าเว็บใช้จริง
//   - ไม่ส่ง claimant_id (Cognito sub) และ id ภายในอื่นๆ ที่ไม่ใช้
//   - ไม่ส่งโควตาชั่วโมงของ section / ประเภทการเบิก
//   - error ไม่ส่งรายละเอียดของฐานข้อมูล (ดูได้ใน CloudWatch)
// =====================================================================
import pg from "pg";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 1,
  connectionTimeoutMillis: 3000,
  // V6-03: ใช้ connection เดิมข้าม invocation ได้ ถ้าว่างไม่เกิน 4 นาที
  //   ค่าเริ่มต้นของ pg คือ 10 วินาที ทำให้ request ที่ห่างกันเกิน 10 วิ ต้องเปิด connection (TLS) ใหม่ทุกครั้ง
  //   ไม่ตั้งเป็น 0 (ไม่ปิดเลย) เพราะ connection ที่ว่างนานเกิน ~350 วิ ในเครือข่าย VPC อาจถูกตัดทิ้งเงียบๆ
  idleTimeoutMillis: 240000,
});

// connection ที่ว่างอยู่ถูกตัดจากอีกฝั่ง (เช่น RDS รีสตาร์ต) -> pool จะส่ง event 'error'
// ถ้าไม่มี handler นี้ Node จะ crash ทั้ง Lambda ส่วนถ้ามี pool จะทิ้ง connection นั้นแล้วเปิดใหม่เองใน request ถัดไป
pool.on("error", (err) => console.error("pg pool idle client error:", err.message));

const DEFAULT_TYPE_CODE = "TEACHING";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLAIMANT_GROUPS = ["TEACHER", "TA"];
const REVIEW_GROUPS = ["REVIEWER", "APPROVER"];
const REPORT_GROUPS = ["APPROVER", "ADMIN"]; // รายงานสรุปยอดเบิก (อ่านอย่างเดียว)

// ดึง Group จาก Cognito Claims ที่ API Gateway ตรวจสอบแล้ว
const getGroups = (claims) => {
  const raw = claims?.["cognito:groups"];
  if (Array.isArray(raw)) return raw;
  return String(raw ?? "")
    .replace(/[\[\]"']/g, "")
    .split(/[,\s]+/)
    .filter(Boolean);
};

const hasAnyGroup = (claims, allowedGroups) =>
  getGroups(claims).some((group) => allowedGroups.includes(group));

const isClaimant = (claims) => hasAnyGroup(claims, CLAIMANT_GROUPS);
const isReviewer = (claims) => hasAnyGroup(claims, REVIEW_GROUPS);
const canReport = (claims) => hasAnyGroup(claims, REPORT_GROUPS);

const respond = (statusCode, body) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
  },
  body: JSON.stringify(body),
});

const toInt = (v) =>
  Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;

const parseBody = (raw) => {
  try {
    return JSON.parse(raw ?? "{}") || {};
  } catch {
    return null;
  }
};

const STATUS_LABEL = {
  0: "Draft",
  1: "Submitted",
  2: "Reviewed",
  3: "Approved",
  4: "Rejected",
  5: "Returned",
  6: "Paid",
};

async function writeAuditLog(
  client,
  {
    claimId,
    action,
    actorSub,
    groups = [],
    fromStatus = null,
    toStatus,
    comment = null,
  },
) {
  // ไม่มีผู้กระทำ = ระบบ, มีผู้กระทำ = ชื่อจาก app_user (อ่านใน INSERT เดียวกัน ไม่ต้อง SELECT แยก)
  const actorRole = actorSub ? groups.join(",") : "SYSTEM";

  const statusLabel = (status) =>
    status === null || status === undefined
      ? null
      : STATUS_LABEL[status] || String(status);

  const result = await client.query(
    `INSERT INTO audit_log (
      claim_id,
      action,
      actor_sub,
      actor_name,
      actor_role,
      from_status,
      to_status,
      comment
    )
    VALUES (
      $1::uuid, $2, $3::uuid,
      CASE
        WHEN $3::uuid IS NULL THEN 'ระบบ'
        ELSE COALESCE((SELECT name FROM app_user WHERE cognito_sub = $3::uuid), '')
      END,
      $4, $5, $6, $7
    )`,
    [
      claimId,
      action,
      actorSub || null,
      actorRole,
      statusLabel(fromStatus),
      statusLabel(toStatus),
      comment,
    ],
  );

  console.log("[AUDIT_LOG_INSERTED]", {
    claimId,
    action,
    rowCount: result.rowCount,
  });
}

const CLAIM_SORT_COLUMNS = {
  created_at: "c.created_at",
  submitted_at: "c.submitted_at",
  status: "c.status",
  hour: "c.hour",
  amount: "(c.hour * ct.hourly_rate)",
  claimant_name: "u.name",
  course_code: "co.code",
  period_month: "p.month",
};

function parseClaimQuery(raw) {
  const allowed = new Set([
    "scope",
    "q",
    "claimant",
    "type_id",
    "type_code",
    "term_id",
    "period_id",
    "status",
    "date_from",
    "date_to",
    "sort_by",
    "sort_order",
    "page",
    "page_size",
    "limit",
    "offset",
  ]);

  try {
    for (const key of Object.keys(raw)) {
      if (!allowed.has(key)) {
        throw new Error(`ไม่รองรับ parameter: ${key}`);
      }
    }

    const str = (key, max = 120) => {
      if (raw[key] === undefined) return null;
      if (typeof raw[key] !== "string" || raw[key].length > max) {
        throw new Error(`${key} ไม่ถูกต้อง`);
      }
      return raw[key].trim() || null;
    };

    const num = (key, min, max) => {
      if (raw[key] === undefined) return null;
      if (typeof raw[key] !== "string" || !/^(0|[1-9]\d*)$/.test(raw[key])) {
        throw new Error(`${key} ต้องเป็นจำนวนเต็ม`);
      }
      const n = Number(raw[key]);
      if (!Number.isSafeInteger(n) || n < min || n > max) {
        throw new Error(`${key} ไม่อยู่ในช่วงที่กำหนด`);
      }
      return n;
    };

    const date = (key) => {
      const value = str(key, 10);
      if (!value) return null;

      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        throw new Error(`${key} ต้องเป็น YYYY-MM-DD`);
      }

      const d = new Date(`${value}T00:00:00Z`);
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
        throw new Error(`${key} เป็นวันที่ไม่ถูกต้อง`);
      }
      return value;
    };

    const sortBy = str("sort_by", 40) || "created_at";
    const sortOrder = (str("sort_order", 4) || "desc").toLowerCase();

    if (!Object.hasOwn(CLAIM_SORT_COLUMNS, sortBy)) {
      throw new Error("sort_by ไม่ถูกต้อง");
    }
    if (!["asc", "desc"].includes(sortOrder)) {
      throw new Error("sort_order ไม่ถูกต้อง");
    }

    const status = num("status", 0, 7);
    if (status !== null && ![0, 1, 2, 3, 4, 5, 7].includes(status)) {
      throw new Error("status ไม่ถูกต้อง");
    }

    const dateFrom = date("date_from");
    const dateTo = date("date_to");

    if (dateFrom && dateTo && dateFrom > dateTo) {
      throw new Error("date_from ต้องไม่เกิน date_to");
    }

    const usesPage = raw.page !== undefined || raw.page_size !== undefined;

    const usesOffset = raw.limit !== undefined || raw.offset !== undefined;

    if (usesPage && usesOffset) {
      throw new Error("ห้ามใช้ page/page_size ร่วมกับ limit/offset");
    }

    let pagination = null;

    if (usesPage) {
      const page = num("page", 1, 100000) ?? 1;
      const size = num("page_size", 1, 100) ?? 10;

      pagination = {
        mode: "page",
        page,
        limit: size,
        offset: (page - 1) * size,
      };
    } else if (usesOffset) {
      pagination = {
        mode: "offset",
        limit: num("limit", 1, 100) ?? 50,
        offset: num("offset", 0, 2147483647) ?? 0,
      };
    }

    return {
      data: {
        q: str("q"),
        claimant: str("claimant"),
        typeId: num("type_id", 1, 2147483647),
        typeCode: str("type_code", 64),
        termId: num("term_id", 1, 2147483647),
        periodId: num("period_id", 1, 2147483647),
        status,
        dateFrom,
        dateTo,
        sortBy,
        sortOrder,
        pagination,
      },
    };
  } catch (err) {
    return { error: err.message };
  }
}

export const handler = async (event) => {
  const claims = event.requestContext?.authorizer?.claims;
  if (!claims?.sub) return respond(401, { message: "ต้องเข้าสู่ระบบก่อน" });

  try {
    // GET /api/claims
    if (event.httpMethod === "GET") {
      const params = event.queryStringParameters || {};
      const scope = params.scope || "mine";

      // ตรวจสิทธิ์ก่อนค้นหาข้อมูล
      if (scope === "review") {
        if (!isReviewer(claims) && !hasAnyGroup(claims, ["ADMIN"])) {
          return respond(403, {
            message: "ไม่มีสิทธิ์ดูคิวตรวจสอบ",
          });
        }
      } else if (scope === "report") {
        if (!canReport(claims)) {
          return respond(403, {
            message: "ไม่มีสิทธิ์ดูรายงาน",
          });
        }
      } else if (scope === "mine") {
        if (!isClaimant(claims)) {
          return respond(403, {
            message: "ไม่มีสิทธิ์ดูรายการคำร้อง",
          });
        }
      } else {
        return respond(400, {
          message: "scope ไม่ถูกต้อง",
        });
      }

      const parsed = parseClaimQuery(params);

      if (parsed.error) {
        return respond(400, {
          message: parsed.error,
        });
      }

      // review/report เห็นทุกคน ยกเว้น Draft
      // mine เห็นเฉพาะคำร้องของตัวเอง
      const cognitoSub =
        scope === "review" || scope === "report" ? null : claims.sub;

      return await queryClaims(cognitoSub, parsed.data);
    }

    // POST /api/claims/{id}/resend
    if (
      event.httpMethod === "POST" &&
      event.resource === "/api/claims/{id}/resend"
    ) {
      if (!isClaimant(claims))
        return respond(403, { message: "คุณไม่มีสิทธิ์ส่งคำร้อง" });
      return await resendClaim(
        claims.sub,
        getGroups(claims),
        event.pathParameters?.id,
        event.body,
      );
    }

    // POST /api/claims
    if (event.httpMethod === "POST" && event.resource === "/api/claims") {
      if (!isClaimant(claims))
        return respond(403, { message: "คุณไม่มีสิทธิ์สร้างคำร้อง" });
      return await createClaim(claims.sub, getGroups(claims), event.body);
    }

    // DELETE /api/claims
    if (event.httpMethod === "DELETE" && event.resource === "/api/claims") {
      if (!isClaimant(claims))
        return respond(403, { message: "คุณไม่มีสิทธิ์ลบคำร้อง" });
      return await deleteRequest(claims.sub, event.body);
    }

    return respond(405, { message: "ไม่รองรับ method นี้" });
  } catch (err) {
    // รายละเอียดเก็บใน CloudWatch เท่านั้น ไม่ส่งกลับให้ผู้ใช้
    console.error("DB error:", err.code, err.constraint, err.message);
    if (err.code === "23505")
      return respond(409, { message: "มีวันสอนซ้ำกันในคำร้อง" });
    if (
      ["23503", "23514", "22003", "22007", "22008", "22P02"].includes(err.code)
    )
      return respond(400, {
        message: "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบแล้วลองใหม่",
      });
    return respond(500, { message: "เกิดข้อผิดพลาด กรุณาลองใหม่" });
  }
};

async function attachAnomalyDetection(rows) {
  if (!rows.length) return;

  const { rows: contextRows } = await pool.query(
    `SELECT
       c.id,
       c.status,
       c.hour::float AS claim_hour,
       c.section_id,
       c.period_id,
       c.type_id,
       c.claimant_id,
       ss.hour::float AS quota_used,
       ss.max_hour::float AS quota_max,

       (SELECT COUNT(*)::int
        FROM claim_evidence ev
        WHERE ev.claim_id = c.id) AS evidence_count,

       (SELECT COUNT(*)::int
        FROM claim_date cd
        WHERE cd.claim_id = c.id) AS date_count,

       (SELECT to_char(cd.teach_date, 'YYYY-MM-DD')
        FROM claim_date cd
        JOIN academic_term t ON t.id = s.term_id
        WHERE cd.claim_id = c.id
          AND (
            cd.teach_date < t.start_date
            OR cd.teach_date > t.end_date
          )
        ORDER BY cd.teach_date
        LIMIT 1) AS outside_term_date,

       (SELECT json_build_object(
          'id', other.id,
          'date', to_char(other_date.teach_date, 'YYYY-MM-DD')
        )
        FROM claim_date self_date
        JOIN claim_date other_date
          ON other_date.teach_date = self_date.teach_date
        JOIN claim other
          ON other.id = other_date.claim_id
        WHERE self_date.claim_id = c.id
          AND other.id <> c.id
          AND other.claimant_id = c.claimant_id
          AND other.section_id = c.section_id
          AND other.status IN (1, 2, 3, 6)
        ORDER BY other.created_at, other.id
        LIMIT 1) AS duplicate_match

     FROM claim c
     JOIN section s ON s.id = c.section_id
     LEFT JOIN section_staff ss
       ON ss.section_id = c.section_id
      AND ss.user_id = c.claimant_id
     WHERE c.id = ANY($1::uuid[])`,
    [rows.map((row) => row.id)],
  );

  const contexts = new Map(contextRows.map((c) => [String(c.id), c]));

  const activeStatuses = new Set([1, 2, 3, 6]);

  for (const row of rows) {
    const c = contexts.get(String(row.id));
    if (!c) throw new Error("Claim context not found");

    const issues = [];

    const add = (id, type, severity, title, message, extra = {}) => {
      issues.push({ id, type, severity, title, message, ...extra });
    };

    if (c.status !== 0 && Number(c.evidence_count) === 0) {
      add(
        "MISSING_EVIDENCE",
        "MISSING_EVIDENCE",
        "warning",
        "ยังไม่ได้แนบหลักฐาน",
        "ไม่พบรายการเอกสารหลักฐานที่บันทึกกับคำร้องนี้",
      );
    }

    if (c.status !== 0 && Number(c.date_count) === 0) {
      add(
        "MISSING_DATES",
        "INCOMPLETE",
        "error",
        "ไม่พบวันที่สอน",
        "คำร้องนี้ไม่มีวันที่สอนในระบบ",
      );
    }

    if (c.status !== 0 && !(Number(c.claim_hour) > 0)) {
      add(
        "ZERO_HOURS",
        "INCOMPLETE",
        "error",
        "ชั่วโมงสอนไม่ถูกต้อง",
        "ชั่วโมงที่ขอเบิกต้องมากกว่า 0",
      );
    }

    if (
      c.status !== 0 &&
      (!c.claimant_id || !c.section_id || !c.period_id || !c.type_id)
    ) {
      add(
        "MISSING_REQUIRED_FIELDS",
        "INCOMPLETE",
        "error",
        "ข้อมูลคำร้องไม่ครบ",
        "ไม่พบข้อมูลผู้ยื่น รายวิชา รอบยื่น หรือประเภทค่าตอบแทน",
      );
    }

    if (activeStatuses.has(Number(c.status)) && c.duplicate_match) {
      add(
        "POTENTIAL_DUPLICATE",
        "DUPLICATE",
        "warning",
        "อาจเป็นคำร้องซ้ำ",
        `พบคำร้องอีกฉบับของผู้ยื่นและ Section เดียวกันในวันที่ ${c.duplicate_match.date}`,
        {
          targetId: c.duplicate_match.id,
          targetCode: c.duplicate_match.id,
        },
      );
    }

    if (c.outside_term_date) {
      add(
        "DATE_OUTSIDE_TERM",
        "INVALID_DATE",
        "warning",
        "วันที่สอนอยู่นอกภาคการศึกษา",
        `วันที่ ${c.outside_term_date} อยู่นอกช่วงภาคการศึกษา`,
      );
    }

    if (
      activeStatuses.has(Number(c.status)) &&
      c.quota_max !== null &&
      (Number(c.claim_hour) > Number(c.quota_max) ||
        Number(c.quota_used) > Number(c.quota_max))
    ) {
      add(
        "EXCEEDS_QUOTA",
        "EXCEEDS_QUOTA",
        "warning",
        "ควรตรวจสอบโควตาชั่วโมง",
        `คำร้อง ${Number(c.claim_hour)} ชม. / ใช้ไป ${Number(c.quota_used)} ชม. / เพดาน ${Number(c.quota_max)} ชม.`,
      );
    }

    row.anomalyDetection = {
      hasIssues: issues.length > 0,
      hasErrors: issues.some((x) => x.severity === "error"),
      hasWarnings: issues.some((x) => x.severity === "warning"),
      anomalies: issues,
      clean: issues.length === 0,
      summary: issues.map((x) => x.message).join(" | "),
    };
  }
}

// ---------------------------------------------------------------------
// GET: cognitoSub = null -> ทุกคน (ยกเว้นร่าง), มีค่า -> เฉพาะของตัวเอง
// ส่งเฉพาะฟิลด์ที่ services/claimMapper.js ใช้
// ---------------------------------------------------------------------
async function queryClaims(cognitoSub, opts) {
  const values = [cognitoSub];
  const where = [
    `(($1::uuid IS NULL AND c.status <> 0)
      OR c.claimant_id = $1::uuid)`,
  ];

  // ใช้ Parameterized SQL เพื่อป้องกัน SQL Injection
  const bind = (value) => {
    values.push(value);
    return `$${values.length}`;
  };

  // Search: Claim ID, ผู้ยื่น, วิชา, Note, ประเภท
  if (opts.q) {
    const p = bind(opts.q);
    where.push(`
      STRPOS(LOWER(CONCAT_WS(' ',
        c.id::text, u.name, co.code,
        co.name_th, co.name_en, c.note,
        ct.code, ct.name
      )), LOWER(${p}::text)) > 0
    `);
  }

  // Filter ผู้ยื่น
  if (opts.claimant) {
    const p = bind(opts.claimant);
    if (UUID_RE.test(opts.claimant)) {
      where.push(`c.claimant_id = ${p}::uuid`);
    } else {
      where.push(`
        STRPOS(LOWER(u.name), LOWER(${p}::text)) > 0
      `);
    }
  }

  // Compensation Type
  if (opts.typeId !== null) {
    where.push(`c.type_id = ${bind(opts.typeId)}::int`);
  }
  if (opts.typeCode) {
    where.push(`
      LOWER(ct.code) = LOWER(${bind(opts.typeCode)}::text)
    `);
  }

  // Academic Term
  if (opts.termId !== null) {
    where.push(`s.term_id = ${bind(opts.termId)}::int`);
  }

  // Submission Period
  if (opts.periodId !== null) {
    where.push(`c.period_id = ${bind(opts.periodId)}::int`);
  }

  // Claim Status
  if (opts.status !== null) {
    where.push(`c.status = ${bind(opts.status)}::smallint`);
  }

  // Date Range: อ้างอิงวันที่สอน
  if (opts.dateFrom || opts.dateTo) {
    const dateWhere = ["cd.claim_id = c.id"];

    if (opts.dateFrom) {
      dateWhere.push(`cd.teach_date >= ${bind(opts.dateFrom)}::date`);
    }
    if (opts.dateTo) {
      dateWhere.push(`cd.teach_date <= ${bind(opts.dateTo)}::date`);
    }

    where.push(`
      EXISTS (
        SELECT 1 FROM claim_date cd
        WHERE ${dateWhere.join(" AND ")}
      )
    `);
  }

  const joins = `
    FROM claim c
    JOIN app_user u
      ON u.cognito_sub = c.claimant_id
    JOIN compensation_type ct
      ON ct.id = c.type_id
    JOIN section s
      ON s.id = c.section_id
    JOIN course co
      ON co.id = s.course_id
    JOIN academic_term t
      ON t.id = s.term_id
    JOIN claim_period p
      ON p.id = c.period_id
    LEFT JOIN section_staff ss
      ON ss.section_id = c.section_id
     AND ss.user_id = c.claimant_id
  `;

  const whereSql = `WHERE ${where.join(" AND ")}`;

  // Sorting ใช้เฉพาะชื่อ Column จาก Whitelist
  const orderSql = `
    ORDER BY ${CLAIM_SORT_COLUMNS[opts.sortBy]}
      ${opts.sortOrder.toUpperCase()} NULLS LAST,
      c.id DESC
  `;

  let paginationSql = "";
  const dataParams = [...values];

  if (opts.pagination) {
    const limitParam = dataParams.push(opts.pagination.limit);
    const offsetParam = dataParams.push(opts.pagination.offset);

    paginationSql = `
      LIMIT $${limitParam}::int
      OFFSET $${offsetParam}::bigint
    `;
  }

  const { rows } = await pool.query(
    `SELECT
       c.id,
       u.name AS claimant_name,
       ss.role AS claimant_role,
       c.status,
       c.type_id,
       ct.code AS type_code,
       ct.name AS compensation_type,
       COALESCE(d.dates, '[]') AS date,
       c.hour::float AS hour,
       ct.hourly_rate::float AS rate,
       (c.hour * ct.hourly_rate)::float AS amount,
       c.note,
       c.submitted_at,
       c.created_at,
       c.section_id,
       co.code AS course_code,
       co.name_th AS course_name,
       co.name_en AS course_name_en,
       s.term_id AS academic_term,
       t.semester || '/' || t.year AS term,
       c.period_id,
       p.month AS period_month
     ${joins}
     LEFT JOIN LATERAL (
       SELECT json_agg(
         json_build_object(
           'date', to_char(cd.teach_date, 'YYYY-MM-DD')
         ) ORDER BY cd.teach_date
       ) AS dates
       FROM claim_date cd
       WHERE cd.claim_id = c.id
     ) d ON true
     ${whereSql}
     ${orderSql}
     ${paginationSql}`,
    dataParams,
  );

  await attachAnomalyDetection(rows);

  // ไม่ส่ง Pagination: คงรูปแบบเดิม
  if (!opts.pagination) {
    return respond(200, {
      count: rows.length,
      claims: rows,
    });
  }

  // นับจำนวนที่ตรงกับ Filters ทั้งหมด
  const { rows: countRows } = await pool.query(
    `SELECT COUNT(*)::int AS total
     ${joins}
     ${whereSql}`,
    values,
  );

  const total = countRows[0].total;
  const pg = opts.pagination;

  const result = {
    count: rows.length,
    total,
    limit: pg.limit,
    offset: pg.offset,
    claims: rows,
  };

  // Metadata สำหรับ page/page_size
  if (pg.mode === "page") {
    result.pagination = {
      page: pg.page,
      page_size: pg.limit,
      total,
      total_pages: Math.ceil(total / pg.limit),
    };
  }

  return respond(200, result);
}

// ---------------------------------------------------------------------
// ตรวจข้อมูลคำร้อง (ใช้ร่วมกันทั้งสร้างใหม่และส่งใหม่)
// คืน { error } ถ้าไม่ผ่าน หรือ { data } ถ้าผ่าน
// ---------------------------------------------------------------------
async function validateClaim(cognitoSub, body, excludeClaimId = null) {
  const academicTerm = toInt(body.academic_term);
  const periodId = toInt(body.period_id);
  const sectionId = toInt(body.section_id);

  // date: ["YYYY-MM-DD", ...] หรือ [{ date: "YYYY-MM-DD" }, ...]
  const items = Array.isArray(body.date) ? body.date : [];
  const dates = items.map((i) => (typeof i === "string" ? i : i?.date));
  // hour = ชั่วโมงรวม (ใหม่) ถ้าไม่ส่งมา รวมจาก date[].hour แบบเก่า
  const hour =
    body.hour !== undefined && body.hour !== null
      ? Number(body.hour)
      : items.reduce((sum, i) => sum + Number(i?.hour), 0);
  const note =
    typeof body.note === "string" && body.note.trim() ? body.note.trim() : null;
  // type_id = compensation_type.id ที่เลือกใน dropdown (ไม่ส่ง -> TEACHING)
  const hasTypeId =
    body.type_id !== undefined && body.type_id !== null && body.type_id !== "";
  const typeId = hasTypeId ? toInt(body.type_id) : null;

  if (hasTypeId && !typeId)
    return {
      error: respond(400, { message: "ประเภทค่าตอบแทนไม่ถูกต้อง" }),
    };
  if (!academicTerm || !periodId || !sectionId)
    return {
      error: respond(400, {
        message: "กรุณาเลือกภาคการศึกษา รอบ และรายวิชาให้ครบ",
      }),
    };
  if (items.length === 0)
    return {
      error: respond(400, { message: "ต้องระบุวันที่สอนอย่างน้อย 1 วัน" }),
    };
  if (
    !Number.isFinite(hour) ||
    hour <= 0 ||
    hour > 9999.99 ||
    Math.abs(hour * 100 - Math.round(hour * 100)) > 1e-6
  )
    return {
      error: respond(400, {
        message: "ชั่วโมงสอนรวมต้องมากกว่า 0 และมีทศนิยมไม่เกิน 2 ตำแหน่ง",
      }),
    };
  if (
    !dates.every((d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d))
  )
    return {
      error: respond(400, { message: "วันที่ต้องอยู่ในรูปแบบ YYYY-MM-DD" }),
    };
  if (new Set(dates).size !== dates.length)
    return { error: respond(400, { message: "มีวันที่สอนซ้ำกัน" }) };
  const {
    rows: [chk],
  } = await pool.query(
    `SELECT s.term_id AS section_term,
            p.term_id AS period_term,
            (p.status = 1 AND now() BETWEEN p.open_at AND p.close_at) AS period_open,
            ss.role   AS staff_role,
            -- รอบที่ผูก section ไว้ (claim_period_section) → เบิกได้เฉพาะ section ในรายการ · ไม่มีแถว = ทุก section
            (NOT EXISTS (SELECT 1 FROM claim_period_section cps WHERE cps.period_id = $2)
              OR EXISTS (SELECT 1 FROM claim_period_section cps
                          WHERE cps.period_id = $2 AND cps.section_id = $1)) AS section_in_period,
            (ss.max_hour - ss.hour)::float AS remaining_hour,
            (SELECT bool_and(d BETWEEN t.start_date AND t.end_date)
               FROM unnest($3::date[]) AS d) AS date_in_term,
            ct.id     AS type_id,
            -- วันสอนซ้ำกับคำร้องอื่นของตัวเอง (วิชาเดียวกัน) ที่ยังใช้งานอยู่: 1 รอตรวจ, 2 รออนุมัติ, 3 อนุมัติ
            -- รวมไว้ใน query นี้เพื่อลดการเรียก DB 1 รอบ แต่ยังรายงานผลหลังเช็กสิทธิ์เหมือนเดิม
            (SELECT array_agg(to_char(cd.teach_date, 'YYYY-MM-DD') ORDER BY cd.teach_date)
               FROM claim_date cd
               JOIN claim c ON c.id = cd.claim_id
              WHERE c.claimant_id = $4::uuid
                AND c.section_id  = $1
                AND c.status IN (1, 2, 3)
                AND ($7::uuid IS NULL OR c.id <> $7::uuid)
                AND cd.teach_date = ANY($3::date[])) AS dup_dates
       FROM (SELECT 1) AS x
       LEFT JOIN section s         ON s.id = $1
       LEFT JOIN academic_term t   ON t.id = s.term_id
       LEFT JOIN claim_period p    ON p.id = $2
       LEFT JOIN section_staff ss  ON ss.section_id = s.id AND ss.user_id = $4::uuid
       LEFT JOIN compensation_type ct
              ON ct.id = COALESCE($5::int, (SELECT id FROM compensation_type WHERE code = $6 LIMIT 1))`,
    [
      sectionId,
      periodId,
      dates,
      cognitoSub,
      typeId,
      DEFAULT_TYPE_CODE,
      excludeClaimId,
    ],
  );

  if (chk.type_id == null)
    return {
      error: respond(400, { message: "ไม่พบประเภทค่าตอบแทนที่เลือก" }),
    };
  if (chk.section_term == null || chk.period_term == null)
    return { error: respond(400, { message: "ไม่พบรอบหรือรายวิชาที่เลือก" }) };
  if (
    Number(chk.section_term) !== academicTerm ||
    Number(chk.period_term) !== academicTerm
  )
    return {
      error: respond(400, {
        message: "รายวิชาหรือรอบที่เลือกไม่ได้อยู่ในภาคการศึกษานี้",
      }),
    };
  if (!chk.period_open)
    return {
      error: respond(400, { message: "รอบนี้ไม่ได้เปิดรับคำร้องอยู่" }),
    };
  if (!chk.section_in_period)
    return {
      error: respond(400, { message: "รอบนี้ไม่ได้เปิดให้เบิกสำหรับรายวิชา/section นี้" }),
    };
  if (!chk.date_in_term)
    return {
      error: respond(400, { message: "วันที่สอนไม่อยู่ในช่วงภาคการศึกษานี้" }),
    };

  // เช็คสิทธิ์ก่อนบอกชั่วโมงคงเหลือ -> คนนอก section ไม่เห็นข้อมูลของ section
  if (!chk.staff_role)
    return {
      error: respond(403, {
        message: "คุณไม่ได้เป็นผู้สอนหรือผู้ช่วยสอนของ section นี้",
      }),
    };
  if (chk.remaining_hour != null && hour > Number(chk.remaining_hour))
    return {
      error: respond(400, {
        message: `ชั่วโมงเกินที่เหลือของ section (เหลือ ${chk.remaining_hour} ชม.)`,
      }),
    };

  // ไม่มี uq_claim_one_per_month แล้ว -> กันวันสอนซ้ำกับคำร้องอื่นของตัวเอง (วิชาเดียวกัน)
  // นับเฉพาะที่ยังใช้งานอยู่: 1 รอตรวจ, 2 รออนุมัติ, 3 อนุมัติ (คำนวณไว้แล้วใน dup_dates ของ query ด้านบน)
  const dup = chk.dup_dates ?? [];
  if (dup.length > 0)
    return {
      error: respond(409, {
        message: `วันสอนซ้ำกับคำร้องอื่นที่ยื่นไปแล้ว: ${dup.join(", ")}`,
      }),
    };

  return {
    data: { periodId, sectionId, typeId: chk.type_id, dates, hour, note },
  };
}

// ---------------------------------------------------------------------
// จองชั่วโมงของผู้ยื่นใน section (ตัวนับ section_staff.hour) ภายใน transaction เดียวกับคำร้อง
// UPDATE เดียว เช็ก max_hour พร้อมกัน -> ไม่เกิดช่วงชิงกันระหว่างหลายคนยื่นพร้อมกัน
// คืน true ถ้าจองได้, false ถ้าเกิน max_hour
// ---------------------------------------------------------------------
async function reserveHours(client, sectionId, cognitoSub, hour) {
  const { rowCount } = await client.query(
    `UPDATE section_staff SET hour = hour + $3::numeric
      WHERE section_id = $1 AND user_id = $2::uuid AND hour + $3::numeric <= max_hour`,
    [sectionId, cognitoSub, hour],
  );
  return rowCount === 1;
}

// ---------------------------------------------------------------------
// POST /api/claims : สร้างคำร้อง
// Body: { academic_term, period_id, section_id, type_id?, status: 0|1, date: [...], note }
//   type_id = compensation_type.id (ไม่ส่ง -> TEACHING)
// Response: { id, status, hour, submitted_at, created_at }
// ---------------------------------------------------------------------
async function createClaim(cognitoSub, groups, rawBody) {
  const body = parseBody(rawBody);
  if (!body) return respond(400, { message: "รูปแบบ JSON ไม่ถูกต้อง" });

  const status =
    body.status === undefined || body.status === null ? 0 : Number(body.status);
  if (status !== 0 && status !== 1)
    return respond(400, { message: "status ต้องเป็น 0 (ร่าง) หรือ 1 (ยื่น)" });

  const { error, data } = await validateClaim(cognitoSub, body);
  if (error) return error;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // บันทึกคำร้องและวันสอนใน statement เดียว (data-modifying CTE) ลดการเรียก DB 1 รอบ
    // ถ้าส่วนใดล้ม ทั้ง statement ล้มเหมือนเดิม และยังอยู่ใน transaction เดียวกัน
    const {
      rows: [created],
    } = await client.query(
      `WITH new_claim AS (
         INSERT INTO claim (claimant_id, period_id, type_id, section_id, status, hour, note, submitted_at)
         VALUES ($1::uuid, $2, $3, $4, $5::smallint, $6::numeric, $7,
                 CASE WHEN $5::smallint = 1 THEN now() END)
         RETURNING id, status, submitted_at, created_at
       ), new_dates AS (
         INSERT INTO claim_date (claim_id, teach_date)
         SELECT new_claim.id, t.d FROM new_claim, unnest($8::date[]) AS t(d)
       )
       SELECT id, status, submitted_at, created_at FROM new_claim`,
      [
        cognitoSub,
        data.periodId,
        data.typeId,
        data.sectionId,
        status,
        data.hour,
        data.note,
        data.dates,
      ],
    );

    // ร่าง (0) ยังไม่จองชั่วโมง จองเมื่อยื่น (1)
    if (
      status === 1 &&
      !(await reserveHours(client, data.sectionId, cognitoSub, data.hour))
    ) {
      await client.query("ROLLBACK");
      return respond(400, { message: "ชั่วโมงเกินที่เหลือของ section" });
    }

    await writeAuditLog(client, {
      claimId: created.id,
      action: status === 0 ? "CREATE" : "SUBMIT",
      actorSub: cognitoSub,
      groups,
      fromStatus: null,
      toStatus: status,
    });

    await client.query("COMMIT");
    return respond(201, { ...created, hour: data.hour });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------
// POST /api/claims/{id}/resend : แก้คำร้องที่ถูกส่งคืน (5) แล้วยื่นใหม่ (1)
//   หรือแก้แบบร่าง (0) บนคำร้องเดิม เพื่อให้ไฟล์ที่เคยแนบไว้ยังอยู่
//     - body.status = 0 → บันทึกเป็นร่างต่อ (ไม่จองชั่วโมง)
//     - อย่างอื่น     → ยื่น (1) และจองชั่วโมง
// Body: { academic_term, period_id, section_id, date: [...], note, status? }
// Response: { id, status, hour, submitted_at, created_at }
// ---------------------------------------------------------------------
async function resendClaim(cognitoSub, groups, claimId, rawBody) {
  if (!UUID_RE.test(claimId ?? ""))
    return respond(400, { message: "claim id ไม่ถูกต้อง" });

  const body = parseBody(rawBody);
  if (!body) return respond(400, { message: "รูปแบบ JSON ไม่ถูกต้อง" });

  // ต้องเป็นของตัวเอง และอยู่สถานะส่งคืนแก้ไข
  const {
    rows: [old],
  } = await pool.query(
    "SELECT status FROM claim WHERE id = $1::uuid AND claimant_id = $2::uuid",
    [claimId, cognitoSub],
  );
  if (!old) return respond(404, { message: "ไม่พบคำร้องนี้" });
  if (old.status !== 5 && old.status !== 0)
    return respond(409, {
      message: "ส่งใหม่ได้เฉพาะแบบร่างหรือคำร้องที่ถูกส่งคืนแก้ไข",
    });

  // แบบร่างที่ยังเลือก "บันทึกร่าง" → คงสถานะ 0 · นอกนั้นยื่น (1)
  const nextStatus = old.status === 0 && Number(body.status) === 0 ? 0 : 1;

  const { error, data } = await validateClaim(cognitoSub, body, claimId);
  if (error) return error;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // status = old.status ใน WHERE กันกรณีสถานะเปลี่ยนระหว่างทาง
    const {
      rows: [updated],
    } = await client.query(
      `UPDATE claim
          SET period_id = $3, section_id = $4, note = $5, hour = $6::numeric,
              type_id = $7, status = $9::smallint,
              submitted_at = CASE WHEN $9::smallint = 1 THEN now() ELSE submitted_at END
        WHERE id = $1::uuid AND claimant_id = $2::uuid AND status = $8::smallint
        RETURNING id, status, submitted_at, created_at`,
      [
        claimId,
        cognitoSub,
        data.periodId,
        data.sectionId,
        data.note,
        data.hour,
        data.typeId,
        old.status,
        nextStatus,
      ],
    );
    if (!updated) {
      await client.query("ROLLBACK");
      return respond(409, {
        message: "สถานะของคำร้องเปลี่ยนไปแล้ว กรุณาโหลดใหม่",
      });
    }

    // วันสอน: ลบชุดเดิม แล้วใส่ชุดใหม่
    await client.query("DELETE FROM claim_date WHERE claim_id = $1", [claimId]);
    await client.query(
      `INSERT INTO claim_date (claim_id, teach_date)
       SELECT $1, d FROM unnest($2::date[]) AS t(d)`,
      [claimId, data.dates],
    );

    // คำร้องสถานะ 5 ไม่นับในตัวนับ -> จองชั่วโมงใหม่ตอนส่งใหม่
    // แบบร่าง (0) ยังไม่จองชั่วโมง จองเมื่อยื่น (1) เหมือนตอนสร้าง
    if (
      nextStatus === 1 &&
      !(await reserveHours(client, data.sectionId, cognitoSub, data.hour))
    ) {
      await client.query("ROLLBACK");
      return respond(400, { message: "ชั่วโมงเกินที่เหลือของ section" });
    }

    await writeAuditLog(client, {
      claimId: updated.id,
      action:
        old.status === 5 ? "RESUBMIT" : nextStatus === 1 ? "SUBMIT" : "UPDATE",
      actorSub: cognitoSub,
      groups,
      fromStatus: old.status,
      toStatus: nextStatus,
    });

    await client.query("COMMIT");
    return respond(200, { ...updated, hour: data.hour });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------
// DELETE /api/claims : ลบได้เฉพาะร่างของตัวเอง  Body: { id }
// ---------------------------------------------------------------------
async function deleteRequest(cognitoSub, rawBody) {
  const body = parseBody(rawBody);
  if (!body || !UUID_RE.test(body.id ?? ""))
    return respond(400, { message: "claim id ไม่ถูกต้อง" });

  const { rows } = await pool.query(
    `DELETE FROM claim
      WHERE claimant_id = $1::uuid AND id = $2::uuid AND status = 0
      RETURNING id`,
    [cognitoSub, body.id],
  );

  if (rows.length === 0)
    return respond(404, { message: "ไม่พบแบบร่าง หรือคำขอนี้ไม่สามารถลบได้" });
  return respond(200, { id: rows[0].id, message: "ลบแบบร่างเรียบร้อยแล้ว" });
}
