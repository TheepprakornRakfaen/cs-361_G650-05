/*
 * ข้อมูลส่วนตัวที่ผู้ใช้แก้ไขเองในหน้า Profile
 *
 * ตอนนี้ backend ยังไม่มี API สำหรับแก้ข้อมูลผู้ใช้
 * จึงเก็บไว้ใน localStorage แยกตาม username ไปก่อน
 * (อีเมล / role มาจาก Cognito แก้ไม่ได้)
 */

import { FACULTIES, getDepartments } from "./faculties";
import { ROLE } from "./roles";
import { MOCK_USERS } from "./users";

const storageKey =(username) => `teaching-claim:profile:${username}`;

// ช่องที่อนุญาตให้แก้ไขได้
export const EDITABLE_FIELDS = [
  "name",
  "staffId",
  "phone",
  "faculty",
  "department",
  "bankName",
  "bankAccount",
];

// ข้อมูลทางการและข้อมูลการเงินที่อาจารย์ / TA ไม่ควรแก้ไขเองได้
export const CLAIMANT_RESTRICTED_FIELDS = [
  "staffId",
  "faculty",
  "department",
  "bankName",
  "bankAccount",
];

export function isClaimantProfileRestricted(user) {
  if (!user) return false;
  const roles = Array.isArray(user.roles) ? user.roles : [];
  if (roles.includes(ROLE.ADMIN)) return false;
  if (roles.includes(ROLE.TEACHER) || roles.includes(ROLE.TA)) return true;
  if (user.primaryRole === ROLE.TEACHER || user.primaryRole === ROLE.TA) return true;
  return user.role === "อาจารย์ผู้สอน" || user.role === "ผู้ช่วยสอน (TA)";
}

export function getEditableProfileFields(user) {
  if (isClaimantProfileRestricted(user)) {
    return EDITABLE_FIELDS.filter(
      (field) => !CLAIMANT_RESTRICTED_FIELDS.includes(field)
    );
  }
  return EDITABLE_FIELDS;
}

export function loadProfileEdits(username) {
  if (!username) return {};

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(username)) || "{}");
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

// โยน error ออกไปถ้าบันทึกไม่ได้ (เช่น localStorage เต็ม / ถูกบล็อก) ให้หน้า Profile แสดงข้อความ
export function saveProfileEdits(username, edits, user = null) {
  if (!username) {
    throw new Error("ไม่พบข้อมูลผู้ใช้");
  }

  const allowedFields = getEditableProfileFields(user);
  const data = {};
  allowedFields.forEach((field) => {
    const value = String(edits[field] ?? "").trim();
    // เลขบัญชีเก็บเฉพาะตัวเลข (ตัดช่องว่าง/ขีดออก)
    data[field] = field === "bankAccount" ? value.replace(/\D/g, "") : value;
  });

  localStorage.setItem(storageKey(username), JSON.stringify(data));
  return data;
}

// รวมข้อมูลที่แก้ไว้เข้ากับ user จาก Cognito / ข้อมูลเริ่มต้นจาก Mock Database
export function applyProfileEdits(user) {
  if (!user) return user;

  const defaultMock = MOCK_USERS.find(
    (u) =>
      (user.email && u.email?.toLowerCase() === user.email.toLowerCase()) ||
      (user.username && u.username?.toLowerCase() === user.username.toLowerCase())
  );

  const edits = loadProfileEdits(user.username);
  const merged = { ...defaultMock, ...user };
  const allowedFields = getEditableProfileFields(user);

  allowedFields.forEach((field) => {
    if (edits[field]) merged[field] = edits[field];
  });

  // ตัวอักษรย่อบน avatar ใช้ firstName → ให้ตรงกับชื่อที่แก้
  if (edits.name && allowedFields.includes("name")) {
    merged.firstName = edits.name.split(/\s+/)[0];
  }

  return merged;
}

/*
 * ตรวจข้อมูลก่อนบันทึก
 * คืน object { field: "ข้อความ error" } (ว่าง = ผ่าน)
 */
export function validateProfile(form, user = null) {
  const allowed = new Set(getEditableProfileFields(user));
  const errors = {};
  const name = String(form.name || "").trim();
  const staffId = String(form.staffId || "").trim();
  const phone = String(form.phone || "").replace(/[\s-]/g, "");

  if (allowed.has("name")) {
    if (!name) {
      errors.name = "กรุณากรอกชื่อ-นามสกุล";
    } else if (name.length > 100) {
      errors.name = "ชื่อ-นามสกุลต้องไม่เกิน 100 ตัวอักษร";
    }
  }

  if (allowed.has("staffId") && staffId && !/^[A-Za-z0-9]{1,20}$/.test(staffId)) {
    errors.staffId = "ใช้ได้เฉพาะตัวอักษรอังกฤษและตัวเลข ไม่เกิน 20 ตัว";
  }

  if (allowed.has("phone") && phone && !/^0\d{8,9}$/.test(phone)) {
    errors.phone = "เบอร์โทรต้องขึ้นต้นด้วย 0 และมี 9–10 หลัก";
  }

  // เลขบัญชีธนาคาร: ตัวเลข 10–15 หลัก (รองรับทุกธนาคาร) ไม่บังคับกรอก
  const bankAccount = String(form.bankAccount || "").replace(/\D/g, "");

  if (allowed.has("bankAccount") && bankAccount && !/^\d{10,15}$/.test(bankAccount)) {
    errors.bankAccount = "เลขบัญชีต้องเป็นตัวเลข 10–15 หลัก";
  }

  // คณะ / สาขา ต้องเป็นตัวเลือกจากรายการ และสาขาต้องอยู่ในคณะที่เลือก
  const faculty = String(form.faculty || "").trim();
  const department = String(form.department || "").trim();

  if (allowed.has("faculty") && faculty && !FACULTIES.some((item) => item.name === faculty)) {
    errors.faculty = "กรุณาเลือกคณะจากรายการ";
  }

  if (allowed.has("department") && department && !getDepartments(faculty).includes(department)) {
    errors.department = "กรุณาเลือกสาขาของคณะที่เลือก";
  }

  return errors;
}
