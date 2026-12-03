/*
 * API จำลองสำหรับโหมดทดลอง (ดู services/devAuth.js)
 * ตอบกลับรูปแบบเดียวกับ backend จริง เก็บข้อมูลในหน่วยความจำ — รีเฟรชหน้าแล้วกลับเป็นค่าเริ่มต้น
 */
import { getDevUser } from "./devAuth";
import { PERMISSION as P, can, maskEmail } from "../data/roles";
import { USER_ALWAYS_FIELDS, USER_ONCE_FIELDS, PROFILE_API_FIELDS } from "../data/profile";

/*
 * ข้อมูลส่วนตัว (app_user) จำลอง แยกตาม username — เลียนแบบกติกาของ POST /api/auth/me
 *   ยังไม่ล็อก: กรอก phone + คณะ/สาขา/ธนาคาร/เลขบัญชีได้ 1 ครั้ง แล้วล็อก
 *   ล็อกแล้ว:   แก้ได้เฉพาะ phone
 */
const DEV_PROFILES = new Map();

function devProfileOf(user) {
  const key = user?.username || "";
  if (!DEV_PROFILES.has(key)) {
    DEV_PROFILES.set(key, {
      staff_id: user?.staffId || null,
      student_id: user?.studentId || null,
      phone: user?.phone || null,
      faculty: null,
      department: null,
      bank_name: null,
      bank_account_no: null,
      completed_at: null,
      locked: false,
    });
  }
  return DEV_PROFILES.get(key);
}

function devSaveOwnProfile(user, input) {
  const profile = devProfileOf(user);
  const always = USER_ALWAYS_FIELDS.map((f) => PROFILE_API_FIELDS[f]);
  const once = USER_ONCE_FIELDS.map((f) => PROFILE_API_FIELDS[f]);
  const allowed = profile.locked ? always : [...always, ...once];
  const blocked = Object.keys(input).filter((key) => !allowed.includes(key));
  if (blocked.length) {
    const error = new Error(
      profile.locked
        ? "บันทึกข้อมูลส่วนตัวไปแล้ว แก้ไขได้เฉพาะเบอร์โทรศัพท์ ส่วนอื่นกรุณาติดต่อผู้ดูแลระบบ"
        : "ชื่อและรหัสบุคลากร/นักศึกษา ผู้ดูแลระบบเป็นผู้กำหนด",
    );
    error.status = 403;
    throw error;
  }
  if (!profile.locked && once.some((key) => !String(input[key] || "").trim())) {
    const error = new Error("กรุณากรอกคณะ สาขาวิชา ธนาคาร และเลขบัญชีให้ครบก่อนบันทึก");
    error.status = 400;
    throw error;
  }
  allowed.forEach((key) => {
    if (key in input) profile[key] = String(input[key] ?? "").trim() || null;
  });
  if (!profile.locked) {
    profile.locked = true;
    profile.completed_at = new Date().toISOString();
  }
  return profile;
}

const DAY = 86400000;
const now = Date.now();
const iso = (offsetDays) => new Date(now + offsetDays * DAY).toISOString();
const dateOnly = (offsetDays) => iso(offsetDays).slice(0, 10);

const TERMS = [
  {
    id: 1,
    year: 2568,
    semester: 2,
    start_date: "2026-01-12",
    end_date: "2026-05-15",
  },
  {
    id: 2,
    year: 2568,
    semester: 3,
    start_date: "2026-06-01",
    end_date: "2026-07-31",
  },
  {
    id: 3,
    year: 2569,
    semester: 1,
    start_date: "2026-08-10",
    end_date: "2026-12-11",
  },
];

const PERIODS = [
  {
    id: 1,
    term_id: 3,
    month: 9,
    status: 0,
    open_at: iso(-40),
    close_at: iso(-30),
  },
  {
    id: 2,
    term_id: 3,
    month: 10,
    status: 1,
    open_at: iso(-5),
    close_at: iso(5),
  },
  {
    id: 3,
    term_id: 3,
    month: 11,
    status: 0,
    open_at: iso(15),
    close_at: iso(25),
  },
];

const COURSES = [
  {
    section_id: 1,
    course_code: "CS101",
    course_name_th: "การเขียนโปรแกรมคอมพิวเตอร์พื้นฐาน",
    section_no: "650001",
    role: "INSTRUCTOR",
    hour: 18,
    max_hour: 45,
  },
  {
    section_id: 2,
    course_code: "CS213",
    course_name_th: "โครงสร้างข้อมูล",
    section_no: "650001",
    role: "INSTRUCTOR",
    hour: 12,
    max_hour: 45,
  },
  {
    section_id: 3,
    course_code: "CS341",
    course_name_th: "วิศวกรรมซอฟต์แวร์",
    section_no: "650001",
    role: "INSTRUCTOR",
    hour: 15,
    max_hour: 45,
  },
  {
    section_id: 4,
    course_code: "CS361",
    course_name_th: "การออกแบบสถาปัตยกรรมซอฟต์แวร์บนคลาวด์",
    section_no: "650001",
    role: "INSTRUCTOR",
    hour: 20,
    max_hour: 45,
  },
];

const PEOPLE = [
  {
    sub: "dev-wirat",
    name: "อ.วิรัตน์ ยิ่งมงคลเจริญ",
    email: "wirat@tu.ac.th",
    role: "TEACHER",
    bank_name: "ธนาคารกรุงไทย",
    bank_account_no: "1234567890",
  },
  {
    sub: "dev-few",
    name: "พี่ฟิว (ผู้ช่วยสอน TA)",
    email: "few@tu.ac.th",
    role: "TA",
    bank_name: "ธนาคารไทยพาณิชย์",
    bank_account_no: "4051122334",
  },
  {
    sub: "dev-june",
    name: "พี่จูน (ผู้ช่วยสอน TA)",
    email: "june@tu.ac.th",
    role: "TA",
    bank_name: "ธนาคารกสิกรไทย",
    bank_account_no: "7889900112",
  },
  {
    sub: "dev-teacher",
    name: "อ.ทดลอง ระบบ",
    email: "teacher@dev.local",
    role: "TEACHER",
    bank_name: "ธนาคารกรุงเทพ",
    bank_account_no: "1472583690",
  },
  {
    sub: "ta-01",
    name: "นายภูมิ ช่วยสอน",
    email: "phum@dev.local",
    role: "TA",
    bank_name: "ธนาคารออมสิน",
    bank_account_no: "0203040506",
  },
  // ผู้ใช้จาก Database Seed (002_seed.sql / 014_app_user_bank_account.sql)
  {
    sub: "00000000-0000-4000-8000-000000000001",
    name: "สมชาย ใจดี",
    email: "teacher01@example.com",
    role: "TEACHER",
    bank_name: "ธนาคารกรุงไทย",
    bank_account_no: "1234567890",
  },
  {
    sub: "00000000-0000-4000-8000-000000000002",
    name: "สมหญิง รักเรียน",
    email: "teacher02@example.com",
    role: "TEACHER",
    bank_name: "ธนาคารไทยพาณิชย์",
    bank_account_no: "4051122334",
  },
  {
    sub: "00000000-0000-4000-8000-000000000003",
    name: "วิชัย เก่งการ",
    email: "ta01@example.com",
    role: "TA",
    bank_name: "ธนาคารกสิกรไทย",
    bank_account_no: "7889900112",
  },
  {
    sub: "00000000-0000-4000-8000-000000000004",
    name: "กานดา สดใส",
    email: "ta02@example.com",
    role: "TA",
    bank_name: "ธนาคารกรุงเทพ",
    bank_account_no: "1472583690",
  },
];

/*
 * บัญชีรับเงินของเจ้าของคำขอ (ปลายทางการจ่ายเงิน)
 * จริง ๆ backend จะดึงจากโปรไฟล์ผู้ใช้ (ตาราง app_user) ของเจ้าของคำขอ
 * ที่นี่จำลองด้วยการ map จาก owner_sub / claimant_email → PEOPLE หรือ profile edits
 * ถ้าไม่พบ ใช้บัญชีเริ่มต้นเพื่อให้ยังสาธิตการจ่ายเงินได้
 */
function resolvePayoutAccount(claim) {
  const username = claim.claimant_email?.split("@")[0] || claim.owner_sub;
  const saved = DEV_PROFILES.get(username);
  if (saved?.bank_name && saved?.bank_account_no) {
    return {
      bank_name: saved.bank_name,
      account_no: saved.bank_account_no,
    };
  }

  const person = PEOPLE.find(
    (p) =>
      p.sub === claim.owner_sub ||
      (claim.claimant_email && p.email?.toLowerCase() === claim.claimant_email?.toLowerCase()) ||
      (claim.claimant_name && p.name === claim.claimant_name)
  );

  return {
    bank_name: person?.bank_name || "ธนาคารกรุงไทย",
    account_no: person?.bank_account_no || "1234567890",
  };
}

const STATUSES = [
  "SUBMITTED",
  "SUBMITTED",
  "REVIEWED",
  "RETURNED",
  "APPROVED",
  "PAID",
  "REJECTED",
  "DRAFT",
];

// UUID v4 แบบสุ่ม (รหัสคำขอใช้ 4 ตัวแรก จึงต้องไม่ซ้ำกัน)
const uuid = () =>
  crypto.randomUUID
    ? crypto.randomUUID()
    : "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/x/g, () =>
        Math.floor(Math.random() * 16).toString(16),
      );

// รายการคำขอจำลองสำหรับทดสอบครอบคลุมทุกสถานการณ์ (TC1, TC2, FR1-FR10)
const duplicateDate = dateOnly(-12);

let claims = [
  // 1. TC2 Anomaly: คำขอซ้ำ (Duplicate claim 1 & 2)
  {
    id: "claim-tc2-dup-1",
    status: "SUBMITTED",
    type_id: "TEACHER_LECTURE",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 3,
    course_code: "CS341",
    course_name: "วิศวกรรมซอฟต์แวร์",
    date: [{ id: 101, date: duplicateDate, hour: 3 }],
    hour: 3,
    note: "สอนบรรยายบทที่ 4 การออกแบบสถาปัตยกรรม",
    owner_sub: "dev-wirat",
    claimant_name: "อ.วิรัตน์ ยิ่งมงคลเจริญ",
    claimant_email: "wirat@tu.ac.th",
    claimant_role: "TEACHER",
    evidence_count: 1,
    has_evidence: true,
    created_at: iso(-11),
    submitted_at: iso(-11),
    updated_at: iso(-11),
  },
  {
    id: "claim-tc2-dup-2",
    status: "SUBMITTED",
    type_id: "TEACHER_LECTURE",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 3,
    course_code: "CS341",
    course_name: "วิศวกรรมซอฟต์แวร์",
    date: [{ id: 102, date: duplicateDate, hour: 3 }],
    hour: 3,
    note: "สอนบรรยายชดเชย (ยื่นซ้ำวันเดียวกันกับคำขอด้านบน)",
    owner_sub: "dev-wirat",
    claimant_name: "อ.วิรัตน์ ยิ่งมงคลเจริญ",
    claimant_email: "wirat@tu.ac.th",
    claimant_role: "TEACHER",
    evidence_count: 1,
    has_evidence: true,
    created_at: iso(-10),
    submitted_at: iso(-10),
    updated_at: iso(-10),
  },
  // 2. TC2 Anomaly: เอกสารหลักฐานไม่ครบ (Missing evidence)
  {
    id: "claim-tc2-missing-ev",
    status: "SUBMITTED",
    type_id: "TA_GRADING",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 2,
    course_code: "CS213",
    course_name: "โครงสร้างข้อมูล",
    date: [{ id: 103, date: dateOnly(-14), hour: 4 }],
    hour: 4,
    note: "ช่วยตรวจงานโครงสร้างข้อมูล (ยังไม่ได้แนบใบลงเวลาปฏิบัติงาน)",
    owner_sub: "dev-june",
    claimant_name: "พี่จูน (ผู้ช่วยสอน TA)",
    claimant_email: "june@tu.ac.th",
    claimant_role: "TA",
    missingEvidence: true,
    evidence_count: 0,
    has_evidence: false,
    created_at: iso(-13),
    submitted_at: iso(-13),
    updated_at: iso(-13),
  },
  // 3. TC2 Anomaly: เกินโควตารายวิชา (Exceeds remaining quota)
  {
    id: "claim-tc2-over-quota",
    status: "SUBMITTED",
    type_id: "TA_LAB",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 4,
    course_code: "CS361",
    course_name: "การออกแบบสถาปัตยกรรมซอฟต์แวร์บนคลาวด์",
    date: [{ id: 104, date: dateOnly(-9), hour: 18 }],
    hour: 18,
    isOverQuota: true,
    note: "ขอเบิกเกินชั่วโมงคงเหลือของวิชา",
    owner_sub: "dev-few",
    claimant_name: "พี่ฟิว (ผู้ช่วยสอน TA)",
    claimant_email: "few@tu.ac.th",
    claimant_role: "TA",
    evidence_count: 1,
    has_evidence: true,
    created_at: iso(-8),
    submitted_at: iso(-8),
    updated_at: iso(-8),
  },
  // 4. TC1 & TC2 Valid Clean Claims (ข้อมูลครบถ้วนพร้อมส่งต่อ)
  {
    id: "claim-tc2-clean-1",
    status: "SUBMITTED",
    type_id: "TA_LAB",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 1,
    course_code: "CS101",
    course_name: "การเขียนโปรแกรมคอมพิวเตอร์พื้นฐาน",
    date: [{ id: 105, date: dateOnly(-7), hour: 3 }],
    hour: 3,
    note: "ช่วยสอนปฏิบัติการเขียนโปรแกรมแล็บ 3 (ข้อมูลถูกต้อง)",
    owner_sub: "dev-few",
    claimant_name: "พี่ฟิว (ผู้ช่วยสอน TA)",
    claimant_email: "few@tu.ac.th",
    claimant_role: "TA",
    evidence_count: 2,
    has_evidence: true,
    created_at: iso(-6),
    submitted_at: iso(-6),
    updated_at: iso(-6),
  },
  {
    id: "claim-tc2-clean-2",
    status: "SUBMITTED",
    type_id: "TA_GRADING",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 3,
    course_code: "CS341",
    course_name: "วิศวกรรมซอฟต์แวร์",
    date: [{ id: 106, date: dateOnly(-5), hour: 3 }],
    hour: 3,
    note: "ช่วยสอนแล็บ Git & Agile (ข้อมูลครบถ้วน)",
    owner_sub: "dev-few",
    claimant_name: "พี่ฟิว (ผู้ช่วยสอน TA)",
    claimant_email: "few@tu.ac.th",
    claimant_role: "TA",
    evidence_count: 1,
    has_evidence: true,
    created_at: iso(-4),
    submitted_at: iso(-4),
    updated_at: iso(-4),
  },
  {
    id: "claim-tc2-clean-3",
    status: "SUBMITTED",
    type_id: "SPECIAL_LECTURER",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 4,
    course_code: "CS361",
    course_name: "การออกแบบสถาปัตยกรรมซอฟต์แวร์บนคลาวด์",
    date: [{ id: 107, date: dateOnly(-4), hour: 3 }],
    hour: 3,
    note: "สอนบรรยายสถาปัตยกรรมคลาวด์ (ข้อมูลถูกต้อง)",
    owner_sub: "dev-wirat",
    claimant_name: "อ.วิรัตน์ ยิ่งมงคลเจริญ",
    claimant_email: "wirat@tu.ac.th",
    claimant_role: "TEACHER",
    evidence_count: 2,
    has_evidence: true,
    created_at: iso(-3),
    submitted_at: iso(-3),
    updated_at: iso(-3),
  },
  // 5. รายการสถานะอื่นๆ (Reviewed, Approved, Paid, Returned, Rejected)
  {
    id: "claim-tc2-reviewed-1",
    status: "REVIEWED",
    type_id: "TA_LAB",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 1,
    course_code: "CS101",
    course_name: "การเขียนโปรแกรมคอมพิวเตอร์พื้นฐาน",
    date: [{ id: 108, date: dateOnly(-18), hour: 3 }],
    hour: 3,
    note: "ผ่านการตรวจสอบแล้ว รอผู้อนุมัติพิจารณา",
    owner_sub: "dev-few",
    claimant_name: "พี่ฟิว (ผู้ช่วยสอน TA)",
    claimant_email: "few@tu.ac.th",
    claimant_role: "TA",
    evidence_count: 1,
    has_evidence: true,
    reviewed_at: iso(-4),
    reviewed_by_name: "เจ้าหน้าที่ตรวจสอบ",
    created_at: iso(-17),
    submitted_at: iso(-17),
    updated_at: iso(-4),
  },
  {
    id: "claim-tc2-approved-1",
    status: "APPROVED",
    type_id: "TEACHER_LECTURE",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 3,
    course_code: "CS341",
    course_name: "วิศวกรรมซอฟต์แวร์",
    date: [{ id: 109, date: dateOnly(-22), hour: 4 }],
    hour: 4,
    note: "อนุมัติแล้ว รอการเงินเบิกจ่าย",
    owner_sub: "dev-wirat",
    claimant_name: "อ.วิรัตน์ ยิ่งมงคลเจริญ",
    claimant_email: "wirat@tu.ac.th",
    claimant_role: "TEACHER",
    evidence_count: 2,
    has_evidence: true,
    reviewed_at: iso(-15),
    reviewed_by_name: "เจ้าหน้าที่ตรวจสอบ",
    approved_at: iso(-10),
    payment_bank_name: "ธนาคารกรุงไทย",
    payment_account_no: "1234567890",
    created_at: iso(-21),
    submitted_at: iso(-21),
    updated_at: iso(-10),
  },
  {
    id: "claim-tc2-paid-1",
    status: "PAID",
    type_id: "TA_LAB",
    academic_term: 3,
    period_id: 1,
    period_month: 9,
    section_id: 1,
    course_code: "CS101",
    course_name: "การเขียนโปรแกรมคอมพิวเตอร์พื้นฐาน",
    date: [{ id: 110, date: dateOnly(-35), hour: 3 }],
    hour: 3,
    note: "จ่ายเงินเข้าบัญชีเรียบร้อยแล้ว",
    owner_sub: "dev-few",
    claimant_name: "พี่ฟิว (ผู้ช่วยสอน TA)",
    claimant_email: "few@tu.ac.th",
    claimant_role: "TA",
    evidence_count: 1,
    has_evidence: true,
    paid_at: iso(-20),
    payment_bank_name: "ธนาคารไทยพาณิชย์",
    payment_account_no: "4051122334",
    created_at: iso(-34),
    submitted_at: iso(-34),
    updated_at: iso(-20),
  },
  {
    id: "claim-tc2-returned-1",
    status: "RETURNED",
    type_id: "TA_GRADING",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 2,
    course_code: "CS213",
    course_name: "โครงสร้างข้อมูล",
    date: [{ id: 111, date: dateOnly(-15), hour: 2 }],
    hour: 2,
    note: "ส่งกลับให้ผู้ยื่นแก้ไขลายเซ็น",
    owner_sub: "dev-june",
    claimant_name: "พี่จูน (ผู้ช่วยสอน TA)",
    claimant_email: "june@tu.ac.th",
    claimant_role: "TA",
    decision_comment: "ลายเซ็นในใบลงเวลาไม่ครบ กรุณาให้อาจารย์ผู้สอนลงนามรับรองแล้วแนบใหม่",
    created_at: iso(-14),
    submitted_at: iso(-14),
    updated_at: iso(-6),
  },
  {
    id: "claim-tc2-draft-1",
    status: "DRAFT",
    type_id: "TA_LAB",
    academic_term: 3,
    period_id: 2,
    period_month: 10,
    section_id: 1,
    course_code: "CS101",
    course_name: "การเขียนโปรแกรมคอมพิวเตอร์พื้นฐาน",
    date: [{ id: 112, date: dateOnly(-2), hour: 3 }],
    hour: 3,
    note: "บันทึกแบบร่างเตรียมยื่น",
    owner_sub: "dev-few",
    claimant_name: "พี่ฟิว (ผู้ช่วยสอน TA)",
    claimant_email: "few@tu.ac.th",
    claimant_role: "TA",
    evidence_count: 0,
    created_at: iso(-2),
    submitted_at: null,
    updated_at: iso(-2),
  },
];

// เวลาที่เจ้าหน้าที่ดำเนินการ = หลังวันยื่น n วัน
const afterSubmit = (claim, days) =>
  new Date(new Date(claim.submitted_at).getTime() + days * DAY).toISOString();

let logs = claims
  .filter((c) => c.status !== "DRAFT")
  .flatMap((c, i) => {
    const entries = [
      {
        action: "SUBMIT",
        from_status: "Draft",
        to_status: "Submitted",
        actor_name: c.claimant_name,
        actor_role: c.claimant_role,
        created_at: c.submitted_at,
      },
    ];
    if (c.status === "APPROVED") {
      entries.push({
        action: "APPROVE",
        from_status: "Submitted",
        to_status: "Approved",
        actor_name: "เจ้าหน้าที่ตรวจสอบ (ทดลอง)",
        actor_role: "REVIEWER",
        created_at: afterSubmit(c, 2),
      });
    }
    if (c.status === "PAID") {
      const last4 = String(c.payment_account_no || "").slice(-4);
      entries.push(
        {
          action: "APPROVE",
          from_status: "Reviewed",
          to_status: "Approved",
          actor_name: "ผู้อนุมัติ (ทดลอง)",
          actor_role: "APPROVER",
          created_at: afterSubmit(c, 2),
        },
        {
          action: "AUTO_PAY",
          from_status: "Approved",
          to_status: "Paid",
          actor_name: "ระบบ (อัตโนมัติ)",
          actor_role: "SYSTEM",
          comment: `ระบบจ่ายเงินอัตโนมัติเข้าบัญชี ${
            c.payment_bank_name || ""
          } เลขที่ ${last4 ? "xxxxxx" + last4 : ""} (โหมดทดลอง)`,
          created_at: afterSubmit(c, 4),
        },
      );
    }
    if (c.status === "REJECTED") {
      entries.push({
        action: "REJECT",
        from_status: "Submitted",
        to_status: "Rejected",
        actor_name: "ผู้อนุมัติ (ทดลอง)",
        actor_role: "APPROVER",
        comment: c.decision_comment,
        created_at: afterSubmit(c, 3),
      });
    }
    if (c.status === "RETURNED") {
      entries.push({
        action: "RETURN",
        from_status: "Submitted",
        to_status: "Returned",
        actor_name: "เจ้าหน้าที่ตรวจสอบ (ทดลอง)",
        actor_role: "REVIEWER",
        comment: c.decision_comment,
        created_at: afterSubmit(c, 3),
      });
    }
    return entries.map((e, j) => ({
      id: `log-${i}-${j}`,
      claim_id: c.id,
      claim_code: c.course_code,
      comment: null,
      ...e,
    }));
  });

// path → { action ใน audit log, สถานะที่ทำได้, สถานะใหม่, สิทธิ์ที่ต้องมี }
const ACTION_ROUTES = {
  pass: {
    action: "REVIEW_PASS",
    from: ["SUBMITTED"],
    to: "REVIEWED",
    permission: P.CLAIM_REVIEW,
  },
  approve: {
    action: "APPROVE",
    from: ["REVIEWED"],
    to: "APPROVED",
    permission: P.CLAIM_APPROVE,
  },
  reject: {
    action: "REJECT",
    from: ["REVIEWED"],
    to: "REJECTED",
    permission: P.CLAIM_APPROVE,
    requireComment: true,
  },
  return: {
    action: "RETURN",
    from: ["SUBMITTED", "REVIEWED"],
    to: "RETURNED",
    requireComment: true,
  },
};

const ACTIONS_BY_NAME = Object.fromEntries(
  Object.values(ACTION_ROUTES).map((route) => [route.action, route]),
);

const STATUS_LABEL = {
  SUBMITTED: "Submitted",
  REVIEWED: "Reviewed",
  APPROVED: "Approved",
  PAID: "Paid",
  RETURNED: "Returned",
  REJECTED: "Rejected",
  DRAFT: "Draft",
};

function addLog(claim, action, from, to, comment) {
  const user = getDevUser();
  logs = [
    {
      id: `log-${Date.now()}`,
      claim_id: claim.id,
      claim_code: claim.course_code,
      action,
      from_status: STATUS_LABEL[from] || from,
      to_status: STATUS_LABEL[to] || to,
      actor_name: user?.name || "",
      actor_role: user?.roleKey || "",
      comment: comment || null,
      created_at: new Date().toISOString(),
    },
    ...logs,
  ];
}

// หลักฐานที่ลงทะเบียนผ่านโหมดทดลอง (claim_id → รายการไฟล์)
const devEvidence = {};

const clone = (value) => JSON.parse(JSON.stringify(value));

// รูปหลักฐานตัวอย่าง (SVG ฝังในโค้ด ไม่ต้องโหลดจาก S3)
const SAMPLE_EVIDENCE_URL = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400">
    <rect width="600" height="400" fill="#F4F7F9"/>
    <rect x="40" y="40" width="520" height="320" rx="12" fill="#fff" stroke="#DCEEF2"/>
    <text x="300" y="120" font-size="28" text-anchor="middle" fill="#1E5687" font-family="sans-serif">ใบลงเวลาสอน (ตัวอย่าง)</text>
    <text x="300" y="170" font-size="16" text-anchor="middle" fill="#64748B" font-family="sans-serif">ข้อมูลจำลองสำหรับโหมดทดลอง</text>
    <line x1="120" y1="290" x2="260" y2="290" stroke="#64748B"/>
    <line x1="340" y1="290" x2="480" y2="290" stroke="#64748B"/>
    <text x="190" y="315" font-size="14" text-anchor="middle" fill="#64748B" font-family="sans-serif">ผู้สอน</text>
    <text x="410" y="315" font-size="14" text-anchor="middle" fill="#64748B" font-family="sans-serif">หัวหน้าภาค</text>
  </svg>`,
)}`;

function error(status, message) {
  const err = new Error(message);
  err.status = status;
  err.data = { message };
  return err;
}

/*
 * จำลองการตรวจสิทธิ์ฝั่ง backend — ตอบ 403 เหมือนของจริง เพื่อทดสอบว่า UI รับมือได้
 * (backend จริงต้องตรวจแบบเดียวกันนี้ทุก endpoint ไม่พึ่งการซ่อนปุ่มฝั่ง UI)
 */
function requirePermission(user, ...permissions) {
  if (!permissions.some((permission) => can(user, permission))) {
    throw error(403, "คุณไม่มีสิทธิ์ดำเนินการนี้ (ข้อมูลจำลอง)");
  }
}

// ผู้ยื่นเห็นได้เฉพาะคำขอของตัวเอง ผู้มีสิทธิ์ดูคิวเห็นของผู้อื่นได้ — คืน true ถ้าเป็นเจ้าของ
function requireClaimAccess(user, claim) {
  const own = claim.owner_sub === user?.cognitoSub;

  if (!own && !can(user, P.CLAIM_VIEW_ALL)) {
    throw error(403, "คุณไม่มีสิทธิ์ดูคำขอนี้ (ข้อมูลจำลอง)");
  }

  return own;
}

// ผู้ที่ไม่มีสิทธิ์ดูข้อมูลส่วนบุคคลจะได้อีเมลที่ถูกปิดบังจาก backend (ไม่ใช่แค่ซ่อนที่หน้าจอ)
function redactClaim(user, claim) {
  if (can(user, P.PII_VIEW) || claim.owner_sub === user?.cognitoSub) {
    return claim;
  }

  return { ...claim, claimant_email: maskEmail(claim.claimant_email) };
}

// หลังผู้อนุมัติกดอนุมัติ ผ่านไป 2 นาที ระบบจะเปลี่ยนสถานะเป็น "จ่ายเงินแล้ว"
const DEV_AUTO_PAY_MS = 2 * 60 * 1000;

// ปิดบังเลขบัญชีเหลือ 4 ตัวท้าย (ใช้บันทึกในประวัติ ไม่เก็บเลขเต็ม)
const maskAccountNo = (value) => {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length < 4) return "";
  return `${"x".repeat(Math.max(digits.length - 4, 3))}${digits.slice(-4)}`;
};

// อนุมัติแล้วเกินเวลาที่กำหนด → จ่ายเงินแล้ว (จำลองงานตั้งเวลาของ backend)
function autoPayApproved() {
  const now = Date.now();

  claims.forEach((claim) => {
    if (
      claim.status === "APPROVED" &&
      claim.approved_at &&
      now - new Date(claim.approved_at).getTime() >= DEV_AUTO_PAY_MS
    ) {
      // ปลายทางการจ่าย = บัญชีของเจ้าของคำขอ (ต้องตรงกับที่แสดงในโปรไฟล์/ฐานข้อมูล)
      const payout = resolvePayoutAccount(claim);

      addLog(
        claim,
        "AUTO_PAY",
        "APPROVED",
        "PAID",
        `ระบบจ่ายเงินอัตโนมัติเข้าบัญชี ${payout.bank_name} เลขที่ ${maskAccountNo(
          payout.account_no,
        )} (โหมดทดลอง)`,
      );
      claim.status = "PAID";
      claim.paid_at = new Date().toISOString();
      claim.payment_bank_name = payout.bank_name;
      claim.payment_account_no = payout.account_no;
      claim.updated_at = claim.paid_at;
    }
  });
}

// ประเภทค่าตอบแทน ตรงกับ seed ใน docs/database/migrations/002_seed.sql
// กฎ/การตั้งค่าระบบ (เหมือนตาราง system_setting key = 'rules')
const MOCK_SETTINGS = {};
let MOCK_SETTINGS_AT = null;

const COMPENSATION_TYPES = [
  { id: 1, code: "TEACHING", name: "ค่าตอบแทนอาจารย์ผู้สอนบรรยาย", hourly_rate: 600 },
  { id: 2, code: "SPECIAL_LECTURER", name: "ค่าตอบแทนอาจารย์พิเศษภายนอก", hourly_rate: 900 },
];

export async function devMockRequest(path, options = {}) {
  autoPayApproved();

  const method = (options.method || "GET").toUpperCase();
  const url = new URL(path, "http://dev.local");
  const parts = url.pathname.split("/").filter(Boolean); // ["api", "claims", id, "actions"]
  const body =
    typeof options.body === "string"
      ? JSON.parse(options.body || "{}")
      : options.body || {};
  const user = getDevUser();

  // หน่วงนิดหน่อยให้เห็นสถานะกำลังโหลดเหมือนของจริง
  await new Promise((resolve) => setTimeout(resolve, 150));

  console.log(`[DEV MOCK] ${method} ${path}`);

  const [, resource, id, sub] = parts;

  switch (resource) {
    case "auth": {
      const profile =
        method === "POST" && body?.profile
          ? devSaveOwnProfile(user, body.profile)
          : devProfileOf(user);
      return {
        cognito_sub: user?.cognitoSub,
        username: user?.email,
        name: user?.name,
        groups: user?.groups || [],
        profile: clone(profile),
      };
    }

    case "term":
      return { terms: clone(TERMS) };

    case "period": {
      const termId = url.searchParams.get("term_id");
      const all = url.searchParams.get("all") === "true";
      const limitParam = url.searchParams.get("limit");
      const offsetParam = Number(url.searchParams.get("offset") || 0);
      const nowMs = Date.now();
      const enriched = PERIODS.map((p) => {
        const term = TERMS.find((t) => t.id === Number(p.term_id));
        const openMs = Date.parse(p.open_at);
        const closeMs = Date.parse(p.close_at);
        return {
          ...p,
          term_label: term ? `${term.semester}/${term.year}` : "",
          is_open_now: p.status === 1 && nowMs >= openMs && nowMs <= closeMs,
        };
      })
        .filter((p) => (!termId || String(p.term_id) === termId) && (all || p.is_open_now))
        .sort((a, b) => Date.parse(b.open_at) - Date.parse(a.open_at) || b.id - a.id);

      if (limitParam !== null) {
        const limit = Number(limitParam);
        const sliced = enriched.slice(offsetParam, offsetParam + limit);
        return {
          count: sliced.length,
          total: enriched.length,
          limit,
          offset: offsetParam,
          periods: clone(sliced),
        };
      }
      return { count: enriched.length, periods: clone(enriched) };
    }

    case "compensation-types":
      return { types: clone(COMPENSATION_TYPES) };

    case "courses": {
      const termId = url.searchParams.get("term_id");
      return { courses: !termId || termId === "3" ? clone(COURSES) : [] };
    }

    // POST /api/admin/sections | /api/admin/periods (เหมือน ClaimAdminMasterData)
    case "admin": {
      // กฎ/การตั้งค่า: ทุกบทบาทอ่านได้ แก้ได้เฉพาะผู้ดูแล (เหมือน ClaimAdminMasterData)
      if (id === "settings" && method === "GET") {
        return { rules: clone(MOCK_SETTINGS), updated_at: MOCK_SETTINGS_AT };
      }
      requirePermission(user, P.SETTINGS_MANAGE);
      if (id === "settings" && method === "PUT") {
        Object.assign(MOCK_SETTINGS, body?.rules || {});
        delete MOCK_SETTINGS.updatedAt;
        MOCK_SETTINGS_AT = new Date().toISOString();
        return { rules: clone(MOCK_SETTINGS), updated_at: MOCK_SETTINGS_AT };
      }
      if (id === "compensation-types") {
        if (method === "POST") {
          const code = String(body?.code || "").trim().toUpperCase();
          if (!/^[A-Z][A-Z0-9_]{1,39}$/.test(code)) throw error(400, "รหัสต้องเป็นตัวอักษรภาษาอังกฤษตัวใหญ่ ตัวเลข หรือ _");
          if (!String(body?.name || "").trim()) throw error(400, "กรุณาระบุชื่อประเภทค่าตอบแทน");
          if (COMPENSATION_TYPES.some((t) => t.code === code)) throw error(409, `รหัส ${code} มีอยู่แล้ว`);
          const type = { id: Math.max(0, ...COMPENSATION_TYPES.map((t) => t.id)) + 1, code, name: body.name.trim(), hourly_rate: Number(body.hourly_rate) || 0 };
          COMPENSATION_TYPES.push(type);
          return { type: clone(type) };
        }
        const target = COMPENSATION_TYPES.find((t) => t.id === Number(sub));
        if (!target) throw error(404, "ไม่พบประเภทค่าตอบแทนนี้");
        if (method === "PATCH") {
          if (body?.name !== undefined) target.name = String(body.name).trim();
          if (body?.hourly_rate !== undefined) target.hourly_rate = Number(body.hourly_rate);
          return { type: clone(target) };
        }
        if (method === "DELETE") {
          // คำขอจำลองใช้ type_id แบบข้อความ ถือว่าทุกคำขอใช้ประเภทแรก (TEACHING)
          if (claims.some((c) => Number(c.type_id) === target.id) || (target.id === 1 && claims.length)) {
            throw error(409, "มีคำขอเบิกใช้ประเภทนี้แล้ว ลบไม่ได้ (แก้ชื่อหรืออัตราแทนได้)");
          }
          COMPENSATION_TYPES.splice(COMPENSATION_TYPES.indexOf(target), 1);
          return { deleted: target.id };
        }
      }
      if (id === "terms" && method === "POST") {
        const year = Number(body?.year);
        const semester = Number(body?.semester);
        if (TERMS.some((t) => t.year === year && t.semester === semester)) throw error(409, `ภาค ${semester}/${year} มีอยู่แล้ว`);
        if (!body?.start_date || !body?.end_date || body.end_date <= body.start_date) throw error(400, "วันสิ้นสุดภาคต้องหลังวันเริ่มภาค");
        const term = { id: Math.max(0, ...TERMS.map((t) => t.id)) + 1, year, semester, label: `${semester}/${year}`, start_date: body.start_date, end_date: body.end_date };
        TERMS.unshift(term);
        return { term: clone(term) };
      }
      if (id === "periods") {
        if (method === "POST") {
          const termId = Number(body?.term_id);
          const month = Number(body?.month);
          const openAt = Date.parse(body?.open_at);
          const closeAt = Date.parse(body?.close_at);
          const status = body?.status === undefined ? 1 : Number(body.status);
          const term = TERMS.find((t) => t.id === termId);
          if (!term) throw error(400, "ไม่พบภาคการศึกษาที่เลือก");
          if (!Number.isInteger(month) || month < 1 || month > 12) {
            throw error(400, "เดือนของรอบต้องอยู่ระหว่าง 1 ถึง 12");
          }
          if (!Number.isFinite(openAt) || !Number.isFinite(closeAt) || openAt >= closeAt) {
            throw error(400, "วันเวลาปิดรับต้องอยู่หลังวันเวลาเปิดรับ");
          }
          if (PERIODS.some((p) => p.term_id === termId && p.month === month)) {
            throw error(409, "ภาคการศึกษานี้มีรอบของเดือนนี้อยู่แล้ว");
          }
          const periodId = Math.max(0, ...PERIODS.map((p) => p.id)) + 1;
          const created = {
            id: periodId,
            term_id: termId,
            month,
            status: status === 1 ? 1 : 0,
            open_at: new Date(openAt).toISOString(),
            close_at: new Date(closeAt).toISOString(),
          };
          PERIODS.push(created);
          return {
            period: {
              ...clone(created),
              term_label: `${term.semester}/${term.year}`,
              is_open_now: created.status === 1 && Date.now() >= openAt && Date.now() <= closeAt,
            },
          };
        }

        const periodId = Number(sub);
        const target = PERIODS.find((p) => p.id === periodId);
        if (method === "PATCH") {
          if (!target) throw error(404, "ไม่พบรอบการยื่นนี้");
          const openAt = body?.open_at !== undefined ? Date.parse(body.open_at) : Date.parse(target.open_at);
          const closeAt = body?.close_at !== undefined ? Date.parse(body.close_at) : Date.parse(target.close_at);
          const status = body?.status !== undefined ? Number(body.status) : target.status;
          if (!Number.isFinite(openAt) || !Number.isFinite(closeAt) || openAt >= closeAt) {
            throw error(400, "วันเวลาปิดรับต้องอยู่หลังวันเวลาเปิดรับ");
          }
          target.open_at = new Date(openAt).toISOString();
          target.close_at = new Date(closeAt).toISOString();
          target.status = status === 1 ? 1 : 0;
          const term = TERMS.find((t) => t.id === target.term_id);
          return {
            period: {
              ...clone(target),
              term_label: term ? `${term.semester}/${term.year}` : "",
              is_open_now: target.status === 1 && Date.now() >= openAt && Date.now() <= closeAt,
            },
          };
        }

        if (method === "DELETE") {
          if (!target) throw error(404, "ไม่พบรอบการยื่นนี้");
          if (claims.some((c) => Number(c.period_id) === periodId)) {
            throw error(409, "รอบนี้มีคำขอเบิกแล้ว ลบไม่ได้");
          }
          const idx = PERIODS.findIndex((p) => p.id === periodId);
          if (idx > -1) PERIODS.splice(idx, 1);
          return { deleted: periodId };
        }
      }

      if (id === "sections" && method === "POST") {
        const code = String(body?.course_code || "").trim().toUpperCase();
        const sectionNo = String(body?.section_no || "").trim();
        if (!code || !body?.course_name_th || !sectionNo || !body?.term_id) {
          throw error(400, "ข้อมูล section ไม่ครบ");
        }
        if (COURSES.some((c) => c.course_code === code && c.section_no === sectionNo)) {
          throw error(409, "ข้อมูลซ้ำกับที่มีอยู่แล้ว");
        }
        const sectionId = Math.max(...COURSES.map((c) => c.section_id)) + 1;
        COURSES.push({
          section_id: sectionId,
          course_code: code,
          course_name_th: body.course_name_th,
          course_name_en: body.course_name_en || "",
          section_no: sectionNo,
          term_id: Number(body.term_id),
          role: null,
          hour: 0,
          max_hour: 0,
        });
        return { section_id: sectionId };
      }
      throw error(404, `ไม่มี endpoint จำลองสำหรับ ${path}`);
    }

    case "audit-logs": {
      requirePermission(user, P.AUDIT_VIEW_ALL);

      // กรองแบบเดียวกับที่ backend ควรทำ: actor / action / from / to
      const actor = (url.searchParams.get("actor") || "").toLowerCase();
      const action = url.searchParams.get("action") || "";
      const from = url.searchParams.get("from") || "";
      const to = url.searchParams.get("to") || "";

      const filtered = logs.filter((l) => {
        const ownerEmail =
          claims.find((c) => c.id === l.claim_id)?.claimant_email || "";
        const at = String(l.created_at);

        return (
          (!actor ||
            String(l.actor_name).toLowerCase().includes(actor) ||
            (l.actor_name ===
              claims.find((c) => c.id === l.claim_id)?.claimant_name &&
              ownerEmail.toLowerCase().includes(actor))) &&
          (!action || l.action === action) &&
          (!from || at.slice(0, 10) >= from) &&
          (!to || new Date(at) <= new Date(to))
        );
      });

      // ใหม่สุดก่อน
      filtered.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

      return { logs: clone(filtered), next_cursor: null };
    }

    case "claims": {
      if (!id) {
        if (method === "GET") {
          const scope = url.searchParams.get("scope");

          requirePermission(
            user,
            scope === "report"
              ? P.DATA_EXPORT
              : scope === "review"
                ? P.CLAIM_VIEW_ALL
                : P.CLAIM_CREATE,
          );

          let list =
            scope === "review" || scope === "report"
              ? claims
                  .filter((c) => c.status !== "DRAFT")
                  .map((c) => redactClaim(user, c))
              : claims.filter((c) => c.owner_sub === user?.cognitoSub);

          const keyword = (url.searchParams.get("q") || "").trim().toLowerCase();
          if (keyword) {
            list = list.filter((claim) =>
              [
                claim.code,
                claim.id,
                claim.course_code,
                claim.course_name,
                claim.claimant_name,
                claim.claimant_email,
              ]
                .map((value) => String(value || "").toLowerCase())
                .some((value) => value.includes(keyword)),
            );
          }

          const dbStatus = url.searchParams.get("status");
          const statusById = {
            "1": "SUBMITTED",
            "2": "REVIEWED",
            "3": "APPROVED",
            "4": "REJECTED",
            "5": "RETURNED",
          };
          if (dbStatus) {
            const status = statusById[dbStatus] || dbStatus;
            list = list.filter((claim) => claim.status === status);
          }

          const termId = url.searchParams.get("term_id");
          if (termId) {
            list = list.filter(
              (claim) =>
                String(claim.academic_term ?? claim.term_id ?? "") === termId,
            );
          }

          const claimant = url.searchParams.get("claimant");
          if (claimant) {
            list = list.filter((claim) => claim.claimant_name === claimant);
          }

          const sortBy = url.searchParams.get("sort_by");
          if (sortBy === "submitted_at") {
            const direction =
              url.searchParams.get("sort_order") === "desc" ? -1 : 1;
            list.sort(
              (a, b) =>
                direction *
                (new Date(a.submitted_at || 0) -
                  new Date(b.submitted_at || 0)),
            );
          }

          const total = list.length;
          const page = Math.max(
            1,
            Number.parseInt(url.searchParams.get("page") || "1", 10) || 1,
          );
          const pageSizeValue = url.searchParams.get("page_size");
          const pageSize = pageSizeValue
            ? Math.max(1, Number.parseInt(pageSizeValue, 10) || 1)
            : null;
          if (pageSize) {
            list = list.slice((page - 1) * pageSize, page * pageSize);
          }

          return {
            claims: clone(list),
            total,
            ...(pageSize ? { page, page_size: pageSize } : {}),
          };
        }

        if (method === "POST") {
          requirePermission(user, P.CLAIM_CREATE);

          const claim = {
            ...body,
            id: uuid(),
            status: String(body.status ?? "1") === "0" ? "DRAFT" : "SUBMITTED",
            date: body.date || [],
            owner_sub: user?.cognitoSub,
            claimant_name: user?.name,
            claimant_email: user?.email,
            claimant_role: user?.roleKey,
            course_code:
              COURSES.find((c) => c.section_id === Number(body.section_id))
                ?.course_code || "",
            created_at: new Date().toISOString(),
            submitted_at: new Date().toISOString(),
          };
          claims = [claim, ...claims];
          return { id: claim.id, claim: clone(claim) };
        }

        if (method === "DELETE") {
          claims = claims.filter((c) => c.id !== body.id);
          return { ok: true };
        }
      }

      if (id === "batch-actions" && method === "POST") {
        requirePermission(user, P.CLAIM_REVIEW);
        const { action, claimIds, comment } = body;
        const targetClaims = claims.filter((c) => (claimIds || []).includes(c.id));
        const now = new Date().toISOString();
        let updatedCount = 0;

        targetClaims.forEach((c) => {
          if (action === "REVIEW_PASS" && c.status === "SUBMITTED") {
            addLog(c, "REVIEW_PASS", c.status, "REVIEWED", comment || "ผ่านการตรวจสอบ (ส่งต่อผู้อนุมัติ)");
            c.status = "REVIEWED";
            c.reviewed_at = now;
            c.reviewed_by_name = user?.name || "";
            c.updated_at = now;
            updatedCount += 1;
          }
        });

        return { ok: true, updatedCount };
      }

      const claim = claims.find((c) => c.id === id);
      if (!claim) throw error(404, "ไม่พบคำขอ (ข้อมูลจำลอง)");

      const isOwner = requireClaimAccess(user, claim);

      // POST /api/claims/{id}/pass | approve | reject | return
      const route =
        sub === "actions" ? ACTIONS_BY_NAME[body.action] : ACTION_ROUTES[sub];

      if (sub === "actions" && !route && method === "POST") {
        throw error(400, "ไม่รู้จัก action ที่ระบุ");
      }

      if (route && method === "POST") {
        if (route.permission) {
          requirePermission(user, route.permission);
        } else if (claim.status === "SUBMITTED") {
          // ส่งคืนตอนรอตรวจ = งานผู้ตรวจสอบ
          requirePermission(user, P.CLAIM_REVIEW);
        } else {
          // ส่งคืนตอนรออนุมัติ = งานผู้อนุมัติ
          requirePermission(user, P.CLAIM_APPROVE);
        }

        // /pass และการส่งคืนตอนรอตรวจ ทำได้เฉพาะผู้ตรวจสอบ (ไม่ใช่ผู้อนุมัติ)
        if (claim.status === "SUBMITTED" && can(user, P.CLAIM_APPROVE))
          throw error(403, "ขั้นรอตรวจเป็นงานของผู้ตรวจสอบ (ข้อมูลจำลอง)");

        if (isOwner)
          throw error(
            403,
            "ไม่สามารถตรวจสอบหรืออนุมัติคำขอของตัวเองได้ (ข้อมูลจำลอง)",
          );

        if (!route.from.includes(claim.status))
          throw error(409, "สถานะของคำขอไม่ตรงกับขั้นตอนนี้ (ข้อมูลจำลอง)");

        if (route.requireComment && !String(body.comment || "").trim())
          throw error(400, "กรุณาระบุเหตุผล");

        const now = new Date().toISOString();

        addLog(claim, route.action, claim.status, route.to, body.comment);
        claim.status = route.to;
        claim.updated_at = now;

        if (route.action === "REVIEW_PASS") {
          claim.reviewed_at = now;
          claim.reviewed_by_name = user?.name || "";
        } else {
          claim.decision_comment = body.comment || null;
          claim.decision_by = user?.name || "";
        }

        // จำลองระบบจ่ายเงินอัตโนมัติ: อนุมัติแล้วรอ 2 นาที สถานะเปลี่ยนเป็น "จ่ายเงินแล้ว"
        // ของจริง backend ต้องมีงานตั้งเวลา (เช่น EventBridge + Lambda) ทำแทนส่วนนี้
        if (route.action === "APPROVE") {
          claim.approved_at = now;
          // ผูกบัญชีปลายทาง (ของเจ้าของคำขอ) ไว้ตั้งแต่อนุมัติ เพื่อให้ตรงกับตอนจ่ายจริง
          const payout = resolvePayoutAccount(claim);
          claim.payment_bank_name = payout.bank_name;
          claim.payment_account_no = payout.account_no;
        }

        return { claim: clone(claim) };
      }

      // แก้ไขคำร้องที่ถูกส่งคืน แล้วส่งอีกครั้งบนคำขอเดิม
      if (sub === "resend" && method === "POST") {
        if (!isOwner) throw error(403, "ส่งใหม่ได้เฉพาะเจ้าของคำขอ (ข้อมูลจำลอง)");

        if (claim.status !== "RETURNED") {
          throw error(409, "ส่งใหม่ได้เฉพาะคำร้องที่ถูกส่งคืนแก้ไข");
        }

        const now = new Date().toISOString();
        addLog(claim, "RESUBMIT", "RETURNED", "SUBMITTED");

        Object.assign(claim, body, {
          id: claim.id,
          status: "SUBMITTED",
          submitted_at: now,
          updated_at: now,
        });

        return { claim: clone(claim) };
      }

      // ยื่นคำร้องเดิมอีกครั้งหลังแก้ไข
      if (sub === "submit" && method === "POST") {
        if (!isOwner)
          throw error(403, "ยื่นใหม่ได้เฉพาะเจ้าของคำขอ (ข้อมูลจำลอง)");

        if (claim.status !== "RETURNED") {
          throw error(409, "ยื่นซ้ำได้เฉพาะคำร้องที่ถูกส่งกลับ");
        }

        addLog(claim, "RESUBMIT", "RETURNED", "SUBMITTED");

        Object.assign(claim, body, {
          id: claim.id,
          status: "SUBMITTED",
          submitted_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });

        return { claim: clone(claim) };
      }

      if (sub === "history") {
        requirePermission(user, P.AUDIT_VIEW);

        return {
          history: clone(logs.filter((l) => l.claim_id === id)),
        };
      }

      if (sub === "evidence") {
        if (method === "GET") {
          requirePermission(user, P.EVIDENCE_VIEW);

          // คำขอที่ยื่นแล้ว: ไฟล์ที่ลงทะเบียนไว้ + ไฟล์ตัวอย่าง (เอกสารลงนาม + หลักฐานประกอบ)
          const registered = devEvidence[claim.id] || [];
          const evidence =
            claim.status === "DRAFT"
              ? []
              : registered.length > 0
                ? registered
                : [
                    {
                      id: `ev-signed-${claim.id}`,
                      file_name: "แบบขอเบิกที่ลงนามแล้ว (ตัวอย่าง).svg",
                      content_type: "image/svg+xml",
                      file_size: 2048,
                      evidence_type: "signed_form",
                      download_url: SAMPLE_EVIDENCE_URL,
                    },
                    {
                      id: `ev-${claim.id}`,
                      file_name: "ใบลงเวลาสอน (ตัวอย่าง).svg",
                      content_type: "image/svg+xml",
                      file_size: 2048,
                      evidence_type: "supporting",
                      download_url: SAMPLE_EVIDENCE_URL,
                    },
                  ];
          return {
            evidence,
            count: evidence.length,
            hasEvidence: evidence.length > 0,
          };
        }

        // ลงทะเบียนไฟล์ที่อัปโหลดแล้ว (รองรับทั้งไฟล์เดียวและ batch { files })
        if (method === "POST") {
          const items = Array.isArray(body?.files)
            ? body.files
            : body?.file_name
              ? [body]
              : [];
          const added = items.map((item, idx) => ({
            id: item.evidence_id || `ev-${Date.now()}-${(devEvidence[claim.id] || []).length + idx}`,
            claim_id: claim.id,
            file_name: item.file_name || "ไฟล์แนบ",
            content_type: item.content_type || "",
            file_size: item.file_size || 0,
            evidence_type: item.evidence_type || "supporting",
            download_url: SAMPLE_EVIDENCE_URL,
          }));
          devEvidence[claim.id] = [...(devEvidence[claim.id] || []), ...added];
          if (Array.isArray(body?.files)) {
            return { results: added.map((ev) => ({ ok: true, evidence: ev })) };
          }
          return added[0] ?? { ok: true };
        }
        return { ok: true };
      }

      return clone(redactClaim(user, claim));
    }

    default:
      throw error(404, `ไม่มี endpoint จำลองสำหรับ ${path}`);
  }
}