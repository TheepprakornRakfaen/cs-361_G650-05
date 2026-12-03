// =====================================================================
// CS361 - Admin Master Data API : จัดการรายวิชา/section และผู้สอนประจำ section
// เฉพาะกลุ่ม ADMIN
//
// API Gateway: resource เดียว /api/admin/{proxy+} (ANY, Cognito authorizer, Lambda proxy)
//
//   GET    /api/admin/users                      -> ผู้ใช้ Cognito + staff_roles / section_count ที่ซิงก์แล้ว
//   POST   /api/admin/users                      -> สร้างบัญชี Cognito พร้อม role groups
//          { email, name, roles, staff_id?, student_id? }  (สร้างแถว app_user ทันที)
//   PUT    /api/admin/users/{user_id}/roles      -> แทนที่ role groups ที่ระบบจัดการ
//   PATCH  /api/admin/users/{user_id}            -> แก้ชื่อแสดงผล และ/หรือข้อมูลส่วนตัว
//          { name?, staff_id?, student_id?, phone?, faculty?, department?,
//            bank_name?, bank_account_no?, profile_locked? }
//          profile_locked = false ปลดล็อกให้ผู้ใช้กรอกข้อมูลส่วนตัวได้อีก 1 ครั้ง
//   PUT    /api/admin/users/{user_id}/status      -> เปิด/ปิดบัญชี
//   POST   /api/admin/users/{user_id}/invitation -> ส่งคำเชิญใหม่
//   POST   /api/admin/periods                    -> เพิ่มรอบการยื่นใน claim_period
//          { term_id, month, open_at, close_at, status?, section_ids? }
//          section_ids = section ที่เปิดให้เบิกในรอบนี้ (ว่าง/ไม่ส่ง = ทุก section ในภาค)
//   PATCH  /api/admin/periods/{id}               -> แก้ไขวันเปิด-ปิด / สถานะรอบ / section_ids
//   DELETE /api/admin/periods/{id}               -> ลบรอบ (ต้องยังไม่มีคำขอเบิกอ้างถึง)
//   POST   /api/admin/sections                   -> เพิ่ม section (สร้าง/อัปเดต course ตาม code)
//          { course_code, course_name_th, course_name_en?, term_id, section_no }
//   DELETE /api/admin/sections/{id}              -> ลบ section (ต้องไม่มีคำขอเบิกอ้างถึง)
//   GET    /api/admin/section-staff?section_id=  -> ผู้สอนใน section
//   PUT    /api/admin/section-staff              -> เพิ่ม/แก้ผู้สอน (upsert)
//          { section_id, user_id, role: INSTRUCTOR|TA, max_hour }
//   DELETE /api/admin/section-staff              -> นำผู้สอนออก (ต้องยังไม่มีชั่วโมงที่เบิก)
//          { section_id, user_id }
//   POST   /api/admin/compensation-types         -> เพิ่มประเภทค่าตอบแทน { code, name, hourly_rate }
//   PATCH  /api/admin/compensation-types/{id}    -> แก้ชื่อ / อัตราต่อชั่วโมง
//   DELETE /api/admin/compensation-types/{id}    -> ลบ (ต้องยังไม่มีคำขอเบิกใช้ประเภทนี้)
//   POST   /api/admin/terms                      -> เพิ่มภาคการศึกษา { year, semester, start_date, end_date }
//   PATCH  /api/admin/terms/{id}                 -> แก้วันเริ่ม/สิ้นสุดภาค
//   DELETE /api/admin/terms/{id}                 -> ลบ (ต้องยังไม่มี section หรือรอบการยื่นอ้างถึง)
//   GET    /api/admin/settings                   -> กฎ/การตั้งค่าระบบ (ทุกบทบาทที่ล็อกอินอ่านได้)
//   PUT    /api/admin/settings                   -> บันทึกกฎ/การตั้งค่าระบบ (ADMIN) { rules: {...} }
//
// Environment variables:
//   DATABASE_URL = postgres://claim_admin:<PASSWORD>@<RDS_ENDPOINT>:5432/claims
//   COGNITO_USER_POOL_ID = User Pool ที่ใช้จัดการ role groups
// =====================================================================
import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminAddUserToGroupCommand,
  AdminListGroupsForUserCommand,
  AdminRemoveUserFromGroupCommand,
  AdminUpdateUserAttributesCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  ListUsersInGroupCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import pg from "pg";
import {
  MANAGED_ROLE_GROUPS,
  normalizeRequestedRoles,
  planRoleGroupChanges,
  rolesFromGroups,
  wouldRemoveLastAdmin,
} from "./roleGroups.mjs";
import { normalizeNewUser, normalizeUserName } from "./userAccounts.mjs";
import { ADMIN_FIELDS, normalizeProfileFields, toProfile } from "./userProfile.mjs";
import { normalizePeriodCreate, normalizePeriodPatch } from "./periods.mjs";
import {
  normalizeCompTypeCreate,
  normalizeCompTypePatch,
  normalizeTermCreate,
  normalizeTermPatch,
  normalizeRules,
} from "./masterData.mjs";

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
const cognito = new CognitoIdentityProviderClient({});
const userPoolId = process.env.COGNITO_USER_POOL_ID;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STAFF_ROLES = ["INSTRUCTOR", "TA"];

async function cognitoRequest(command) {
  if (!userPoolId) {
    const error = new Error("COGNITO_USER_POOL_ID is not configured");
    error.cognitoError = true;
    throw error;
  }

  try {
    return await cognito.send(command);
  } catch (cause) {
    console.error(
      "Cognito request failed:",
      cause.name,
      cause.$metadata?.httpStatusCode,
      command.constructor?.name,
      cause.message,
    );
    const error = new Error("Cognito request failed", { cause });
    error.cognitoError = true;
    throw error;
  }
}

const respond = (statusCode, body) => ({
  statusCode,
  headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Allow-Methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
  },
  body: JSON.stringify(body),
});

const getGroups = (claims) => {
  const raw = claims?.["cognito:groups"];
  if (Array.isArray(raw)) return raw;
  return String(raw ?? "")
    .replace(/[\[\]"']/g, "")
    .split(/[,\s]+/)
    .filter(Boolean);
};

const toInt = (v) =>
  Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null;

const parseBody = (event) => {
  try {
    return event.body ? JSON.parse(event.body) : {};
  } catch {
    return null;
  }
};

export const handler = async (event) => {
  if (event.httpMethod === "OPTIONS") return respond(204, {});

  const claims = event.requestContext?.authorizer?.claims;
  if (!claims?.sub) return respond(401, { message: "ต้องเข้าสู่ระบบก่อน" });

  // proxy = "sections", "section-staff", "users", "users/{id}/{action}"
  const parts = String(event.pathParameters?.proxy ?? "")
    .split("/")
    .filter(Boolean);
  const route = `${event.httpMethod} ${parts[0] ?? ""}`;

  // กฎ/การตั้งค่าระบบ: ทุกบทบาทอ่านได้ (หน้าเว็บใช้ตรวจความผิดปกติและทำรายงาน) แก้ได้เฉพาะ ADMIN
  if (route === "GET settings" && parts.length === 1) {
    try {
      return await getSettings();
    } catch (err) {
      console.error("DB error:", err.code, err.message);
      return respond(500, { message: "โหลดการตั้งค่าไม่สำเร็จ" });
    }
  }

  if (!getGroups(claims).includes("ADMIN")) {
    return respond(403, { message: "เฉพาะผู้ดูแลระบบ" });
  }

  const body = parseBody(event);
  if (body === null) return respond(400, { message: "JSON ไม่ถูกต้อง" });

  try {
    if (parts[0] === "users") {
      if (event.httpMethod === "POST" && parts.length === 1) {
        return await createUser(body, claims.sub);
      }
      if (parts.length === 2 && event.httpMethod === "PATCH") {
        return await updateUserAccount(parts[1], body, claims.sub);
      }
      if (parts.length === 3 && parts[2] === "roles" && event.httpMethod === "PUT") {
        return await updateUserRoles(parts[1], body, claims.sub);
      }
      if (parts.length === 3 && parts[2] === "status" && event.httpMethod === "PUT") {
        return await updateUserStatus(parts[1], body, claims.sub);
      }
      if (
        parts.length === 3 &&
        parts[2] === "invitation" &&
        event.httpMethod === "POST"
      ) {
        return await resendUserInvitation(parts[1], claims.sub);
      }
    }

    if (parts[0] === "compensation-types") {
      if (event.httpMethod === "POST" && parts.length === 1) return await createCompType(body, claims.sub);
      if (event.httpMethod === "PATCH" && parts.length === 2) return await updateCompType(parts[1], body, claims.sub);
      if (event.httpMethod === "DELETE" && parts.length === 2) return await deleteCompType(parts[1], claims.sub);
    }

    if (parts[0] === "terms") {
      if (event.httpMethod === "POST" && parts.length === 1) return await createTerm(body, claims.sub);
      if (event.httpMethod === "PATCH" && parts.length === 2) return await updateTerm(parts[1], body, claims.sub);
      if (event.httpMethod === "DELETE" && parts.length === 2) return await deleteTerm(parts[1], claims.sub);
    }

    if (route === "PUT settings" && parts.length === 1) {
      return await saveSettings(body, claims.sub);
    }

    if (parts[0] === "periods") {
      if (event.httpMethod === "POST" && parts.length === 1) {
        return await createPeriod(body, claims.sub);
      }
      if (event.httpMethod === "PATCH" && parts.length === 2) {
        return await updatePeriod(parts[1], body, claims.sub);
      }
      if (event.httpMethod === "DELETE" && parts.length === 2) {
        return await deletePeriod(parts[1], claims.sub);
      }
    }

    switch (route) {
      case "GET users":
        return await listUsers();
      case "POST sections":
        return await createSection(body);
      case "DELETE sections":
        return await deleteSection(parts[1]);
      case "GET section-staff":
        return await listStaff(event.queryStringParameters?.section_id);
      case "PUT section-staff":
        return await upsertStaff(body);
      case "DELETE section-staff":
        return await removeStaff(body);
      default:
        return respond(404, { message: "ไม่พบ endpoint นี้" });
    }
  } catch (err) {
    if (err.cognitoError) {
      const cause = err.cause;
      if (cause?.name === "UserNotFoundException") {
        return respond(404, { message: "ไม่พบผู้ใช้ใน Cognito" });
      }
      if (
        cause?.name === "UsernameExistsException" ||
        cause?.name === "AliasExistsException"
      ) {
        return respond(409, { message: "อีเมลนี้มีบัญชีอยู่แล้ว" });
      }
      if (cause?.name === "InvalidParameterException") {
        return respond(400, { message: "ข้อมูลบัญชีไม่ถูกต้องตามข้อกำหนดของ Cognito" });
      }
      return respond(502, {
        message:
          "ดำเนินการกับบัญชี Cognito ไม่สำเร็จ กรุณาตรวจสิทธิ์และการเชื่อมต่อของ Lambda Admin",
      });
    }

    console.error("DB error:", err.code, err.message);
    if (err.code === "23505" && err.constraint === "idx_app_user_staff_id")
      return respond(409, { message: "รหัสบุคลากรนี้ถูกใช้กับผู้ใช้อื่นแล้ว" });
    if (err.code === "23505" && err.constraint === "idx_app_user_student_id")
      return respond(409, { message: "รหัสนักศึกษานี้ถูกใช้กับผู้ใช้อื่นแล้ว" });
    if (err.code === "23505")
      return respond(409, { message: "ข้อมูลซ้ำกับที่มีอยู่แล้ว" });
    if (err.code === "23503")
      return respond(400, { message: "อ้างอิงข้อมูลที่ไม่มีอยู่" });
    if (err.code === "23514")
      return respond(400, { message: "ค่าไม่ผ่านเงื่อนไขของตาราง" });
    return respond(500, { message: "บันทึกข้อมูลไม่สำเร็จ" });
  }
};

// ---------------------------------------------------------------------
// GET /api/admin/users
// ---------------------------------------------------------------------
async function listUsers() {
  const { rows: appUsers } = await pool.query(
    `SELECT u.cognito_sub AS user_id,
            u.username,
            u.name,
            u.created_at,
            u.staff_id, u.student_id, u.phone, u.faculty, u.department,
            u.bank_name, u.bank_account_no, u.profile_completed_at,
            COALESCE(array_agg(DISTINCT ss.role) FILTER (WHERE ss.role IS NOT NULL), '{}')
                                              AS staff_roles,     -- INSTRUCTOR / TA
            count(DISTINCT ss.section_id)::int AS section_count
       FROM app_user u
       LEFT JOIN section_staff ss ON ss.user_id = u.cognito_sub
      GROUP BY u.cognito_sub
      ORDER BY u.name, u.username`,
  );
  const [cognitoUsers, memberships] = await Promise.all([
    listCognitoUsers(),
    listRoleMemberships(),
  ]);
  const appUsersById = new Map(
    appUsers.map((user) => [user.user_id, user]),
  );
  const users = cognitoUsers
    .map((cognitoUser) => {
      const attributes = Object.fromEntries(
       (cognitoUser.Attributes ?? []).map(({ Name, Value }) => [Name, Value]),
      );
      const userId = attributes.sub;
      if (!userId) {
       console.error("Cognito user has no sub:", cognitoUser.Username);
       return null;
      }

      const appUser = appUsersById.get(userId);
      const username = attributes.email || appUser?.username || cognitoUser.Username;
      const name =
       attributes.name ||
       appUser?.name ||
       [attributes.given_name, attributes.family_name].filter(Boolean).join(" ") ||
       username;

      return {
       user_id: userId,
       username,
       email: attributes.email ?? appUser?.username ?? "",
       name,
       created_at:
         appUser?.created_at ?? cognitoUser.UserCreateDate?.toISOString() ?? null,
       staff_roles: appUser?.staff_roles ?? [],
       section_count: appUser?.section_count ?? 0,
       cognito_roles: memberships.get(userId) ?? [],
       enabled: cognitoUser.Enabled !== false,
       user_status: cognitoUser.UserStatus ?? "UNKNOWN",
       synced: Boolean(appUser),
       profile: toProfile(appUser),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, "th"));

  return respond(200, {
    count: users.length,
    users,
  });
}

async function listCognitoUsers() {
  const users = [];
  let nextToken;

  do {
    const result = await cognitoRequest(
      new ListUsersCommand({
       Limit: 60,
       PaginationToken: nextToken,
       UserPoolId: userPoolId,
      }),
    );
    users.push(...(result.Users ?? []));
    nextToken = result.PaginationToken;
  } while (nextToken);

  return users;
}

async function listUsersInGroup(groupName) {
  const users = [];
  let nextToken;

  do {
    const result = await cognitoRequest(
      new ListUsersInGroupCommand({
        GroupName: groupName,
        Limit: 60,
        NextToken: nextToken,
        UserPoolId: userPoolId,
      }),
    );
    users.push(...(result.Users ?? []));
    nextToken = result.NextToken;
  } while (nextToken);

  return users;
}

async function findCognitoUserBySub(userId) {
  const result = await cognitoRequest(
    new ListUsersCommand({
      Filter: `sub = "${userId}"`,
      Limit: 1,
      UserPoolId: userPoolId,
    }),
  );
  return result.Users?.[0] ?? null;
}

async function listRoleMemberships() {
  const groups = await Promise.all(
    MANAGED_ROLE_GROUPS.map(async (groupName) => ({
      groupName,
      users: await listUsersInGroup(groupName).catch((error) => {
        if (
          groupName === "STAFF" &&
          error.cause?.name === "ResourceNotFoundException"
        ) {
          return [];
        }
        throw error;
      }),
    })),
  );
  const memberships = new Map();

  for (const { groupName, users } of groups) {
    for (const user of users) {
      const userId = user.Attributes?.find(({ Name }) => Name === "sub")?.Value;
      if (!userId) continue;

      const roles = memberships.get(userId) ?? [];
      roles.push(groupName);
      memberships.set(userId, roles);
    }
  }

  for (const [userId, groupsForUser] of memberships) {
    memberships.set(userId, rolesFromGroups(groupsForUser));
  }

  return memberships;
}

async function createUser(body, actorSub) {
  const account = normalizeNewUser(body);
  if (!account) {
    return respond(400, {
      message: "ต้องระบุอีเมล ชื่อ 2-100 ตัวอักษร และอย่างน้อยหนึ่งบทบาท",
    });
  }
  // รหัสบุคลากร / รหัสนักศึกษา ผู้ดูแลกำหนดตอนสร้างบัญชี (ไม่บังคับ)
  const ids = normalizeProfileFields(body, ["staff_id", "student_id"]);
  if (Object.keys(ids.errors).length) {
    return respond(400, {
      message: Object.values(ids.errors)[0],
      errors: ids.errors,
    });
  }

  const existing = await pool.query(
    "SELECT 1 FROM app_user WHERE lower(username) = lower($1) LIMIT 1",
    [account.email],
  );
  if (existing.rowCount) {
    return respond(409, { message: "อีเมลนี้มีประวัติผู้ใช้ในระบบแล้ว" });
  }

  let createdUser;
  let userId;
  try {
    const result = await cognitoRequest(
      new AdminCreateUserCommand({
        MessageAction: "SUPPRESS",
        UserAttributes: [
          { Name: "email", Value: account.email },
          { Name: "name", Value: account.name },
        ],
        UserPoolId: userPoolId,
        Username: account.email,
      }),
    );
    createdUser = result.User;
    userId = createdUser?.Attributes?.find(({ Name }) => Name === "sub")?.Value;
    if (!createdUser?.Username || !UUID_RE.test(String(userId ?? ""))) {
      const error = new Error("Cognito did not return the created user's identity");
      error.cognitoError = true;
      throw error;
    }

    for (const groupName of account.roles) {
      await cognitoRequest(
        new AdminAddUserToGroupCommand({
          GroupName: groupName,
          UserPoolId: userPoolId,
          Username: createdUser.Username,
        }),
      );
    }

    // สร้างแถว app_user ทันที เพื่อเก็บรหัสบุคลากร/นักศึกษา ก่อนผู้ใช้ล็อกอินครั้งแรก
    // (POST /api/auth/me ของผู้ใช้จะ upsert แถวเดียวกันด้วย cognito_sub)
    await pool.query(
      `INSERT INTO app_user (cognito_sub, username, name, staff_id, student_id)
       VALUES ($1::uuid, $2, $3, $4, $5)`,
      [
        userId,
        account.email,
        account.name,
        ids.values.staff_id ?? null,
        ids.values.student_id ?? null,
      ],
    );
  } catch (error) {
    if (createdUser?.Username) {
      try {
        await cognitoRequest(
          new AdminDeleteUserCommand({
            UserPoolId: userPoolId,
            Username: createdUser.Username,
          }),
        );
      } catch (cleanupError) {
        console.error(
          "Could not remove incomplete Cognito user:",
          userId,
          cleanupError.cause?.name ?? cleanupError.message,
        );
        return respond(502, {
          message:
            "สร้างบัญชีไว้แล้วแต่กำหนดบทบาทไม่สำเร็จและล้างบัญชีไม่สำเร็จ กรุณาตรวจสอบผู้ใช้รายนี้ก่อนดำเนินการต่อ",
          user_id: userId,
          account_created: true,
        });
      }
    }
    throw error;
  }

  try {
    await cognitoRequest(
      new AdminCreateUserCommand({
        DesiredDeliveryMediums: ["EMAIL"],
        MessageAction: "RESEND",
        UserPoolId: userPoolId,
        // pool ใช้อีเมลเป็นชื่อผู้ใช้ (UsernameAttributes = email): RESEND ต้องส่งอีเมล ไม่ใช่ Username (UUID)
        Username: account.email,
      }),
    );
  } catch (error) {
    console.error("Could not send Cognito invitation:", userId);
    return respond(502, {
      message:
        "สร้างบัญชีและกำหนดบทบาทแล้ว แต่ส่งอีเมลเชิญไม่สำเร็จ ใช้ปุ่มส่งคำเชิญอีกครั้งได้",
      user_id: userId,
      account_created: true,
    });
  }

  console.info(
    JSON.stringify({
      event: "admin.user.created",
      actor_sub: actorSub,
      target_sub: userId,
      roles: account.roles,
    }),
  );
  return respond(201, {
    user_id: userId,
    email: account.email,
    name: account.name,
    roles: account.roles,
    staff_id: ids.values.staff_id ?? null,
    student_id: ids.values.student_id ?? null,
    invitation_sent: true,
  });
}

// PATCH /api/admin/users/{user_id}
//   แก้ชื่อ (Cognito + app_user) และ/หรือข้อมูลส่วนตัวใน app_user
//   ผู้ใช้ที่ยังไม่เคยล็อกอินอาจยังไม่มีแถว app_user -> upsert ให้
async function updateUserAccount(rawUserId, body, actorSub) {
  const userId = String(rawUserId ?? "");
  if (!UUID_RE.test(userId)) {
    return respond(400, { message: "รหัสผู้ใช้ไม่ถูกต้อง" });
  }

  const hasName = body.name !== undefined;
  const name = hasName ? normalizeUserName(body.name) : null;
  if (hasName && !name) {
    return respond(400, { message: "ชื่อต้องมีความยาว 2-100 ตัวอักษร" });
  }

  const { values, errors } = normalizeProfileFields(body, ADMIN_FIELDS);
  if (Object.keys(errors).length) {
    return respond(400, { message: Object.values(errors)[0], errors });
  }

  if (body.profile_locked !== undefined && typeof body.profile_locked !== "boolean") {
    return respond(400, { message: "สถานะการล็อกข้อมูลส่วนตัวไม่ถูกต้อง" });
  }
  const hasLock = typeof body.profile_locked === "boolean";
  const fields = Object.keys(values);
  if (!hasName && !fields.length && !hasLock) {
    return respond(400, { message: "ไม่มีข้อมูลที่จะแก้ไข" });
  }

  const cognitoUser = await findCognitoUserBySub(userId);
  if (!cognitoUser?.Username) {
    return respond(404, { message: "ไม่พบผู้ใช้ใน Cognito" });
  }
  const attributes = Object.fromEntries(
    (cognitoUser.Attributes ?? []).map(({ Name, Value }) => [Name, Value]),
  );
  const username = attributes.email || cognitoUser.Username;
  const dbName = name ?? attributes.name ?? username;

  // $1 sub, $2 username, $3 name แล้วต่อด้วยช่องข้อมูลส่วนตัว (ชื่อคอลัมน์มาจาก ADMIN_FIELDS เท่านั้น)
  const insertCols = ["cognito_sub", "username", "name", ...fields];
  const insertVals = ["$1::uuid", "$2", "$3", ...fields.map((_, i) => `$${i + 4}`)];
  const updates = ["synced_at = now()", ...fields.map((f) => `${f} = EXCLUDED.${f}`)];
  if (hasName) updates.push("name = EXCLUDED.name");
  if (hasLock) {
    insertCols.push("profile_completed_at");
    insertVals.push(body.profile_locked ? "now()" : "NULL");
    updates.push(
      body.profile_locked
        ? "profile_completed_at = COALESCE(app_user.profile_completed_at, now())"
        : "profile_completed_at = NULL",
    );
  }

  const client = await pool.connect();
  let row;
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `INSERT INTO app_user (${insertCols.join(", ")})
       VALUES (${insertVals.join(", ")})
       ON CONFLICT (cognito_sub) DO UPDATE SET ${updates.join(", ")}
       RETURNING name, staff_id, student_id, phone, faculty, department,
                 bank_name, bank_account_no, profile_completed_at`,
      [userId, username, dbName, ...fields.map((f) => values[f])],
    );
    row = result.rows[0];

    // Cognito เป็นต้นทางของชื่อใน token — แก้หลัง DB ผ่าน ถ้า Cognito พลาดให้ rollback DB
    if (hasName) {
      await cognitoRequest(
        new AdminUpdateUserAttributesCommand({
          UserAttributes: [{ Name: "name", Value: name }],
          UserPoolId: userPoolId,
          Username: cognitoUser.Username,
        }),
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  console.info(
    JSON.stringify({
      event: "admin.user.profile_updated",
      actor_sub: actorSub,
      target_sub: userId,
      name_changed: hasName,
      fields,
      profile_locked: hasLock ? body.profile_locked : undefined,
    }),
  );
  return respond(200, {
    user_id: userId,
    name: row.name,
    profile: toProfile(row),
  });
}

async function withAdminMutationLock(operation) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", [36105, 1]);
    const result = await operation();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function updateUserStatus(rawUserId, body, actorSub) {
  const userId = String(rawUserId ?? "");
  if (!UUID_RE.test(userId)) {
    return respond(400, { message: "รหัสผู้ใช้ไม่ถูกต้อง" });
  }
  if (typeof body.enabled !== "boolean") {
    return respond(400, { message: "สถานะบัญชีไม่ถูกต้อง" });
  }

  return withAdminMutationLock(async () => {
    const cognitoUser = await findCognitoUserBySub(userId);
    if (!cognitoUser?.Username) {
      return respond(404, { message: "ไม่พบผู้ใช้ใน Cognito" });
    }
    if (cognitoUser.Enabled === body.enabled) {
      return respond(200, { user_id: userId, enabled: body.enabled });
    }

    if (!body.enabled) {
      const groups = await cognitoRequest(
        new AdminListGroupsForUserCommand({
          UserPoolId: userPoolId,
          Username: cognitoUser.Username,
        }),
      );
      if ((groups.Groups ?? []).some(({ GroupName }) => GroupName === "ADMIN")) {
        const admins = (await listUsersInGroup("ADMIN")).filter(
          (admin) => admin.Enabled !== false,
        );
        if (admins.length <= 1) {
          return respond(409, {
            message: "ไม่สามารถปิดบัญชีผู้ดูแลระบบคนสุดท้ายได้",
          });
        }
      }
    }

    const command = body.enabled
      ? new AdminEnableUserCommand({
          UserPoolId: userPoolId,
          Username: cognitoUser.Username,
        })
      : new AdminDisableUserCommand({
          UserPoolId: userPoolId,
          Username: cognitoUser.Username,
        });
    await cognitoRequest(command);

    console.info(
      JSON.stringify({
        event: "admin.user.status_updated",
        actor_sub: actorSub,
        target_sub: userId,
        enabled: body.enabled,
      }),
    );
    return respond(200, { user_id: userId, enabled: body.enabled });
  });
}

async function resendUserInvitation(rawUserId, actorSub) {
  const userId = String(rawUserId ?? "");
  if (!UUID_RE.test(userId)) {
    return respond(400, { message: "รหัสผู้ใช้ไม่ถูกต้อง" });
  }

  const cognitoUser = await findCognitoUserBySub(userId);
  if (!cognitoUser?.Username) {
    return respond(404, { message: "ไม่พบผู้ใช้ใน Cognito" });
  }
  if (cognitoUser.Enabled === false) {
    return respond(409, { message: "เปิดใช้งานบัญชีก่อนส่งคำเชิญ" });
  }
  if (cognitoUser.UserStatus !== "FORCE_CHANGE_PASSWORD") {
    return respond(409, { message: "บัญชีนี้ไม่อยู่ในสถานะรอตั้งรหัสผ่าน" });
  }

  await cognitoRequest(
    new AdminCreateUserCommand({
      DesiredDeliveryMediums: ["EMAIL"],
      MessageAction: "RESEND",
      UserPoolId: userPoolId,
      // pool ใช้อีเมลเป็นชื่อผู้ใช้: RESEND ต้องส่งอีเมล (Username ใน Cognito เป็น UUID)
      Username:
        cognitoUser.Attributes?.find(({ Name }) => Name === "email")?.Value ??
        cognitoUser.Username,
    }),
  );
  console.info(
    JSON.stringify({
      event: "admin.user.invitation_resent",
      actor_sub: actorSub,
      target_sub: userId,
    }),
  );
  return respond(200, { user_id: userId, invitation_sent: true });
}

async function updateUserRoles(rawUserId, body, actorSub) {
  const userId = String(rawUserId ?? "");
  const desiredRoles = normalizeRequestedRoles(body.roles);
  if (!UUID_RE.test(userId)) {
    return respond(400, { message: "รหัสผู้ใช้ไม่ถูกต้อง" });
  }
  if (!desiredRoles) {
    return respond(400, { message: "รายการบทบาทไม่ถูกต้อง" });
  }

  return withAdminMutationLock(async () => {
    const cognitoUser = await findCognitoUserBySub(userId);
    if (!cognitoUser?.Username) {
      return respond(404, { message: "ไม่พบผู้ใช้ใน Cognito" });
    }

    const groupsResult = await cognitoRequest(
      new AdminListGroupsForUserCommand({
        UserPoolId: userPoolId,
        Username: cognitoUser.Username,
      }),
    );
    const currentGroups = (groupsResult.Groups ?? []).map(
      ({ GroupName }) => GroupName,
    );

    if (currentGroups.includes("ADMIN") && !desiredRoles.includes("ADMIN")) {
      const admins = (await listUsersInGroup("ADMIN")).filter(
        (admin) => admin.Enabled !== false,
      );
      if (wouldRemoveLastAdmin(currentGroups, desiredRoles, admins.length)) {
        return respond(409, {
          message: "ระบบต้องมีผู้ดูแลระบบอย่างน้อยหนึ่งคน",
        });
      }
    }

    const changes = planRoleGroupChanges(currentGroups, desiredRoles);
    for (const groupName of changes.add) {
      await cognitoRequest(
        new AdminAddUserToGroupCommand({
          GroupName: groupName,
          UserPoolId: userPoolId,
          Username: cognitoUser.Username,
        }),
      );
    }
    for (const groupName of changes.remove) {
      await cognitoRequest(
        new AdminRemoveUserFromGroupCommand({
          GroupName: groupName,
          UserPoolId: userPoolId,
          Username: cognitoUser.Username,
        }),
      );
    }

    console.info(
      JSON.stringify({
        event: "admin.user.roles_updated",
        actor_sub: actorSub,
        target_sub: userId,
        roles: desiredRoles,
      }),
    );
    return respond(200, { user_id: userId, roles: desiredRoles });
  });
}

// ---------------------------------------------------------------------
// POST /api/admin/sections
// ---------------------------------------------------------------------
async function createSection(body) {
  const code = String(body.course_code ?? "")
    .trim()
    .toUpperCase();
  const nameTh = String(body.course_name_th ?? "").trim();
  const nameEn = String(body.course_name_en ?? "").trim() || null;
  const termId = toInt(body.term_id);
  const sectionNo = String(body.section_no ?? "").trim();

  if (!code || !nameTh || !termId || !sectionNo) {
    return respond(400, {
      message: "ต้องระบุรหัสวิชา ชื่อวิชา ภาคการศึกษา และกลุ่ม",
    });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const course = await client.query(
      `INSERT INTO course (code, name_th, name_en)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO UPDATE
         SET name_th = EXCLUDED.name_th,
             name_en = COALESCE(EXCLUDED.name_en, course.name_en)
       RETURNING id`,
      [code, nameTh, nameEn],
    );
    const section = await client.query(
      `INSERT INTO section (course_id, term_id, section_no)
       VALUES ($1, $2, $3)
       RETURNING id`,
      [course.rows[0].id, termId, sectionNo],
    );
    await client.query("COMMIT");
    return respond(201, {
      section_id: section.rows[0].id,
      course_id: course.rows[0].id,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    if (err.code === "23505") {
      return respond(409, { message: "มี section นี้ในภาคการศึกษานี้แล้ว" });
    }
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------
// DELETE /api/admin/sections/{id}
// ---------------------------------------------------------------------
async function deleteSection(rawId) {
  const sectionId = toInt(rawId);
  if (!sectionId) return respond(400, { message: "section_id ไม่ถูกต้อง" });

  const used = await pool.query(
    "SELECT 1 FROM claim WHERE section_id = $1 LIMIT 1",
    [sectionId],
  );
  if (used.rowCount) {
    return respond(409, { message: "section นี้มีคำขอเบิกแล้ว ลบไม่ได้" });
  }

  // section_staff ลบตามด้วย ON DELETE CASCADE
  const { rowCount } = await pool.query("DELETE FROM section WHERE id = $1", [
    sectionId,
  ]);
  if (!rowCount) return respond(404, { message: "ไม่พบ section" });
  return respond(200, { deleted: sectionId });
}

// ---------------------------------------------------------------------
// GET /api/admin/section-staff?section_id=
// ---------------------------------------------------------------------
async function listStaff(rawSectionId) {
  const sectionId = rawSectionId ? toInt(rawSectionId) : null;
  if (rawSectionId && !sectionId)
    return respond(400, { message: "section_id ไม่ถูกต้อง" });

  const { rows } = await pool.query(
    `SELECT ss.section_id,
            ss.user_id,
            u.username,
            u.name,
            ss.role,
            ss.hour::float     AS hour,
            ss.max_hour::float AS max_hour
       FROM section_staff ss
       JOIN app_user u ON u.cognito_sub = ss.user_id
      WHERE ($1::int IS NULL OR ss.section_id = $1)
      ORDER BY ss.section_id, ss.role, u.name`,
    [sectionId],
  );
  return respond(200, { count: rows.length, staff: rows });
}

// ---------------------------------------------------------------------
// PUT /api/admin/section-staff
// ---------------------------------------------------------------------
async function upsertStaff(body) {
  const sectionId = toInt(body.section_id);
  const userId = String(body.user_id ?? "");
  const role = String(body.role ?? "").toUpperCase();
  const maxHour = Number(body.max_hour);

  if (!sectionId || !UUID_RE.test(userId)) {
    return respond(400, { message: "ต้องระบุ section และผู้สอน" });
  }
  if (!STAFF_ROLES.includes(role)) {
    return respond(400, { message: "บทบาทต้องเป็น INSTRUCTOR หรือ TA" });
  }
  if (!Number.isFinite(maxHour) || maxHour < 0 || maxHour > 9999) {
    return respond(400, { message: "โควตาชั่วโมงไม่ถูกต้อง" });
  }

  // hour (ชั่วโมงที่เบิกไปแล้ว) ไม่ถูกแก้ — โควตาใหม่ต้องไม่น้อยกว่าที่ใช้ไป
  const current = await pool.query(
    "SELECT hour::float AS hour FROM section_staff WHERE section_id = $1 AND user_id = $2::uuid",
    [sectionId, userId],
  );
  const used = current.rows[0]?.hour ?? 0;
  if (maxHour < used) {
    return respond(409, {
      message: `โควตาต้องไม่น้อยกว่าชั่วโมงที่ใช้ไปแล้ว (${used} ชม.)`,
    });
  }

  const { rows } = await pool.query(
    `INSERT INTO section_staff (section_id, user_id, role, hour, max_hour)
     VALUES ($1, $2::uuid, $3, 0, $4)
     ON CONFLICT (section_id, user_id) DO UPDATE
       SET role = EXCLUDED.role,
           max_hour = EXCLUDED.max_hour
     RETURNING section_id, user_id, role, hour::float AS hour, max_hour::float AS max_hour`,
    [sectionId, userId, role, maxHour],
  );
  return respond(200, { staff: rows[0], created: current.rowCount === 0 });
}

// ---------------------------------------------------------------------
// DELETE /api/admin/section-staff
// ---------------------------------------------------------------------
async function removeStaff(body) {
  const sectionId = toInt(body.section_id);
  const userId = String(body.user_id ?? "");
  if (!sectionId || !UUID_RE.test(userId)) {
    return respond(400, { message: "ต้องระบุ section และผู้สอน" });
  }

  const { rows } = await pool.query(
    "SELECT hour::float AS hour FROM section_staff WHERE section_id = $1 AND user_id = $2::uuid",
    [sectionId, userId],
  );
  if (!rows.length)
    return respond(404, { message: "ไม่พบผู้สอนใน section นี้" });
  if (rows[0].hour > 0) {
    return respond(409, {
      message: "ผู้สอนคนนี้มีชั่วโมงที่เบิกแล้ว นำออกไม่ได้",
    });
  }

  await pool.query(
    "DELETE FROM section_staff WHERE section_id = $1 AND user_id = $2::uuid",
    [sectionId, userId],
  );
  return respond(200, { deleted: { section_id: sectionId, user_id: userId } });
}

// ---------------------------------------------------------------------
// POST /api/admin/periods
// ---------------------------------------------------------------------
async function createPeriod(body, actorSub) {
  const parsed = normalizePeriodCreate(body);
  if (parsed.error) {
    return respond(400, { message: parsed.error });
  }
  const { term_id, month, open_at, close_at, status, section_ids } = parsed.data;

  const termRes = await pool.query(
    "SELECT id, semester || '/' || year AS term_label FROM academic_term WHERE id = $1",
    [term_id],
  );
  if (!termRes.rowCount) {
    return respond(400, { message: "ไม่พบภาคการศึกษาที่เลือก" });
  }

  // section ที่เลือกต้องอยู่ในภาคเดียวกับรอบ
  if (section_ids.length) {
    const ok = await pool.query(
      "SELECT count(*)::int AS n FROM section WHERE id = ANY($1::int[]) AND term_id = $2",
      [section_ids, term_id],
    );
    if (ok.rows[0].n !== section_ids.length) {
      return respond(400, { message: "มี section ที่ไม่อยู่ในภาคการศึกษาที่เลือก" });
    }
  }

  const client = await pool.connect();
  let rows;
  try {
    await client.query("BEGIN");
    ({ rows } = await client.query(
      `INSERT INTO claim_period (term_id, month, open_at, close_at, status)
       VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5::smallint)
       RETURNING id,
                 term_id,
                 month,
                 open_at,
                 close_at,
                 status,
                 (status = 1 AND now() BETWEEN open_at AND close_at) AS is_open_now`,
      [term_id, month, open_at, close_at, status],
    ));
    if (section_ids.length) {
      await client.query(
        `INSERT INTO claim_period_section (period_id, section_id)
         SELECT $1, unnest($2::int[])`,
        [rows[0].id, section_ids],
      );
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if (err.code === "23505") {
      return respond(409, { message: "ภาคการศึกษานี้มีรอบของเดือนนี้อยู่แล้ว" });
    }
    throw err;
  } finally {
    client.release();
  }

  const period = {
    ...rows[0],
    term_label: termRes.rows[0].term_label,
    section_ids,
  };
  console.info(
    JSON.stringify({
      event: "admin.period.created",
      section_count: section_ids.length,
      actor_sub: actorSub,
      period_id: period.id,
      term_id,
      month,
      status,
    }),
  );
  return respond(201, { period });
}

// ---------------------------------------------------------------------
// PATCH /api/admin/periods/{id}
// ---------------------------------------------------------------------
async function updatePeriod(rawId, body, actorSub) {
  const periodId = toInt(rawId);
  if (!periodId) {
    return respond(400, { message: "period_id ไม่ถูกต้อง" });
  }

  const currentRes = await pool.query(
    `SELECT p.id, p.term_id, t.semester || '/' || t.year AS term_label,
            p.month, p.open_at, p.close_at, p.status
       FROM claim_period p
       JOIN academic_term t ON t.id = p.term_id
      WHERE p.id = $1`,
    [periodId],
  );
  if (!currentRes.rowCount) {
    return respond(404, { message: "ไม่พบรอบการยื่นนี้" });
  }

  const current = currentRes.rows[0];
  const parsed = normalizePeriodPatch(body, current);
  if (parsed.error) {
    return respond(400, { message: parsed.error });
  }

  const { open_at, close_at, status, section_ids } = parsed.data;

  if (section_ids && section_ids.length) {
    const ok = await pool.query(
      "SELECT count(*)::int AS n FROM section WHERE id = ANY($1::int[]) AND term_id = $2",
      [section_ids, current.term_id],
    );
    if (ok.rows[0].n !== section_ids.length) {
      return respond(400, { message: "มี section ที่ไม่อยู่ในภาคการศึกษาของรอบนี้" });
    }
  }

  const client = await pool.connect();
  let rows;
  try {
    await client.query("BEGIN");
    ({ rows } = await client.query(
      `UPDATE claim_period
          SET open_at = $2::timestamptz,
              close_at = $3::timestamptz,
              status = $4::smallint
        WHERE id = $1
        RETURNING id,
                  term_id,
                  month,
                  open_at,
                  close_at,
                  status,
                  (status = 1 AND now() BETWEEN open_at AND close_at) AS is_open_now`,
      [periodId, open_at, close_at, status],
    ));
    if (section_ids) {
      await client.query("DELETE FROM claim_period_section WHERE period_id = $1", [periodId]);
      if (section_ids.length) {
        await client.query(
          `INSERT INTO claim_period_section (period_id, section_id)
           SELECT $1, unnest($2::int[])`,
          [periodId, section_ids],
        );
      }
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  const sectionRes = await pool.query(
    "SELECT section_id FROM claim_period_section WHERE period_id = $1 ORDER BY section_id",
    [periodId],
  );
  const period = {
    ...rows[0],
    term_label: current.term_label,
    section_ids: sectionRes.rows.map((r) => r.section_id),
  };
  console.info(
    JSON.stringify({
      event: "admin.period.updated",
      actor_sub: actorSub,
      period_id: period.id,
      status,
    }),
  );
  return respond(200, { period });
}

// ---------------------------------------------------------------------
// DELETE /api/admin/periods/{id}
// ---------------------------------------------------------------------
async function deletePeriod(rawId, actorSub) {
  const periodId = toInt(rawId);
  if (!periodId) {
    return respond(400, { message: "period_id ไม่ถูกต้อง" });
  }

  const used = await pool.query(
    "SELECT 1 FROM claim WHERE period_id = $1 LIMIT 1",
    [periodId],
  );
  if (used.rowCount) {
    return respond(409, { message: "รอบนี้มีคำขอเบิกแล้ว ลบไม่ได้" });
  }

  const { rowCount } = await pool.query(
    "DELETE FROM claim_period WHERE id = $1",
    [periodId],
  );
  if (!rowCount) {
    return respond(404, { message: "ไม่พบรอบการยื่นนี้" });
  }

  console.info(
    JSON.stringify({
      event: "admin.period.deleted",
      actor_sub: actorSub,
      period_id: periodId,
    }),
  );
  return respond(200, { deleted: periodId });
}

// ---------------------------------------------------------------------
// ประเภทค่าตอบแทน (compensation_type)
// ---------------------------------------------------------------------
const logAdmin = (event, data) => console.info(JSON.stringify({ event, ...data }));

async function createCompType(body, actorSub) {
  const parsed = normalizeCompTypeCreate(body);
  if (parsed.error) return respond(400, { message: parsed.error });
  const { code, name, hourly_rate } = parsed.data;

  try {
    const { rows } = await pool.query(
      `INSERT INTO compensation_type (code, name, hourly_rate)
       VALUES ($1, $2, $3)
       RETURNING id, code, name, hourly_rate::float AS hourly_rate`,
      [code, name, hourly_rate],
    );
    logAdmin("admin.comp_type.created", { actor_sub: actorSub, id: rows[0].id, code });
    return respond(201, { type: rows[0] });
  } catch (err) {
    if (err.code === "23505") return respond(409, { message: `รหัส ${code} มีอยู่แล้ว` });
    throw err;
  }
}

async function updateCompType(rawId, body, actorSub) {
  const id = toInt(rawId);
  if (!id) return respond(400, { message: "id ไม่ถูกต้อง" });
  const parsed = normalizeCompTypePatch(body);
  if (parsed.error) return respond(400, { message: parsed.error });
  const { name = null, hourly_rate = null } = parsed.data;

  const { rows } = await pool.query(
    `UPDATE compensation_type
        SET name = COALESCE($2, name),
            hourly_rate = COALESCE($3, hourly_rate)
      WHERE id = $1
      RETURNING id, code, name, hourly_rate::float AS hourly_rate`,
    [id, name, hourly_rate],
  );
  if (!rows.length) return respond(404, { message: "ไม่พบประเภทค่าตอบแทนนี้" });
  logAdmin("admin.comp_type.updated", { actor_sub: actorSub, id, changed: Object.keys(parsed.data) });
  return respond(200, { type: rows[0] });
}

async function deleteCompType(rawId, actorSub) {
  const id = toInt(rawId);
  if (!id) return respond(400, { message: "id ไม่ถูกต้อง" });

  const used = await pool.query("SELECT 1 FROM claim WHERE type_id = $1 LIMIT 1", [id]);
  if (used.rowCount) {
    return respond(409, { message: "มีคำขอเบิกใช้ประเภทนี้แล้ว ลบไม่ได้ (แก้ชื่อหรืออัตราแทนได้)" });
  }
  const { rowCount } = await pool.query("DELETE FROM compensation_type WHERE id = $1", [id]);
  if (!rowCount) return respond(404, { message: "ไม่พบประเภทค่าตอบแทนนี้" });
  logAdmin("admin.comp_type.deleted", { actor_sub: actorSub, id });
  return respond(200, { deleted: id });
}

// ---------------------------------------------------------------------
// ภาคการศึกษา (academic_term)
// ---------------------------------------------------------------------
const TERM_COLUMNS = `id, year, semester, semester || '/' || year AS label,
                      to_char(start_date, 'YYYY-MM-DD') AS start_date,
                      to_char(end_date, 'YYYY-MM-DD') AS end_date`;

async function createTerm(body, actorSub) {
  const parsed = normalizeTermCreate(body);
  if (parsed.error) return respond(400, { message: parsed.error });
  const { year, semester, start_date, end_date } = parsed.data;

  try {
    const { rows } = await pool.query(
      `INSERT INTO academic_term (year, semester, start_date, end_date)
       VALUES ($1, $2, $3::date, $4::date)
       RETURNING ${TERM_COLUMNS}`,
      [year, semester, start_date, end_date],
    );
    logAdmin("admin.term.created", { actor_sub: actorSub, id: rows[0].id, label: rows[0].label });
    return respond(201, { term: rows[0] });
  } catch (err) {
    if (err.code === "23505") return respond(409, { message: `ภาค ${semester}/${year} มีอยู่แล้ว` });
    throw err;
  }
}

async function updateTerm(rawId, body, actorSub) {
  const id = toInt(rawId);
  if (!id) return respond(400, { message: "id ไม่ถูกต้อง" });

  const cur = await pool.query(
    `SELECT to_char(start_date, 'YYYY-MM-DD') AS start_date, to_char(end_date, 'YYYY-MM-DD') AS end_date
       FROM academic_term WHERE id = $1`,
    [id],
  );
  if (!cur.rowCount) return respond(404, { message: "ไม่พบภาคการศึกษานี้" });

  const parsed = normalizeTermPatch(body, cur.rows[0]);
  if (parsed.error) return respond(400, { message: parsed.error });

  const { rows } = await pool.query(
    `UPDATE academic_term SET start_date = $2::date, end_date = $3::date
      WHERE id = $1
      RETURNING ${TERM_COLUMNS}`,
    [id, parsed.data.start_date, parsed.data.end_date],
  );
  logAdmin("admin.term.updated", { actor_sub: actorSub, id });
  return respond(200, { term: rows[0] });
}

async function deleteTerm(rawId, actorSub) {
  const id = toInt(rawId);
  if (!id) return respond(400, { message: "id ไม่ถูกต้อง" });

  const used = await pool.query(
    `SELECT EXISTS (SELECT 1 FROM section WHERE term_id = $1)
         OR EXISTS (SELECT 1 FROM claim_period WHERE term_id = $1) AS used`,
    [id],
  );
  if (used.rows[0].used) {
    return respond(409, { message: "ภาคนี้มีรายวิชาหรือรอบการยื่นแล้ว ลบไม่ได้" });
  }
  const { rowCount } = await pool.query("DELETE FROM academic_term WHERE id = $1", [id]);
  if (!rowCount) return respond(404, { message: "ไม่พบภาคการศึกษานี้" });
  logAdmin("admin.term.deleted", { actor_sub: actorSub, id });
  return respond(200, { deleted: id });
}

// ---------------------------------------------------------------------
// การตั้งค่าระบบ (system_setting key = 'rules')
// ---------------------------------------------------------------------
async function getSettings() {
  const { rows } = await pool.query(
    `SELECT value, updated_at FROM system_setting WHERE key = 'rules'`,
  );
  return respond(200, {
    rules: rows[0]?.value ?? {},
    updated_at: rows[0]?.updated_at ?? null,
  });
}

async function saveSettings(body, actorSub) {
  const parsed = normalizeRules(body);
  if (parsed.error) return respond(400, { message: parsed.error });

  // รวมกับค่าเดิม (jsonb ||) ส่งมาแค่บางคีย์ได้
  const { rows } = await pool.query(
    `INSERT INTO system_setting (key, value, updated_at, updated_by)
     VALUES ('rules', $1::jsonb, now(),
             (SELECT cognito_sub FROM app_user WHERE cognito_sub = $2::uuid))
     ON CONFLICT (key) DO UPDATE
       SET value = system_setting.value || EXCLUDED.value,
           updated_at = now(),
           updated_by = EXCLUDED.updated_by
     RETURNING value, updated_at`,
    [JSON.stringify(parsed.data), actorSub],
  );
  logAdmin("admin.settings.saved", { actor_sub: actorSub, keys: Object.keys(parsed.data) });
  return respond(200, { rules: rows[0].value, updated_at: rows[0].updated_at });
}

