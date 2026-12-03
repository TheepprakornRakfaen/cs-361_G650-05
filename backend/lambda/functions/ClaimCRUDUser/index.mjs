// =====================================================================
// CS361 - POST /api/auth/me (GRP05-ClaimCRUDUser)
//
// Frontend เรียกทันทีหลัง login สำเร็จ (และเรียกซ้ำได้ทุกครั้งที่เปิดแอป)
//   1) อ่านข้อมูลผู้ใช้จาก JWT ที่ API Gateway (Cognito authorizer) ตรวจแล้ว
//   2) ถ้ามี app_user ที่ username (email) ตรงกันแต่ cognito_sub ต่างจาก token (เช่น ย้ายไป pool ใหม่)
//      -> อัปเดต cognito_sub เป็นค่าใหม่ก่อน (เฉพาะ email_verified)
//   3) upsert ลง app_user  -> ครั้งแรกสร้างแถวใหม่, ครั้งต่อไปอัปเดตชื่อ/email
//   4) คืนโปรไฟล์ + กลุ่ม (บทบาท) ให้ frontend
//
// ต้องตั้ง Authorization ของ method นี้เป็น Cognito authorizer
// ไม่อย่างนั้น event จะไม่มี claims และจะตอบ 401
//
// Environment variables:
//   DATABASE_URL = postgres://claims_admin:<PASSWORD>@<RDS_ENDPOINT>:5432/claims
// อยู่ใน VPC เดียวกับ RDS (security group: cs361-lambda-sg)
// =====================================================================
import pg from "pg";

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

export const handler = async (event) => {
  const c = event.requestContext?.authorizer?.claims;
  if (!c?.sub) {
    return respond(401, {
      message:
        "ไม่พบข้อมูลผู้ใช้ใน token (method นี้ต้องใช้ Cognito authorizer)",
    });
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
                 (xmax = 0) AS first_login`,
      [c.sub, username, name],
    );

    await client.query("COMMIT");
    return respond(200, {
      ...rows[0],
      groups: parseGroups(c["cognito:groups"]),
    });
  } catch (err) {
    if (client) {
      await client.query("ROLLBACK").catch(() => {});
    }
    console.error("DB error:", err.code, err.constraint, err.message);
    return respond(500, { message: "บันทึกข้อมูลผู้ใช้ไม่สำเร็จ" });
  } finally {
    client?.release();
  }
};
