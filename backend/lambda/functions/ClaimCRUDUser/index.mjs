// =====================================================================
// CS361 - POST /api/auth/me (GRP05-ClaimCRUDUser)
//
// Frontend เรียกทันทีหลัง login สำเร็จ (และเรียกซ้ำได้ทุกครั้งที่เปิดแอป)
//   1) อ่านข้อมูลผู้ใช้จาก JWT ที่ API Gateway (Cognito authorizer) ตรวจแล้ว
//   2) ถ้ามี app_user ที่ username (email) ตรงกันแต่ cognito_sub ต่างจาก token (เช่น ย้ายไป pool ใหม่)
//      -> อัปเดต cognito_sub เป็นค่าใหม่ก่อน (เฉพาะ email_verified)
//   3) upsert ลง app_user  -> ครั้งแรกสร้างแถวใหม่, ครั้งต่อไปอัปเดตชื่อ/email
//   4) คืนโปรไฟล์ + กลุ่ม (บทบาท) + ข้อมูลส่วนตัว (profile) ให้ frontend
//
// แก้ข้อมูลส่วนตัวของตัวเอง: POST /api/auth/me พร้อม body { "profile": { ... } }
//   - ยังไม่เคยบันทึก (profile_completed_at = NULL): กรอก phone, faculty, department,
//     bank_name, bank_account_no ได้ 1 ครั้ง (ต้องกรอก 4 ช่องหลังครบ) แล้วระบบล็อก
//   - บันทึกแล้ว: แก้ได้เฉพาะ phone ช่องอื่นต้องให้ผู้ดูแลระบบแก้ (ตอบ 403)
//   - ชื่อ / staff_id / student_id ผู้ดูแลระบบเป็นคนกำหนดเท่านั้น
//
// ต้องตั้ง Authorization ของ method นี้เป็น Cognito authorizer
// ไม่อย่างนั้น event จะไม่มี claims และจะตอบ 401
//
// Environment variables:
//   DATABASE_URL = postgres://claims_admin:<PASSWORD>@<RDS_ENDPOINT>:5432/claims
// อยู่ใน VPC เดียวกับ RDS (security group: cs361-lambda-sg)
// =====================================================================
import pg from "pg";
import {
  USER_ALWAYS_FIELDS,
  USER_ONCE_FIELDS,
  disallowedFields,
  normalizeProfileFields,
  toProfile,
} from "./profile.mjs";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }, // dev: เข้ารหัสแต่ไม่ตรวจ CA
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

const respond = (statusCode, body) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
  },
  body: JSON.stringify(body),
});

// REST API ส่ง cognito:groups มาเป็น string (เช่น "TEACHER" หรือ "[TEACHER, STAFF]")
// บางกรณีเป็น array -> รองรับทั้งสองแบบ
const parseGroups = (g) => {
  if (!g) return [];
  if (Array.isArray(g)) return g;
  return String(g)
    .replace(/^\[|\]$/g, "")
    .split(/[\s,]+/)
    .filter(Boolean);
};

const PROFILE_COLUMNS = `staff_id, student_id, phone, faculty, department,
                         bank_name, bank_account_no, profile_completed_at`;

// บันทึกข้อมูลส่วนตัวของตัวเอง (อยู่ใน transaction เดียวกับ upsert ด้านบน แถวถูกล็อกแล้ว)
// คืน { row } เมื่อสำเร็จ หรือ { status, error } เมื่อไม่ผ่าน
async function saveOwnProfile(client, sub, current, input) {
  const locked = Boolean(current.profile_completed_at);
  const allowed = locked
    ? USER_ALWAYS_FIELDS
    : [...USER_ALWAYS_FIELDS, ...USER_ONCE_FIELDS];

  const blocked = disallowedFields(input, allowed);
  if (blocked.length) {
    return {
      status: 403,
      error: {
        message: locked
          ? "บันทึกข้อมูลส่วนตัวไปแล้ว แก้ไขได้เฉพาะเบอร์โทรศัพท์ ส่วนอื่นกรุณาติดต่อผู้ดูแลระบบ"
          : "ชื่อและรหัสบุคลากร/นักศึกษา ผู้ดูแลระบบเป็นผู้กำหนด",
        fields: blocked,
      },
    };
  }

  const { values, errors } = normalizeProfileFields(input, allowed);
  if (Object.keys(errors).length) {
    return { status: 400, error: { message: "ข้อมูลส่วนตัวไม่ถูกต้อง", errors } };
  }

  if (!locked) {
    const missing = USER_ONCE_FIELDS.filter((field) => !values[field]);
    if (missing.length) {
      return {
        status: 400,
        error: {
          message: "กรุณากรอกคณะ สาขาวิชา ธนาคาร และเลขบัญชีให้ครบก่อนบันทึก",
          fields: missing,
        },
      };
    }
  }

  const fields = Object.keys(values);
  if (!fields.length) return { row: {} };

  const sets = fields.map((field, i) => `${field} = $${i + 2}`);
  if (!locked) sets.push("profile_completed_at = now()");

  const { rows } = await client.query(
    `UPDATE app_user SET ${sets.join(", ")}
      WHERE cognito_sub = $1
      RETURNING ${PROFILE_COLUMNS}`,
    [sub, ...fields.map((field) => values[field])],
  );

  console.info(
    JSON.stringify({
      event: locked ? "user.profile.phone_updated" : "user.profile.completed",
      actor_sub: sub,
      fields,
    }),
  );
  return { row: rows[0] };
}

export const handler = async (event) => {
  const c = event.requestContext?.authorizer?.claims;
  if (!c?.sub) {
    return respond(401, {
      message:
        "ไม่พบข้อมูลผู้ใช้ใน token (method นี้ต้องใช้ Cognito authorizer)",
    });
  }

  let profileInput = null;
  if (event.httpMethod === "POST" && event.body) {
    try {
      profileInput = JSON.parse(event.body)?.profile ?? null;
    } catch {
      return respond(400, { message: "JSON ไม่ถูกต้อง" });
    }
    if (profileInput !== null && (typeof profileInput !== "object" || Array.isArray(profileInput))) {
      return respond(400, { message: "ข้อมูลส่วนตัวไม่ถูกต้อง" });
    }
  }

  const username = c.email ?? c["cognito:username"];
  const name =
    c.name ||
    [c.given_name, c.family_name].filter(Boolean).join(" ") ||
    username;

  let client;
  try {
    client = await pool.connect();
    await client.query("BEGIN");

    // ย้าย pool / สร้าง user ใหม่ใน Cognito -> sub เปลี่ยน แต่ username (email) เดิม
    // อัปเดต cognito_sub ของแถวเดิมเป็นค่าใหม่ (claim / section_staff ตามด้วย ON UPDATE CASCADE)
    // ทำเฉพาะเมื่อ email ผ่านการยืนยันแล้ว กันคนสมัครด้วย email คนอื่นแล้วสวมสิทธิ์
    const emailVerified =
      c.email_verified === true || c.email_verified === "true";
    if (emailVerified && username) {
      await client.query(
        `UPDATE app_user
            SET cognito_sub = $1::uuid
          WHERE lower(username) = lower($2)
            AND cognito_sub <> $1::uuid`,
        [c.sub, username],
      );
    }

    const { rows } = await client.query(
      `INSERT INTO app_user (cognito_sub, username, name)
       VALUES ($1, $2, $3)
       ON CONFLICT (cognito_sub) DO UPDATE
         SET username  = EXCLUDED.username,
             name      = EXCLUDED.name,
             synced_at = now()
       RETURNING cognito_sub, username, name, created_at,
                 (xmax = 0) AS first_login,
                 staff_id, student_id, phone, faculty, department,
                 bank_name, bank_account_no, profile_completed_at`,
      [c.sub, username, name],
    );
    let row = rows[0];

    if (profileInput) {
      const result = await saveOwnProfile(client, c.sub, row, profileInput);
      if (result.error) {
        await client.query("ROLLBACK");
        return respond(result.status, result.error);
      }
      row = { ...row, ...result.row };
    }

    await client.query("COMMIT");
    const { staff_id, student_id, phone, faculty, department,
            bank_name, bank_account_no, profile_completed_at, ...user } = row;
    return respond(200, {
      ...user,
      groups: parseGroups(c["cognito:groups"]),
      profile: toProfile(row),
    });
  } catch (err) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }
    console.error("DB error:", err.code, err.constraint, err.message);
    if (err.code === "23514") {
      return respond(400, { message: "ข้อมูลส่วนตัวไม่ผ่านเงื่อนไข กรุณาตรวจสอบอีกครั้ง" });
    }
    return respond(500, { message: "บันทึกข้อมูลผู้ใช้ไม่สำเร็จ" });
  } finally {
    client?.release();
  }
};
