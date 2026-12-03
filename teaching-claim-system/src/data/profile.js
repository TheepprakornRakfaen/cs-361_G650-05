/*
 * ข้อมูลส่วนตัวของผู้ใช้ (เก็บใน app_user บน backend)
 *
 * กติกา:
 *  - ชื่อ, รหัสบุคลากร, รหัสนักศึกษา : ผู้ดูแลระบบกำหนดเท่านั้น
 *  - เบอร์โทรศัพท์                   : ผู้ใช้แก้เองได้ทุกเมื่อ
 *  - คณะ, สาขา, ธนาคาร, เลขบัญชี     : ผู้ใช้กรอกเองได้ 1 ครั้ง (บันทึกแล้วล็อก)
 *                                     หลังจากนั้นผู้ดูแลระบบแก้ให้ หรือปลดล็อกให้กรอกใหม่
 *  - อีเมล / บทบาท มาจาก Cognito แก้ไม่ได้
 *
 * API:  POST /api/auth/me              → { ..., profile: {...} }
 *       POST /api/auth/me { profile }  → ผู้ใช้บันทึกข้อมูลของตัวเอง
 *       PATCH /api/admin/users/{id}    → ผู้ดูแลแก้ข้อมูลของผู้ใช้
 */

import { FACULTIES, getDepartments } from "./faculties";
import { MOCK_USERS } from "./users";

// ฟิลด์ฝั่งหน้าเว็บ (camelCase) ↔ คอลัมน์ app_user (snake_case)
export const PROFILE_API_FIELDS = {
  staffId: "staff_id",
  studentId: "student_id",
  phone: "phone",
  faculty: "faculty",
  department: "department",
  bankName: "bank_name",
  bankAccount: "bank_account_no",
};

// ผู้ใช้แก้ได้ทุกเมื่อ
export const USER_ALWAYS_FIELDS = ["phone"];
// ผู้ใช้แก้ได้ 1 ครั้ง (ต้องกรอกครบก่อนบันทึก)
export const USER_ONCE_FIELDS = ["faculty", "department", "bankName", "bankAccount"];
// ผู้ดูแลระบบแก้ได้ทุกช่อง
export const ADMIN_PROFILE_FIELDS = [
  "name",
  "staffId",
  "studentId",
  ...USER_ALWAYS_FIELDS,
  ...USER_ONCE_FIELDS,
];

// ช่องที่ผู้ใช้คนนี้แก้ได้ตอนนี้ (ขึ้นกับว่าบันทึกข้อมูลครั้งแรกไปแล้วหรือยัง)
export function getEditableProfileFields(user) {
  if (!user) return [];
  return user.profileLocked
    ? USER_ALWAYS_FIELDS
    : [...USER_ALWAYS_FIELDS, ...USER_ONCE_FIELDS];
}

// profile จาก backend → ฟิลด์ที่หน้าเว็บใช้ (user.staffId, user.bankAccount, ...)
export function fromApiProfile(profile) {
  if (!profile) return {};
  const result = {};
  Object.entries(PROFILE_API_FIELDS).forEach(([field, column]) => {
    result[field] = profile[column] || "";
  });
  result.profileLocked = Boolean(profile.locked);
  result.profileCompletedAt = profile.completed_at || null;
  return result;
}

// ฟิลด์หน้าเว็บ → body ที่ส่งให้ backend (เฉพาะ fields ที่ระบุ)
export function toApiProfile(form, fields) {
  const body = {};
  fields.forEach((field) => {
    const column = PROFILE_API_FIELDS[field];
    if (!column) return;
    const value = String(form[field] ?? "").trim();
    body[column] =
      field === "bankAccount" || field === "phone"
        ? value.replace(/[\s-]/g, "")
        : value;
  });
  return body;
}

// รวมผล POST /api/auth/me เข้ากับ user ปัจจุบัน
export function mergeServerProfile(user, serverUser) {
  if (!user || !serverUser?.profile) return user;
  const merged = {
    ...user,
    ...fromApiProfile(serverUser.profile),
    profileLoaded: true,
  };
  if (serverUser.name) {
    merged.name = serverUser.name;
    merged.firstName = serverUser.name.split(/\s+/)[0];
  }
  return merged;
}

/*
 * ใช้ตอนล็อกอิน / สลับบทบาท ก่อนได้ข้อมูลจาก backend
 * โหมดทดลอง (ไม่มี backend) ใช้ข้อมูลตั้งต้นจาก Mock Database
 */
export function applyProfileEdits(user) {
  if (!user) return user;
  if (!user.isDevUser) return user;

  const defaultMock = MOCK_USERS.find(
    (u) =>
      (user.email && u.email?.toLowerCase() === user.email.toLowerCase()) ||
      (user.username && u.username?.toLowerCase() === user.username.toLowerCase())
  );
  return { ...defaultMock, ...user };
}

/*
 * ตรวจข้อมูลก่อนบันทึก
 *   fields = ช่องที่จะส่งไปบันทึก
 *   requireOnce = ต้องกรอกช่องที่แก้ได้ครั้งเดียวให้ครบ (ผู้ใช้บันทึกครั้งแรก)
 * คืน object { field: "ข้อความ error" } (ว่าง = ผ่าน)
 */
export function validateProfile(form, fields, { requireOnce = false } = {}) {
  const allowed = new Set(fields);
  const errors = {};
  const value = (key) => String(form[key] || "").trim();

  if (allowed.has("name")) {
    const name = value("name");
    if (name.length < 2) errors.name = "กรุณากรอกชื่อ-นามสกุล (อย่างน้อย 2 ตัวอักษร)";
    else if (name.length > 100) errors.name = "ชื่อ-นามสกุลต้องไม่เกิน 100 ตัวอักษร";
  }

  ["staffId", "studentId"].forEach((key) => {
    if (allowed.has(key) && value(key) && !/^[A-Za-z0-9]{1,20}$/.test(value(key))) {
      errors[key] = "ใช้ได้เฉพาะตัวอักษรอังกฤษและตัวเลข ไม่เกิน 20 ตัว";
    }
  });

  const phone = value("phone").replace(/[\s-]/g, "");
  if (allowed.has("phone") && phone && !/^0\d{8,9}$/.test(phone)) {
    errors.phone = "เบอร์โทรต้องขึ้นต้นด้วย 0 และมี 9–10 หลัก";
  }

  // เลขบัญชีธนาคาร: ตัวเลข 10–15 หลัก (รองรับทุกธนาคาร)
  const bankAccount = value("bankAccount").replace(/[\s-]/g, "");
  if (allowed.has("bankAccount") && bankAccount && !/^\d{10,15}$/.test(bankAccount)) {
    errors.bankAccount = "เลขบัญชีต้องเป็นตัวเลข 10–15 หลัก";
  }
  if (allowed.has("bankName") && value("bankName").length > 100) {
    errors.bankName = "ชื่อธนาคารต้องไม่เกิน 100 ตัวอักษร";
  }

  // คณะ / สาขา ต้องเป็นตัวเลือกจากรายการ และสาขาต้องอยู่ในคณะที่เลือก
  const faculty = value("faculty");
  const department = value("department");
  if (allowed.has("faculty") && faculty && !FACULTIES.some((item) => item.name === faculty)) {
    errors.faculty = "กรุณาเลือกคณะจากรายการ";
  }
  if (allowed.has("department") && department && !getDepartments(faculty).includes(department)) {
    errors.department = "กรุณาเลือกสาขาของคณะที่เลือก";
  }

  if (requireOnce) {
    const labels = {
      faculty: "กรุณาเลือกคณะ",
      department: "กรุณาเลือกสาขาวิชา",
      bankName: "กรุณากรอกชื่อธนาคาร",
      bankAccount: "กรุณากรอกเลขบัญชีธนาคาร",
    };
    USER_ONCE_FIELDS.forEach((key) => {
      if (allowed.has(key) && !value(key) && !errors[key]) errors[key] = labels[key];
    });
  }

  return errors;
}
