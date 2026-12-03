// ตรวจสอบข้อมูลพื้นฐานที่ผู้ดูแลระบบแก้ได้: ประเภทค่าตอบแทน, ภาคการศึกษา, การตั้งค่าระบบ
// คืน { data } ถ้าถูกต้อง หรือ { error } พร้อมข้อความภาษาไทย

const CODE_RE = /^[A-Z][A-Z0-9_]{1,39}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const text = (value) => (typeof value === "string" ? value.trim() : "");

const toRate = (value) => {
  if (value === undefined || value === null || value === "") return null;
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 && num <= 100000
    ? Math.round(num * 100) / 100
    : null;
};

const toDate = (value) => {
  const v = text(value);
  if (!DATE_RE.test(v)) return null;
  const ms = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === v ? v : null;
};

// ---------- ประเภทค่าตอบแทน (compensation_type) ----------

export function normalizeCompTypeCreate(body = {}) {
  const code = text(body.code).toUpperCase();
  const name = text(body.name);
  const rate = toRate(body.hourly_rate);

  if (!CODE_RE.test(code)) {
    return { error: "รหัสต้องเป็นตัวอักษรภาษาอังกฤษตัวใหญ่ ตัวเลข หรือ _ (2–40 ตัว) เช่น TA_ASSIST" };
  }
  if (!name || name.length > 200) return { error: "กรุณาระบุชื่อประเภทค่าตอบแทน (ไม่เกิน 200 ตัวอักษร)" };
  if (rate === null) return { error: "อัตราต่อชั่วโมงต้องเป็นตัวเลข 0–100,000" };

  return { data: { code, name, hourly_rate: rate } };
}

export function normalizeCompTypePatch(body = {}) {
  const data = {};

  if (body.name !== undefined) {
    const name = text(body.name);
    if (!name || name.length > 200) return { error: "ชื่อประเภทค่าตอบแทนต้องไม่ว่างและไม่เกิน 200 ตัวอักษร" };
    data.name = name;
  }
  if (body.hourly_rate !== undefined) {
    const rate = toRate(body.hourly_rate);
    if (rate === null) return { error: "อัตราต่อชั่วโมงต้องเป็นตัวเลข 0–100,000" };
    data.hourly_rate = rate;
  }
  if (!Object.keys(data).length) return { error: "ไม่มีข้อมูลที่จะแก้ไข" };

  return { data };
}

// ---------- ภาคการศึกษา (academic_term) ----------

function checkTermDates(start, end) {
  if (!start || !end) return "วันเริ่ม/วันสิ้นสุดภาคต้องอยู่ในรูปแบบ YYYY-MM-DD";
  if (end <= start) return "วันสิ้นสุดภาคต้องหลังวันเริ่มภาค";
  return "";
}

export function normalizeTermCreate(body = {}) {
  const year = Number(body.year);
  const semester = Number(body.semester);
  const start = toDate(body.start_date);
  const end = toDate(body.end_date);

  if (!Number.isInteger(year) || year < 2500 || year > 2700) {
    return { error: "ปีการศึกษาต้องเป็นปี พ.ศ. เช่น 2569" };
  }
  if (![1, 2, 3].includes(semester)) return { error: "ภาคการศึกษาต้องเป็น 1, 2 หรือ 3 (ฤดูร้อน)" };
  const dateError = checkTermDates(start, end);
  if (dateError) return { error: dateError };

  return { data: { year, semester, start_date: start, end_date: end } };
}

export function normalizeTermPatch(body = {}, current = {}) {
  const start = body.start_date !== undefined ? toDate(body.start_date) : current.start_date;
  const end = body.end_date !== undefined ? toDate(body.end_date) : current.end_date;

  if (body.start_date === undefined && body.end_date === undefined) {
    return { error: "ไม่มีข้อมูลที่จะแก้ไข" };
  }
  const dateError = checkTermDates(start, end);
  if (dateError) return { error: dateError };

  return { data: { start_date: start, end_date: end } };
}

// ---------- การตั้งค่าระบบ (system_setting key = 'rules') ----------
// เก็บเฉพาะคีย์ที่รู้จัก ค่าตัวเลขต้องอยู่ในช่วงที่สมเหตุสมผล ค่าอื่นทิ้ง

const NUMBER_RULES = {
  dailyMaxHours: [1, 24],
  monthlyMaxHoursTA: [1, 744],
  monthlyMaxHoursTeacher: [1, 744],
  courseDefaultQuota: [1, 1000],
  slaBusinessDays: [1, 60],
  annualBudget: [0, 1e10],
  termBudget: [0, 1e10],
  budgetAlertThresholdPercent: [1, 100],
  currentAcademicYear: [2500, 2700],
  currentSemester: [1, 3],
};

const BOOLEAN_RULES = [
  "requireEvidence",
  "checkDuplicateClaims",
  "checkOverlappingSessions",
  "checkQuotaBreach",
  "checkClaimantBankInfo",
];

export function normalizeRules(body = {}) {
  const input = body && typeof body === "object" && body.rules && typeof body.rules === "object" ? body.rules : body;
  const data = {};

  for (const [key, [min, max]] of Object.entries(NUMBER_RULES)) {
    if (input[key] === undefined) continue;
    const num = Number(input[key]);
    if (!Number.isFinite(num) || num < min || num > max) {
      return { error: `ค่า ${key} ต้องอยู่ระหว่าง ${min} ถึง ${max}` };
    }
    data[key] = num;
  }

  for (const key of BOOLEAN_RULES) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== "boolean") return { error: `ค่า ${key} ต้องเป็น true หรือ false` };
    data[key] = input[key];
  }

  if (input.policyNotice !== undefined) {
    const notice = text(input.policyNotice);
    if (notice.length > 2000) return { error: "ข้อความประกาศยาวเกิน 2,000 ตัวอักษร" };
    data.policyNotice = notice;
  }

  if (!Object.keys(data).length) return { error: "ไม่มีค่าที่จะบันทึก" };
  return { data };
}
