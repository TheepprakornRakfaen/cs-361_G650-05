/*
 * [FR10] นำเข้า/ส่งออกรายวิชา (section) เป็นไฟล์ CSV
 * ส่งออกกับนำเข้าใช้หัวคอลัมน์ชุดเดียวกัน ไฟล์ที่ส่งออกจึงแก้แล้วนำกลับเข้าได้
 */

export const COURSE_CSV_HEADERS = [
  "course_code",
  "course_name_th",
  "course_name_en",
  "section_no",
  "term",
];

export const MAX_IMPORT_ROWS = 300;

// แยก CSV ตามมาตรฐาน RFC 4180 (รองรับ "..." , "" และขึ้นบรรทัดในเครื่องหมายคำพูด)
export function parseCsv(text) {
  const src = String(text ?? "").replace(/^﻿/, "");
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];

    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        quoted = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }

  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

// ค่าที่ toCsv ใส่ ' นำหน้ากันสูตร Excel → ตัดออกตอนนำเข้า
const clean = (value) => String(value ?? "").trim().replace(/^'(?=[=+\-@])/, "");

function findTerm(value, terms) {
  const v = clean(value);
  if (!v) return null;
  return (
    terms.find((t) => String(t.id) === v) ||
    terms.find((t) => (t.label || `${t.semester}/${t.year}`) === v) ||
    null
  );
}

/*
 * ตรวจไฟล์ก่อนนำเข้า คืน { rows, error }
 * แต่ละแถวมี error = "" ถ้าผ่าน หรือข้อความบอกว่าผิดตรงไหน
 * defaultTerm ใช้เมื่อแถวไม่ได้ระบุภาค
 */
export function parseCourseImport(text, terms = [], defaultTerm = null) {
  const table = parseCsv(text);

  if (table.length < 2) {
    return { rows: [], error: "ไฟล์ไม่มีข้อมูล (ต้องมีหัวคอลัมน์และอย่างน้อย 1 แถว)" };
  }

  const header = table[0].map((h) => clean(h).toLowerCase());
  const missing = ["course_code", "course_name_th", "section_no"].filter((h) => !header.includes(h));

  if (missing.length) {
    return {
      rows: [],
      error: `ไม่พบคอลัมน์ ${missing.join(", ")} — ใช้ไฟล์ต้นแบบ (หัวคอลัมน์ ${COURSE_CSV_HEADERS.join(", ")})`,
    };
  }

  const body = table.slice(1);

  if (body.length > MAX_IMPORT_ROWS) {
    return { rows: [], error: `นำเข้าได้ครั้งละไม่เกิน ${MAX_IMPORT_ROWS} แถว (ไฟล์นี้มี ${body.length} แถว)` };
  }

  const col = (cells, name) => {
    const index = header.indexOf(name);
    return index === -1 ? "" : clean(cells[index]);
  };

  const seen = new Set();

  const rows = body.map((cells, i) => {
    const courseCode = col(cells, "course_code").toUpperCase();
    const sectionNo = col(cells, "section_no");
    const termCell = col(cells, "term");
    const term = termCell ? findTerm(termCell, terms) : defaultTerm;
    const row = {
      line: i + 2,
      course_code: courseCode,
      course_name_th: col(cells, "course_name_th"),
      course_name_en: col(cells, "course_name_en"),
      section_no: sectionNo,
      term_id: term?.id ?? null,
      term_label: term ? term.label || `${term.semester}/${term.year}` : termCell,
      error: "",
    };

    const problems = [];
    if (!/^[A-Z]{2,4}\d{3}$/.test(courseCode)) problems.push("รหัสวิชาต้องเป็นตัวอักษร 2-4 ตัว + เลข 3 หลัก เช่น CS361");
    if (!row.course_name_th) problems.push("ไม่มีชื่อวิชาภาษาไทย");
    if (row.course_name_th.length > 200 || row.course_name_en.length > 200) problems.push("ชื่อวิชายาวเกิน 200 ตัวอักษร");
    if (!/^\d{1,10}$/.test(sectionNo)) problems.push("Section ต้องเป็นตัวเลข");
    if (!term) problems.push(termCell ? `ไม่พบภาคการศึกษา ${termCell}` : "ไม่ได้ระบุภาคการศึกษา");

    const key = `${courseCode}|${sectionNo}|${row.term_id}`;
    if (!problems.length && seen.has(key)) problems.push("ซ้ำกับแถวก่อนหน้าในไฟล์");
    seen.add(key);

    row.error = problems.join(" · ");
    return row;
  });

  return { rows, error: "" };
}

// แถวสำหรับส่งออก จากผลของ GET /api/courses?all=true
export function coursesToCsvRows(courses = []) {
  const seen = new Set();
  return courses
    .filter((c) => {
      const key = c.section_id ?? `${c.course_code}|${c.section_no}|${c.term_id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((c) => [
      c.course_code || "",
      c.course_name_th || "",
      c.course_name_en || "",
      c.section_no || "",
      c.term_label || "",
    ]);
}
