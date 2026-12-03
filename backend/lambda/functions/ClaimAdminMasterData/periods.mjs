// ตรวจสอบข้อมูลรอบการยื่นคำร้อง (claim_period)

const toPositiveInt = (value) => {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
};

const parseIsoTimestamp = (value) => {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
};

const normalizeStatus = (value) => {
  if (value === undefined || value === null) return 1;
  const num = Number(value);
  return num === 0 || num === 1 ? num : null;
};

// section_ids: undefined = ไม่ระบุ · [] = ทุก section ในภาค · [1,2] = เฉพาะ section ที่เลือก
export function normalizeSectionIds(value) {
  if (value === undefined || value === null) return { data: undefined };
  if (!Array.isArray(value)) return { error: "section_ids ต้องเป็นรายการ" };
  const ids = [];
  for (const v of value) {
    const n = toPositiveInt(v);
    if (!n) return { error: "section_ids มีค่าที่ไม่ถูกต้อง" };
    if (!ids.includes(n)) ids.push(n);
  }
  return { data: ids };
}

export function normalizePeriodCreate(body = {}) {
  const termId = toPositiveInt(body.term_id);
  const month = toPositiveInt(body.month);
  const openAt = parseIsoTimestamp(body.open_at);
  const closeAt = parseIsoTimestamp(body.close_at);
  const status = normalizeStatus(body.status);
  const sections = normalizeSectionIds(body.section_ids);

  if (sections.error) return { error: sections.error };
  if (!termId) {
    return { error: "กรุณาเลือกภาคการศึกษา" };
  }
  if (!month || month < 1 || month > 12) {
    return { error: "เดือนของรอบต้องอยู่ระหว่าง 1 ถึง 12" };
  }
  if (!openAt || !closeAt) {
    return { error: "กรุณาระบุวันเวลาเปิดและปิดรับคำร้องให้ถูกต้อง" };
  }
  if (Date.parse(openAt) >= Date.parse(closeAt)) {
    return { error: "วันเวลาปิดรับต้องอยู่หลังวันเวลาเปิดรับ" };
  }
  if (status === null) {
    return { error: "สถานะรอบต้องเป็น 0 (ปิด) หรือ 1 (เปิด)" };
  }

  return {
    data: {
      term_id: termId,
      month,
      open_at: openAt,
      close_at: closeAt,
      status,
      section_ids: sections.data ?? [],
    },
  };
}

export function normalizePeriodPatch(body = {}, current = {}) {
  const hasOpen = body.open_at !== undefined;
  const hasClose = body.close_at !== undefined;
  const hasStatus = body.status !== undefined;
  const sections = normalizeSectionIds(body.section_ids);
  if (sections.error) return { error: sections.error };
  const hasSections = sections.data !== undefined;

  if (!hasOpen && !hasClose && !hasStatus && !hasSections) {
    return { error: "ไม่มีข้อมูลที่ต้องการแก้ไข" };
  }

  const openAt = hasOpen
    ? parseIsoTimestamp(body.open_at)
    : parseIsoTimestamp(
        current.open_at instanceof Date
          ? current.open_at.toISOString()
          : String(current.open_at ?? ""),
      );
  const closeAt = hasClose
    ? parseIsoTimestamp(body.close_at)
    : parseIsoTimestamp(
        current.close_at instanceof Date
          ? current.close_at.toISOString()
          : String(current.close_at ?? ""),
      );
  const status = hasStatus
    ? body.status === 0 || body.status === 1 || body.status === "0" || body.status === "1"
      ? Number(body.status)
      : null
    : Number(current.status ?? 0);

  if (!openAt || !closeAt) {
    return { error: "วันเวลาเปิดหรือปิดรับคำร้องไม่ถูกต้อง" };
  }
  if (Date.parse(openAt) >= Date.parse(closeAt)) {
    return { error: "วันเวลาปิดรับต้องอยู่หลังวันเวลาเปิดรับ" };
  }
  if (status === null || (status !== 0 && status !== 1)) {
    return { error: "สถานะรอบต้องเป็น 0 (ปิด) หรือ 1 (เปิด)" };
  }

  const data = { open_at: openAt, close_at: closeAt, status };
  if (hasSections) data.section_ids = sections.data; // ไม่ส่ง = ไม่แก้รายการ section
  return { data };
}
