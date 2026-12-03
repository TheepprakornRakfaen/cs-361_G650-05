import assert from "node:assert/strict";
import test from "node:test";
import { parseCsv, parseCourseImport, coursesToCsvRows, COURSE_CSV_HEADERS } from "../src/utils/courseCsv.js";
import { toCsv } from "../src/utils/csv.js";

const TERMS = [
  { id: 3, semester: 1, year: 2569, label: "1/2569" },
  { id: 2, semester: 2, year: 2568, label: "2/2568" },
];

test("แยก CSV ที่มีเครื่องหมายคำพูด จุลภาค และ BOM", () => {
  const rows = parseCsv('﻿a,b\r\n"x, y","say ""hi"""\n\n');
  assert.deepEqual(rows, [["a", "b"], ["x, y", 'say "hi"']]);
});

test("นำเข้าแถวที่ถูกต้อง และบอกแถวที่ผิดพร้อมเหตุผล", () => {
  const csv = [
    "course_code,course_name_th,course_name_en,section_no,term",
    "cs361,สถาปัตยกรรมซอฟต์แวร์,Cloud Architecture,650001,1/2569",
    "CS1,ผิด,,650001,1/2569",
    "CS213,โครงสร้างข้อมูล,,abc,9/9999",
    "CS361,ซ้ำ,,650001,3",
  ].join("\n");
  const { rows, error } = parseCourseImport(csv, TERMS);
  assert.equal(error, "");
  assert.equal(rows.length, 4);
  assert.equal(rows[0].error, "");
  assert.equal(rows[0].course_code, "CS361");
  assert.equal(rows[0].term_id, 3);
  assert.match(rows[1].error, /รหัสวิชา/);
  assert.match(rows[2].error, /Section/);
  assert.match(rows[2].error, /ไม่พบภาคการศึกษา/);
  assert.match(rows[3].error, /ซ้ำ/);
});

test("ไฟล์ไม่มีคอลัมน์ที่จำเป็นถูกปฏิเสธทั้งไฟล์", () => {
  const { rows, error } = parseCourseImport("code,name\nCS361,x", TERMS);
  assert.equal(rows.length, 0);
  assert.match(error, /course_code/);
});

test("ไม่ระบุภาคในไฟล์ใช้ภาคตั้งต้น", () => {
  const { rows } = parseCourseImport("course_code,course_name_th,section_no\nCS101,พื้นฐาน,1", TERMS, TERMS[0]);
  assert.equal(rows[0].term_id, 3);
  assert.equal(rows[0].error, "");
});

test("ไฟล์ที่ส่งออกนำกลับเข้าได้ครบ (รวมค่าที่ถูกกันสูตร Excel)", () => {
  const exported = toCsv(COURSE_CSV_HEADERS, coursesToCsvRows([
    { section_id: 1, course_code: "CS361", course_name_th: "-ทดสอบ, ชื่อ", course_name_en: "", section_no: "650001", term_label: "1/2569" },
    { section_id: 1, course_code: "CS361", course_name_th: "-ทดสอบ, ชื่อ", section_no: "650001", term_label: "1/2569" },
  ]));
  const { rows } = parseCourseImport(exported, TERMS);
  assert.equal(rows.length, 1, "section ซ้ำจาก staff หลายคนต้องเหลือแถวเดียว");
  assert.equal(rows[0].course_name_th, "-ทดสอบ, ชื่อ");
  assert.equal(rows[0].error, "");
});
