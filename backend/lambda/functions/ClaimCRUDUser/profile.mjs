// =====================================================================
// ตรวจ/แปลงข้อมูลส่วนตัวของผู้ใช้ (app_user)
// มีสำเนาเหมือนกันที่ ClaimAdminMasterData/userProfile.mjs (Lambda แยก zip กัน) แก้ทั้งสองไฟล์พร้อมกัน
// =====================================================================

// ผู้ใช้แก้ได้ 1 ครั้ง (ครั้งแรกที่บันทึก) หลังจากนั้นเฉพาะผู้ดูแลระบบ
export const USER_ONCE_FIELDS = ["faculty", "department", "bank_name", "bank_account_no"];
// ผู้ใช้แก้ได้ทุกเมื่อ
export const USER_ALWAYS_FIELDS = ["phone"];
// ผู้ดูแลระบบแก้ได้ทุกช่อง
export const ADMIN_FIELDS = ["staff_id", "student_id", ...USER_ALWAYS_FIELDS, ...USER_ONCE_FIELDS];

const ID_RE = /^[A-Za-z0-9]{1,20}$/;
const PHONE_RE = /^0\d{8,9}$/;
const BANK_ACCOUNT_RE = /^\d{10,15}$/;

const RULES = {
  staff_id: {
    clean: (v) => v.toUpperCase(),
    valid: (v) => ID_RE.test(v),
    message: "รหัสบุคลากรใช้ได้เฉพาะตัวอักษรอังกฤษและตัวเลข ไม่เกิน 20 ตัว",
  },
  student_id: {
    clean: (v) => v.toUpperCase(),
    valid: (v) => ID_RE.test(v),
    message: "รหัสนักศึกษาใช้ได้เฉพาะตัวอักษรอังกฤษและตัวเลข ไม่เกิน 20 ตัว",
  },
  phone: {
    clean: (v) => v.replace(/[\s-]/g, ""),
    valid: (v) => PHONE_RE.test(v),
    message: "เบอร์โทรต้องขึ้นต้นด้วย 0 และมี 9–10 หลัก",
  },
  faculty: {
    clean: (v) => v,
    valid: (v) => v.length <= 200,
    message: "ชื่อคณะยาวเกินไป",
  },
  department: {
    clean: (v) => v,
    valid: (v) => v.length <= 200,
    message: "ชื่อสาขายาวเกินไป",
  },
  bank_name: {
    clean: (v) => v,
    valid: (v) => v.length <= 100,
    message: "ชื่อธนาคารยาวเกินไป",
  },
  bank_account_no: {
    clean: (v) => v.replace(/[\s-]/g, ""),
    valid: (v) => BANK_ACCOUNT_RE.test(v),
    message: "เลขบัญชีต้องเป็นตัวเลข 10–15 หลัก",
  },
};

/**
 * ดึงเฉพาะช่องใน `fields` ที่ส่งมาใน input
 *   ไม่ส่ง (undefined) = ไม่แตะ, ส่งค่าว่าง/null = ล้างเป็น NULL
 * คืน { values: { field: value|null }, errors: { field: message } }
 */
export function normalizeProfileFields(input, fields) {
  const values = {};
  const errors = {};
  if (!input || typeof input !== "object") return { values, errors };

  for (const field of fields) {
    if (!(field in input) || input[field] === undefined) continue;
    const rule = RULES[field];
    const raw = input[field];
    if (raw !== null && typeof raw !== "string" && typeof raw !== "number") {
      errors[field] = rule.message;
      continue;
    }
    const text = raw === null ? "" : rule.clean(String(raw).trim());
    if (!text) {
      values[field] = null;
    } else if (rule.valid(text)) {
      values[field] = text;
    } else {
      errors[field] = rule.message;
    }
  }
  return { values, errors };
}

// ช่องใน input ที่ไม่อยู่ในรายการที่อนุญาต (ใช้ปฏิเสธเมื่อผู้ใช้พยายามแก้ช่องที่ล็อกแล้ว)
export function disallowedFields(input, allowed) {
  if (!input || typeof input !== "object") return [];
  return Object.keys(input).filter(
    (key) => input[key] !== undefined && !allowed.includes(key),
  );
}

// แถว app_user -> รูปแบบที่ส่งให้หน้าเว็บ
export function toProfile(row) {
  return {
    staff_id: row?.staff_id ?? null,
    student_id: row?.student_id ?? null,
    phone: row?.phone ?? null,
    faculty: row?.faculty ?? null,
    department: row?.department ?? null,
    bank_name: row?.bank_name ?? null,
    bank_account_no: row?.bank_account_no ?? null,
    completed_at: row?.profile_completed_at ?? null,
    locked: Boolean(row?.profile_completed_at),
  };
}
