import React, { useEffect, useRef, useState } from "react";

import {
  ArrowRight,
  UploadCloud,
  FileText,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Wallet,
  Pencil,
  Send,
  Save,
  Plus,
  Loader2,
  Download,
  Printer,
  FileSignature,
} from "lucide-react";

import { C } from "../theme";
import SectionCard from "../components/SectionCard";
import Field from "../components/Field";
import Select from "../components/Select";
import SummaryRow from "../components/SummaryRow";
import NumberCombo from "../components/NumberCombo";
import {
  sessionMinutes,
  formatDuration,
  hoursToParts,
  formatThaiDate,
  roundMoney,
  resolveEditSessionParts,
} from "../utils/time";
import { HOURLY_RATE } from "../data/rates";
import { downloadSignFormPdf, printSignForm } from "../utils/signForm";
import { getClaimEvidence, getCompensationTypes } from "../services/api";
import { getCompType } from "../services/claimMapper";
import { STATUS } from "../data/workflow";

const STEP_TITLES = [
  "ข้อมูล",
  "รายละเอียดคำขอ",
  "เอกสารลงนามและหลักฐาน",
  "ตรวจสอบความถูกต้อง",
];

/*
 * ขอบเขตข้อมูลที่ยอมให้กรอก (กันข้อมูลผิด เช่น ปี 0309 หรือชั่วโมงติดลบ)
 * TODO: SEMESTER_START ใช้ 1 มิ.ย. 2569 ไปก่อน รอยืนยันวันเปิดภาค 1/2569
 */
const SEMESTER_START = "2026-06-01";
const MAX_HOURS_PER_DAY = 12;
const MAX_SESSIONS = 20;

// ตัวเลือกในช่องเวลา (พิมพ์เลขอื่นเองได้ เช่น 47 นาที)
const HOUR_OPTIONS = Array.from({ length: MAX_HOURS_PER_DAY + 1 }, (_, i) => i);
const MINUTE_OPTIONS = Array.from({ length: 12 }, (_, i) => i * 5);
const MAX_NOTES_LENGTH = 500;
const MAX_FILE_MB = 10;
const MAX_FILES = 5;
const MAX_SIGNED_FILES = 3;

// สถานะที่ "ใช้ชั่วโมงไปแล้ว" — คำขอเหล่านี้ห้ามเบิกวันสอนซ้ำ (แบบร่าง/ไม่อนุมัติ/ส่งกลับ ไม่นับ)
const COUNTED_CLAIM_STATUSES = [
  STATUS.SUBMITTED,
  STATUS.REVIEWED,
  STATUS.APPROVED,
  STATUS.PAID,
];
const ALLOWED_FILE_EXTENSIONS = [".pdf", ".jpg", ".jpeg", ".png"];

// วันนี้ในรูปแบบ YYYY-MM-DD ตามเวลาเครื่อง (ใช้กับ min/max ของ input type="date")
function todayISO() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 10);
}

// ตรวจวันที่สอน คืนข้อความ error หรือ "" ถ้าถูกต้อง
function validateTeachingDate(value) {
  if (!value) {
    return "กรุณาระบุวันที่สอน";
  }

  const date = new Date(`${value}T00:00:00`);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(date.getTime())) {
    return "รูปแบบวันที่ไม่ถูกต้อง";
  }

  if (value < SEMESTER_START) {
    return `วันที่สอนต้องไม่ก่อนวันเปิดภาค (${formatThaiDate(SEMESTER_START)})`;
  }

  if (value > todayISO()) {
    return "ยังเบิกวันที่ยังไม่ถึงไม่ได้";
  }

  return "";
}

// ตรวจเวลาสอนของวันสอน 1 แถว (ชั่วโมง + นาที) คืนข้อความ error หรือ ""
function validateSessionTime(session) {
  if (session.hours === "" && session.minutes === "") {
    return "กรุณาระบุเวลาสอน";
  }

  if (Number(session.minutes || 0) > 59) {
    return "นาทีต้องอยู่ระหว่าง 0–59";
  }

  const minutes = sessionMinutes(session);

  if (minutes <= 0) {
    return "เวลาสอนต้องมากกว่า 0";
  }

  if (minutes > MAX_HOURS_PER_DAY * 60) {
    return `ไม่เกิน ${MAX_HOURS_PER_DAY} ชั่วโมงต่อวัน`;
  }

  return "";
}

let sessionCounter = 0;

// แถววันสอนเปล่า (id ใช้เป็น key ของ React)
function emptySession() {
  sessionCounter += 1;
  return {
    id: `s-${Date.now()}-${sessionCounter}`,
    date: "",
    hours: "",
    minutes: "",
  };
}

// ตรวจไฟล์หลักฐาน คืนข้อความ error หรือ "" ถ้าถูกต้อง
function validateFile(file) {
  const name = file.name.toLowerCase();

  if (!ALLOWED_FILE_EXTENSIONS.some((ext) => name.endsWith(ext))) {
    return "รองรับเฉพาะไฟล์ PDF, JPG, PNG";
  }

  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    return `ไฟล์ต้องมีขนาดไม่เกิน ${MAX_FILE_MB} MB`;
  }

  return "";
}

export default function CreateClaim({
  presetCourse,
  presetSectionId,
  presetRound,
  initialClaim,
  courses = [],
  rounds = [],
  terms = [],
  periods = [],
  selectedTermId,
  onTermChange,
  selectedPeriodId,
  onPeriodChange,
  termLoading = false,
  periodLoading = false,
  courseLoading = false,
  courseError = "",
  termError = "",
  onSubmit,
  onSaveDraft,
  user,
  onCancel,
  // คำขอของผู้ใช้เอง — ใช้ตรวจวันสอนซ้ำกับคำขอที่ยื่นไปแล้วในรอบ/วิชาเดียวกัน
  claims = [],
}) {
  const isEditing = Boolean(initialClaim);

  const normalizeCourse = (course) => {
    if (!course) return null;

    const role = course.role || "";

    const positionLabel =
      role === "INSTRUCTOR"
        ? "อาจารย์ผู้สอน"
        : role === "TA"
          ? "ผู้ช่วยสอน (TA)"
          : role || "ไม่ระบุตำแหน่ง";

    return {
      ...course,

      // รองรับทั้งข้อมูลเก่าและข้อมูลจาก API
      code: course.code || course.course_code || "",
      name: course.name || course.course_name_th || course.course_name_en || "",

      sectionId: course.section_id ?? course.sectionId ?? course.id ?? null,

      // assignment จาก API
      position: role,
      positionLabel,

      // ชั่วโมงที่ใช้ไป / quota / คงเหลือ
      used: Number(course.used ?? course.hour ?? 0),
      quota: Number(course.quota ?? course.max_hour ?? 45),
      remaining: Number(
        course.remaining ??
          course.remaining_hour ??
          Math.max(Number(course.max_hour ?? 45) - Number(course.hour ?? 0), 0),
      ),

      // rate ถ้ามีจาก backend ใช้ได้เลย
      rate: Number(course.rate || 0),
      rateSource:
        course.rateSource ||
        (role ? `ตามข้อมูลการมอบหมาย: ${positionLabel}` : ""),
    };
  };

  // รอบที่เลือกผูก section ไว้ → แสดงเฉพาะ section ในรอบนั้น (section_ids ว่าง = ทุก section)
  const selectedPeriodForCourses = periods.find(
    (period) => Number(period.id) === Number(selectedPeriodId),
  );
  const periodSectionIds = Array.isArray(selectedPeriodForCourses?.section_ids)
    ? selectedPeriodForCourses.section_ids.map(Number)
    : [];

  const normalizedCourses = courses
    .map(normalizeCourse)
    .filter(Boolean)
    .filter(
      (course) =>
        periodSectionIds.length === 0 ||
        periodSectionIds.includes(Number(course.sectionId)),
    );

  const firstCourse =
    normalizedCourses.find(
      (course) =>
        presetSectionId != null &&
        String(
          course.sectionId
        ) ===
          String(
            presetSectionId
          )
    ) ||
    normalizedCourses.find(
      (course) =>
        course.code ===
        presetCourse
    ) ||
    normalizedCourses[0];

  const [step, setStep] = useState(1);

  // อาจารย์ไม่ต้องแนบไฟล์ ข้ามขั้นที่ 3 (เอกสารลงนามและหลักฐาน) — ขั้นนี้มีเฉพาะ TA
  const needsFiles = getCompType(user?.roleKey) === "TA";
  const visibleSteps = STEP_TITLES
    .map((title, index) => ({ title, num: index + 1 }))
    .filter((item) => needsFiles || item.num !== 3);

  // เปลี่ยนขั้นตอนแล้วเลื่อนกลับขึ้นไปบนสุด (ไม่ค้างอยู่ตรงปุ่มด้านล่าง)
  const firstStepRender = useRef(true);
  useEffect(() => {
    if (firstStepRender.current) {
      firstStepRender.current = false;
      return;
    }
    document.querySelector("main")?.scrollTo({ top: 0, behavior: "smooth" });
  }, [step]);

  const initialTerm =
    terms.find(
      (term) =>
        String(term.id) ===
        String(
          selectedTermId
        )
    );

  const [form, setForm] = useState(() => {
    if (initialClaim) {
      return {
        semester: initialClaim.semester || "1/2569",
        termId: initialClaim.termId || "",
        round: initialClaim.round || "",
        status: initialClaim.status || 0,
        periodId: initialClaim.periodId || "",
        sectionId: initialClaim.sectionId || "",
        courseCode: initialClaim.courseCode || "",
        courseName: initialClaim.courseName || "",
        rate: Number(initialClaim.rate || 0),
        compTypeId:
          initialClaim.typeId != null ? String(initialClaim.typeId) : "",
        // คำขอใหม่มี sessions (หลายวัน) ส่วนคำขอเก่ามีแค่วันเดียว + ชั่วโมงทศนิยม
        sessions:
          Array.isArray(initialClaim.sessions) &&
          initialClaim.sessions.length > 0
            ? resolveEditSessionParts(
                initialClaim.sessions,
                initialClaim.hours,
              ).map((s) => ({
                ...emptySession(),
                ...s,
              }))
            : [
                {
                  ...emptySession(),
                  date: /^\d{4}-\d{2}-\d{2}$/.test(
                    initialClaim.teachingDate || "",
                  )
                    ? initialClaim.teachingDate
                    : "",
                  ...hoursToParts(initialClaim.hours),
                },
              ],
        notes: initialClaim.notes || "",
        fileName: initialClaim.evidence || "",
      };
    }

    return {
      semester:
        initialTerm
          ? `${initialTerm.semester}/${initialTerm.year}`
          : "",

      termId:
        selectedTermId ?? "",

      round: presetRound
        ? `${presetRound.label || ""} · ${presetRound.period || ""}`
        : rounds[0]
          ? `${rounds[0].label || ""} · ${rounds[0].period || ""}`
          : "",

      periodId: presetRound?.id || "",

      sectionId: presetSectionId ?? firstCourse?.sectionId ?? "",

      courseCode: presetCourse || firstCourse?.code || "",

      courseName: firstCourse?.name || "",

      rate: Number(firstCourse?.rate || 0),

      // compensation_type.id จาก backend — ว่างไว้ก่อน แล้วเลือก TEACHING ให้เมื่อโหลดรายการเสร็จ
      compTypeId:
        initialClaim?.typeId != null ? String(initialClaim.typeId) : "",

      sessions: [emptySession()],

      notes: "",

      fileName: "",
    };
  });

  const [errors, setErrors] = useState({});

  // หลักฐานแนบได้หลายไฟล์ (เก็บ File object จริงไว้ upload ตอนยื่น)
  const [
    evidenceFiles,
    setEvidenceFiles,
  ] = useState([]);

  const fileInputRef = useRef(null);

  // เอกสารลงนาม (สแกนหลังลงนามจริง) — แยกจากหลักฐานประกอบ
  const [signedFiles, setSignedFiles] = useState([]);
  const signedInputRef = useRef(null);

  // จำนวนเอกสารลงนามที่มีในระบบแล้ว (กรณีแก้ไขคำขอที่ถูกส่งกลับ ไม่ต้องแนบซ้ำถ้ายังใช้ได้)
  const [existingSignedCount, setExistingSignedCount] = useState(0);
  // ไฟล์ที่แนบไว้แล้วในคำขอเดิม (แบบร่าง / คำขอที่ถูกส่งคืน) — { signed: [ชื่อไฟล์], supporting: [ชื่อไฟล์] }
  const [existingFiles, setExistingFiles] = useState({ signed: [], supporting: [] });

  /*
   * ประเภทค่าตอบแทนจาก backend (GET /api/compensation-types) เท่านั้น
   * ระหว่างโหลด/โหลดไม่ได้ = [] (ไม่ส่ง type_id → backend ใช้ TEACHING)
   */
  const [apiCompTypes, setApiCompTypes] = useState([]);

  useEffect(() => {
    let active = true;

    getCompensationTypes()
      .then((data) => {
        const types = Array.isArray(data?.types) ? data.types : [];

        if (!active || types.length === 0) return;

        setApiCompTypes(types);

        // ค่าที่เลือกไว้ไม่อยู่ในรายการจริง → เลือก TEACHING (หรือตัวแรก)
        setForm((current) =>
          types.some((t) => String(t.id) === String(current.compTypeId))
            ? current
            : {
                ...current,
                compTypeId: String(
                  (types.find((t) => t.code === "TEACHING") || types[0]).id
                ),
              }
        );
      })
      .catch((error) => {
        console.warn("Load compensation types failed:", error);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const id = initialClaim?.id;

    // แบบร่างและคำขอที่ถูกส่งคืนมีไฟล์เดิมอยู่ในระบบ → โหลดมาแสดงและนับรวม (เฉพาะ TA ที่มีขั้นแนบไฟล์)
    if (
      !id ||
      !needsFiles ||
      (initialClaim?.status !== STATUS.RETURNED &&
        initialClaim?.status !== STATUS.DRAFT) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(id))
    ) {
      setExistingSignedCount(0);
      setExistingFiles({ signed: [], supporting: [] });
      return undefined;
    }

    let active = true;

    getClaimEvidence(id)
      .then((data) => {
        if (!active) return;

        const list = Array.isArray(data?.evidence) ? data.evidence : [];

        const nameOf = (item) =>
          item.file_name ||
          item.fileName ||
          String(item.object_key || item.objectKey || "").split("/").pop() ||
          "ไฟล์แนบ";
        const isSigned = (item) =>
          (item.evidence_type || item.evidenceType) === "signed_form";

        const signed = list.filter(isSigned).map(nameOf);
        const supporting = list.filter((item) => !isSigned(item)).map(nameOf);

        setExistingSignedCount(signed.length);
        setExistingFiles({ signed, supporting });
      })
      .catch(() => {
        if (!active) return;
        setExistingSignedCount(0);
        setExistingFiles({ signed: [], supporting: [] });
      });

    return () => {
      active = false;
    };
  }, [initialClaim?.id, initialClaim?.status, needsFiles]);

  // กันกดยื่นซ้ำระหว่างรอ backend (ref กันคลิกรัวก่อน state อัปเดตทัน)
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  const course =
    normalizedCourses.find(
      (item) =>
        String(
          item.sectionId
        ) ===
        String(
          form.sectionId
        )
    ) ||
    normalizedCourses.find(
      (item) =>
        item.code ===
        form.courseCode
    );

  const availableCompTypes = apiCompTypes.map((t) => ({
    id: String(t.id),
    code: t.code,
    name: t.name,
    defaultRate: Number(t.hourly_rate),
  }));
  const currentCompType = availableCompTypes.find(
    (t) => t.id === String(form.compTypeId)
  );

  // อัตราตามประเภทค่าตอบแทนที่เลือก หรือตามการมอบหมายรายวิชา (FR2 & FR4)
  const rate = currentCompType?.defaultRate || Number(course?.rate) || HOURLY_RATE;

  const quota = Number(course?.quota) || 45;

  const used = Number(course?.used) || 0;

  const remaining = Math.max(quota - used, 0);

  const set = (key, value) => {
    setForm((current) => ({
      ...current,
      [key]: value,
    }));
  };

  /*
   * คำนวณเวลาสอนรวมและเงินอัตโนมัติ (คิดตามนาทีจริง)
   */
  const totalMinutes = form.sessions.reduce(
    (sum, session) => sum + sessionMinutes(session),
    0,
  );

  const totalHours = totalMinutes / 60;

  const amount = roundMoney(totalHours * rate);

  const filledSessions = form.sessions.filter((session) => session.date);

  const updateSession = (id, key, value) => {
    setForm((current) => ({
      ...current,
      sessions: current.sessions.map((session) =>
        session.id === id ? { ...session, [key]: value } : session,
      ),
    }));
  };

  const addSession = () => {
    setForm((current) =>
      current.sessions.length >= MAX_SESSIONS
        ? current
        : {
            ...current,
            sessions: [...current.sessions, emptySession()],
          },
    );
  };

  const removeSession = (id) => {
    setForm((current) => ({
      ...current,
      sessions:
        current.sessions.length > 1
          ? current.sessions.filter((session) => session.id !== id)
          : current.sessions,
    }));
  };

  /*
   * ข้อมูลที่ส่งออกไปบันทึก
   * เก็บ teachingDate (วันแรก) + hours (ชั่วโมงรวมแบบทศนิยม) ไว้ด้วย
   * เพื่อให้หน้าอื่นและ backend ที่ยังใช้รูปแบบเดิมอ่านได้
   */
  function buildPayload() {
    const sortedDates = filledSessions.map((session) => session.date).sort();

    return {
      ...form,
      rate,
      compTypeId: form.compTypeId,
      compTypeName: currentCompType?.name || "",
      sessions: form.sessions
        .filter((session) => session.date || session.hours || session.minutes)
        .map(({ date, hours, minutes }) => ({
          date,
          hours: Number(hours || 0),
          minutes: Number(minutes || 0),
        })),
      teachingDate: sortedDates[0] || "",
      hours: roundMoney(totalHours),
      amount: totalMinutes ? String(amount) : "",
    };
  }

  /*
   * preset course
   */
  useEffect(() => {
    if (
      (
        presetCourse ||
        presetSectionId
      ) &&
      course
    ) {
      setForm((current) => ({
        ...current,

        sectionId:
          course.sectionId ??
          "",

        courseCode:
          course.code,

        courseName:
          course.name || "",

        rate:
          Number(
            course.rate || 0
          ),
      }));
    }
  }, [
    presetCourse,
    presetSectionId,
    course?.sectionId,
  ]);

  function validateStep1() {
    const nextErrors = {};

    if (!form.termId) {
      nextErrors.termId =
        "กรุณาเลือกภาคการศึกษา";
    }

    if (!form.periodId) {
      nextErrors.round =
        "กรุณาเลือกรอบการยื่น";
    }

    if (!form.sectionId) {
      nextErrors.courseCode =
        "กรุณาเลือกรายวิชาและ Section";
    } else if (!course) {
      nextErrors.courseCode =
        "ไม่พบ Teaching Assignment นี้";
    }

    setErrors(
      nextErrors
    );

    return ( Object.keys(nextErrors).length === 0 );
  }

  function validateStep2() {
    const nextErrors = {};

    /*
     * ตรวจทีละแถว: วันที่ + เวลาสอน และห้ามวันซ้ำกัน
     * error ของแต่ละแถวเก็บเป็น { [id]: { date, time } }
     */
    const sessionErrors = {};

    form.sessions.forEach((session, index) => {
      let dateError = validateTeachingDate(session.date);

      const isDuplicate =
        session.date &&
        form.sessions.findIndex((other) => other.date === session.date) !==
          index;

      if (!dateError && isDuplicate) {
        dateError = "วันที่ซ้ำกับแถวด้านบน";
      }

      /*
       * วันสอนนี้เคยอยู่ในคำขออื่นที่ยื่นแล้ว (วิชา/section เดียวกัน) → เบิกซ้ำไม่ได้
       * เบิกต่อได้เฉพาะวันที่ยังไม่เคยเบิก จนกว่าชั่วโมงจะครบ
       */
      if (!dateError && session.date) {
        const clash = claims.find(
          (other) =>
            String(other.id) !== String(initialClaim?.id) &&
            COUNTED_CLAIM_STATUSES.includes(other.status) &&
            String(other.sectionId) === String(form.sectionId) &&
            (other.sessions || []).some((item) => item.date === session.date),
        );

        if (clash) {
          dateError = `วันที่นี้ถูกเบิกแล้วในคำขอ ${clash.code || clash.id}`;
        }
      }

      const timeError = validateSessionTime(session);

      if (dateError || timeError) {
        sessionErrors[session.id] = { date: dateError, time: timeError };
      }
    });

    if (Object.keys(sessionErrors).length > 0) {
      nextErrors.sessions = sessionErrors;
    } else if (totalMinutes > remaining * 60) {
      nextErrors.sessionsTotal = `เวลาสอนรวม ${formatDuration(totalMinutes)} เกินชั่วโมงคงเหลือ (${remaining} ชม.)`;
    }

    if (form.notes.length > MAX_NOTES_LENGTH) {
      nextErrors.notes = `รายละเอียดต้องไม่เกิน ${MAX_NOTES_LENGTH} ตัวอักษร`;
    }

    if (!form.courseCode) {
      nextErrors.courseCode = "กรุณาระบุรายวิชา";
    }

    setErrors(nextErrors);

    return Object.keys(nextErrors).length === 0;
  }

  // ต้องมีเอกสารลงนามอย่างน้อย 1 ไฟล์ (ในระบบแล้ว หรือเลือกใหม่) ก่อนยื่น
  function validateStep3() {
    if (!needsFiles) {
      return true;
    }

    const nextErrors = {};

    if (signedFiles.length + existingSignedCount === 0) {
      nextErrors.signed =
        "กรุณาแนบเอกสารแบบขอเบิกที่ลงนามแล้ว (ดาวน์โหลดแบบฟอร์มด้านบน → พิมพ์ → ลงนาม → สแกนแนบ)";
    }

    setErrors((current) => ({ ...current, ...nextErrors, signed: nextErrors.signed || "" }));

    return Object.keys(nextErrors).length === 0;
  }

  function next() {
    if (step === 1 && !validateStep1()) {
      return;
    }

    if (step === 2 && !validateStep2()) {
      return;
    }

    if (step === 3 && !validateStep3()) {
      // เลื่อนหน้าจอไปที่ช่องที่มีข้อผิดพลาด
      setTimeout(() => {
        document.getElementById("signed-upload-zone")?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 50);
      return;
    }

    setStep((current) => (current === 2 && !needsFiles ? 4 : Math.min(4, current + 1)));
  }

  function back() {
    if (step === 1) {
      onCancel?.();
      return;
    }

    setStep((current) => (current === 4 && !needsFiles ? 2 : current - 1));
  }

  function syncFileName(files) {
    set(
      "fileName",
      files.map((file) => file.name).join(", ")
    );
  }

  const sameFile = (a, b) =>
    a.name === b.name &&
    a.size === b.size &&
    a.lastModified === b.lastModified;

  /*
   * kind = "signed" (เอกสารลงนาม) | "support" (หลักฐานประกอบ)
   * ไฟล์เดียวกันแนบข้ามประเภทไม่ได้ กันแนบผิดช่อง
   */
  function handleFiles(fileList, kind = "support") {
    const incoming = Array.from(fileList || []);

    if (incoming.length === 0) {
      return;
    }

    const isSigned = kind === "signed";
    const current = isSigned ? signedFiles : evidenceFiles;
    const other = isSigned ? evidenceFiles : signedFiles;
    const limit = isSigned ? MAX_SIGNED_FILES : MAX_FILES;

    const accepted = [...current];
    const problems = [];

    for (const file of incoming) {
      const fileError = validateFile(file);

      if (fileError) {
        problems.push(`${file.name}: ${fileError}`);
        continue;
      }

      if (
        accepted.some((existing) => sameFile(existing, file)) ||
        other.some((existing) => sameFile(existing, file))
      ) {
        problems.push(`${file.name}: เลือกไฟล์นี้ไปแล้ว`);
        continue;
      }

      if (accepted.length >= limit) {
        problems.push(`แนบได้ไม่เกิน ${limit} ไฟล์ ข้าม ${file.name}`);
        continue;
      }

      accepted.push(file);
    }

    if (isSigned) {
      setSignedFiles(accepted);
    } else {
      setEvidenceFiles(accepted);
    }

    syncFileName([...(isSigned ? accepted : signedFiles), ...(isSigned ? evidenceFiles : accepted)]);

    setErrors((currentErrors) => ({
      ...currentErrors,
      [isSigned ? "signedFile" : "file"]: problems.join(" · "),
      ...(isSigned && accepted.length > 0 ? { signed: "" } : {}),
    }));
  }

  function removeFile(index, kind = "support") {
    const isSigned = kind === "signed";
    const list = isSigned ? signedFiles : evidenceFiles;
    const nextList = list.filter((_, i) => i !== index);

    if (isSigned) {
      setSignedFiles(nextList);
    } else {
      setEvidenceFiles(nextList);
    }

    syncFileName(isSigned ? [...nextList, ...evidenceFiles] : [...signedFiles, ...nextList]);

    setErrors((currentErrors) => ({
      ...currentErrors,
      [isSigned ? "signedFile" : "file"]: "",
    }));

    // ล้าง input เพื่อให้เลือกไฟล์เดิมซ้ำได้
    const input = isSigned ? signedInputRef.current : fileInputRef.current;

    if (input) {
      input.value = "";
    }
  }

  // ข้อมูลสำหรับสร้างเอกสารลงนาม (ตรงกับที่จะยื่นจริง)
  function buildSignFormData() {
    return {
      claimantName: user?.name || user?.username || "",
      claimantRole: user?.role || "",
      roleKey: getCompType(user?.roleKey),
      staffId: user?.staffId || user?.studentId || "",
      courseCode: form.courseCode,
      courseName: form.courseName,
      sectionNo: course?.section_no || "",
      semester: form.semester,
      round: form.round,
      sessions: form.sessions,
      rate,
      notes: form.notes,
    };
  }

  // รวมไฟล์ทั้งสองประเภทเป็นรายการอัปโหลด พร้อมระบุประเภท
  function buildUploadEntries() {
    return [
      ...signedFiles.map((file) => ({ file, category: "signed_form" })),
      ...evidenceFiles.map((file) => ({ file, category: "supporting" })),
    ];
  }

  async function runSubmission(action) {
    if (submittingRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);

    try {
      await action();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleSaveDraft() {
    if (normalizedCourses.length === 0) return;

    await runSubmission(() =>
      onSaveDraft?.({ ...buildPayload(), status: 0 }, buildUploadEntries()),
    );
  }

  /*
   * ตรวจทุกขั้นอีกรอบก่อนยื่นจริง
   * ถ้ามีข้อผิดพลาด พากลับไปขั้นที่ผิด
   */
  async function handleSubmit() {
    if (submittingRef.current) return;

    if (!validateStep1()) {
      setStep(1);
      return;
    }

    if (!validateStep2()) {
      setStep(2);
      return;
    }

    if (!validateStep3()) {
      setStep(3);
      return;
    }

    // 1 = ยื่นจริง
    await runSubmission(() =>
      onSubmit?.({ ...buildPayload(), status: 1 }, buildUploadEntries()),
    );
  }

  return (
    <div className="w-full max-w-none">
      {/* Steps */}
      <div className="flex items-center justify-between gap-3 mb-8 w-full">
        {visibleSteps.map(({ title, num }, index) => (
          <React.Fragment key={title}>
            <div className="flex items-center gap-2">
              <div
                className="w-10 h-10 rounded-full flex items-center justify-center text-base font-bold shrink-0"
                style={{
                  background:
                    step === num
                      ? C.teal
                      : step > num
                        ? C.tealSoft
                        : "#EEF2F5",

                  color:
                    step === num
                      ? "#fff"
                      : step > num
                        ? C.tealDark
                        : C.sub,
                }}
              >
                {step > num ? <CheckCircle2 size={14} /> : index + 1}
              </div>

              <span
                className={`text-sm font-semibold whitespace-nowrap hidden ${step === num ? "sm:inline" : "xl:inline"}`}
                style={{
                  color: step >= num ? C.ink : C.sub,
                }}
              >
                {title}
              </span>
            </div>

            {index < visibleSteps.length - 1 && (
              <div
                className="flex-1 h-[2px] min-w-6"
                style={{
                  background: C.border,
                }}
              />
            )}
          </React.Fragment>
        ))}
      </div>

      <SectionCard className="overflow-hidden">
        <div
          className="h-16"
          style={{
            background: `linear-gradient(90deg, ${C.teal}, ${C.tealSoft})`,
          }}
        />

        <div className="p-6 md:p-10">
          <div className="flex items-start justify-between mb-6">
            <div>
              <h2
                className="text-lg font-extrabold"
                style={{
                  color: C.ink,
                }}
              >
                {STEP_TITLES[step - 1]}
              </h2>

              <p
                className="text-xs mt-0.5"
                style={{
                  color: C.sub,
                }}
              >
                {isEditing
                  ? "กำลังแก้ไขแบบร่าง"
                  : "ตรวจสอบข้อมูลให้ครบก่อนยื่นคำขอ"}
              </p>
            </div>

            {/* ตำแหน่งของผู้ใช้ที่ล็อกอิน (เดิม fix เป็น "อาจารย์") */}
            {user?.role && (
              <span
                className="text-xs font-semibold px-3 py-1 rounded-full"
                style={{
                  background: C.tealSoft,
                  color: C.tealDark,
                }}
              >
                {user.role}
              </span>
            )}
          </div>

          {/* STEP 1 */}
          {step === 1 && (
            <div className="space-y-5">
              <Field label="ภาคการศึกษา" required error={errors.termId}>
                <Select
                  className="fld"
                  value={form.termId ?? ""}
                  onChange={(e) => {
                    const value = e.target.value;
                    const termId = value ? Number(value) : null;

                    const selectedTerm = terms.find(
                      (term) => Number(term.id) === termId,
                    );

                    setForm((current) => ({
                      ...current,

                      termId: termId ?? "",
                      semester: selectedTerm
                        ? `${selectedTerm.semester}/${selectedTerm.year}`
                        : "",

                      // เปลี่ยนภาคแล้วต้องเลือกรอบใหม่
                      periodId: "",
                      round: "",

                      // เปลี่ยนภาคแล้วต้องเลือกรายวิชาใหม่
                      sectionId: "",
                      courseCode: "",
                      courseName: "",
                      rate: 0,
                    }));

                    onTermChange?.(termId);
                    onPeriodChange?.(null);
                  }}
                  disabled={termLoading}
                >
                  <option value="">
                    {termLoading
                      ? "กำลังโหลดภาคการศึกษา..."
                      : "เลือกภาคการศึกษา"}
                  </option>

                  {terms.map((term) => (
                    <option key={term.id} value={term.id}>
                      {term.semester}/{term.year}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field label="รอบการยื่น" required error={errors.round}>
                <Select
                  className="fld"
                  value={form.periodId ?? ""}
                  onChange={(e) => {
                    const value = e.target.value;
                    const periodId = value ? Number(value) : null;

                    const selectedPeriod = periods.find(
                      (period) => Number(period.id) === periodId,
                    );

                    const allowedIds = Array.isArray(selectedPeriod?.section_ids)
                      ? selectedPeriod.section_ids.map(Number)
                      : [];

                    setForm((current) => ({
                      ...current,

                      // section ที่เลือกไว้ไม่อยู่ในรอบใหม่ → ล้างให้เลือกใหม่
                      sectionId:
                        allowedIds.length === 0 ||
                        allowedIds.includes(Number(current.sectionId))
                          ? current.sectionId
                          : "",
                      periodId: periodId ?? "",
                      round: selectedPeriod
                        ? selectedPeriod.label ||
                          `${selectedPeriod.month}/${selectedPeriod.year || ""}`
                        : "",
                    }));

                    onPeriodChange?.(periodId);
                  }}
                  disabled={!form.termId || periodLoading}
                >
                  <option value="">
                    {!selectedTermId
                      ? "เลือกภาคการศึกษาก่อน"
                      : periodLoading
                        ? "กำลังโหลดรอบการยื่น..."
                        : periods.length === 0
                          ? "ไม่มีรอบการยื่น"
                          : "เลือกรอบการยื่น"}
                  </option>

                  {periods.map((period) => {
                    const formatDate = (dateString) => {
                      if (!dateString) return "";

                      return new Intl.DateTimeFormat("th-TH", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      }).format(new Date(dateString));
                    };

                    return (
                      <option key={period.id} value={period.id}>
                        เดือน {period.month} : {formatDate(period.open_at)} –{" "}
                        {formatDate(period.close_at)}
                      </option>
                    );
                  })}
                </Select>
                {termError && (
                  <p className="text-xs mt-1.5" style={{ color: C.rose }}>
                    {termError}
                  </p>
                )}
              </Field>

              <Field label="รายวิชา" required error={errors.courseCode}>
                {courseLoading ? (
                  <div
                    className="rounded-xl px-4 py-3 text-sm"
                    style={{
                      background: "#F8FBFC",
                      color: C.sub,
                    }}
                  >
                    กำลังโหลดรายวิชาที่ได้รับมอบหมาย...
                  </div>
                ) : courseError ? (
                  <div
                    className="flex items-start gap-2 text-sm rounded-xl px-4 py-3"
                    style={{
                      background: C.roseSoft,
                      color: C.rose,
                    }}
                  >
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    <span>{courseError}</span>
                  </div>
                ) : normalizedCourses.length > 0 ? (
                  <Select
                    className="fld"
                    value={form.sectionId ?? ""}
                    onChange={(e) => {
                      const value = e.target.value;
                      const selected =
                        normalizedCourses.find(
                          (item) => String(item.sectionId) === String(value)
                        );

                      setForm((current) => ({
                          ...current,

                          sectionId:
                            selected?.sectionId ??
                            "",

                          courseCode:
                            selected?.code ||
                            "",

                          courseName:
                            selected?.name ||
                            "",

                          rate:
                            Number(
                              selected?.rate ||
                                0
                            ),
                        })
                      );
                    }}
                  >
                    <option value="">
                      เลือกรายวิชา
                    </option>

                    {normalizedCourses.map(
                      (item) => (
                        <option
                          key={item.sectionId}
                          value={item.sectionId}
                        >
                          {item.code} –{" "}
                          {item.name || "ไม่ระบุชื่อ"}
                          {item.section_no
                            ? ` (Section ${item.section_no})`
                            : ""}
                        </option>
                      )
                    )}
                  </Select>
                ) : (
                  <div
                    className="flex items-start gap-2 text-sm rounded-xl px-4 py-3"
                    style={{ background: C.amberSoft, color: C.amber }}
                  >
                    <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                    <span>
                      ยังไม่มีรายวิชาที่ได้รับมอบหมาย จึงยื่นคำขอเบิกไม่ได้
                      หากข้อมูลไม่ถูกต้อง กรุณาติดต่อเจ้าหน้าที่
                    </span>
                  </div>
                )}
              </Field>

              {/* [V4] ประเภทค่าตอบแทน (Compensation Types - FR2) */}
              <Field label="ประเภทค่าตอบแทน" required>
                <Select
                  className="fld"
                  value={form.compTypeId || ""}
                  onChange={(e) => set("compTypeId", e.target.value)}
                >
                  {availableCompTypes.length === 0 && (
                    <option value="" disabled>
                      กำลังโหลดประเภทค่าตอบแทน...
                    </option>
                  )}
                  {availableCompTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (฿{t.defaultRate}/ชม.)
                    </option>
                  ))}
                </Select>
              </Field>

              {/* ตำแหน่งและอัตรามาจากการมอบหมายงาน ผู้ใช้แก้เองไม่ได้ */}
              {course && (
                <div
                  className="rounded-2xl px-4 py-3 text-sm"
                  style={{ background: C.tealSoft }}
                >
                  <p style={{ color: C.ink }}>
                    ตำแหน่งในวิชานี้:{" "}
                    <span className="font-semibold">
                      {course.positionLabel}
                    </span>
                    {course.section_no && (
                      <>
                        {" · "}
                        Section{" "}
                        <span className="font-semibold">
                          {course.section_no}
                        </span>
                      </>
                    )}
                  </p>

                  <p className="text-xs mt-1" style={{ color: C.sub }}>
                    ชั่วโมงที่ใช้ไป {course.used} / {course.quota} ชม.
                    {" · "}
                    คงเหลือ {course.remaining} ชม.
                  </p>

                  <p className="text-xs mt-1" style={{ color: C.sub }}>
                    อัตรา ฿{rate.toLocaleString()} / ชั่วโมง
                  </p>
                </div>
              )}

              {course && (
                <p
                  className="text-xs"
                  style={{
                    color: C.sub,
                  }}
                >
                  ชั่วโมงคงเหลือ:{" "}
                  <span
                    className="font-semibold"
                    style={{
                      color: C.tealDark,
                    }}
                  >
                    {remaining} ชม.
                  </span>
                </p>
              )}
            </div>
          )}

          {/* STEP 2 */}
          {step === 2 && (
            <div className="space-y-5">
              {/* วันและเวลาที่สอน — เพิ่มได้หลายวันในคำขอเดียว */}
              <div>
                <div
                  className="flex items-center gap-1 text-sm font-semibold mb-2"
                  style={{ color: C.ink }}
                >
                  <span>วันและเวลาที่สอน</span>
                  <span style={{ color: C.rose }}>*</span>
                </div>

                <div className="flex flex-col gap-3">
                  {form.sessions.map((session, index) => {
                    const rowError = errors.sessions?.[session.id];

                    return (
                      <div
                        key={session.id}
                        className="rounded-2xl border p-3"
                        style={{
                          borderColor: rowError ? C.rose : C.border,
                          background: "#FAFDFE",
                        }}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
                            style={{
                              background: C.tealSoft,
                              color: C.tealDark,
                            }}
                          >
                            {index + 1}
                          </span>

                          <input
                            type="date"
                            aria-label={`วันที่สอน วันที่ ${index + 1}`}
                            className="fld flex-1 min-w-[10rem]"
                            min={SEMESTER_START}
                            max={todayISO()}
                            value={session.date}
                            onChange={(e) =>
                              updateSession(session.id, "date", e.target.value)
                            }
                          />

                          {/* พิมพ์เองได้ หรือกดเลือกจากรายการ (ชม. 0–12, นาทีทีละ 5 แต่พิมพ์ 0–59 ได้ทุกเลข) */}
                          <div className="flex items-center gap-2">
                            <NumberCombo
                              ariaLabel="ชั่วโมง"
                              value={session.hours}
                              max={MAX_HOURS_PER_DAY}
                              options={HOUR_OPTIONS}
                              onChange={(value) =>
                                updateSession(session.id, "hours", value)
                              }
                            />
                            <span className="text-sm" style={{ color: C.sub }}>
                              ชม.
                            </span>

                            <NumberCombo
                              ariaLabel="นาที"
                              value={session.minutes}
                              max={59}
                              options={MINUTE_OPTIONS}
                              onChange={(value) =>
                                updateSession(session.id, "minutes", value)
                              }
                            />
                            <span className="text-sm" style={{ color: C.sub }}>
                              นาที
                            </span>
                          </div>

                          {form.sessions.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeSession(session.id)}
                              aria-label={`ลบวันที่ ${index + 1}`}
                              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 hover:bg-[#FCE9EA] transition-colors ml-auto"
                            >
                              <Trash2 size={16} style={{ color: C.rose }} />
                            </button>
                          )}
                        </div>

                        {rowError && (
                          <p
                            className="text-xs mt-2 pl-9"
                            style={{ color: C.rose }}
                          >
                            {[rowError.date, rowError.time]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 mt-3">
                  <button
                    type="button"
                    onClick={addSession}
                    disabled={form.sessions.length >= MAX_SESSIONS}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-semibold border disabled:opacity-50 hover:bg-[#E8F0FA] transition-colors"
                    style={{ borderColor: C.teal, color: C.tealDark }}
                  >
                    <Plus size={15} />
                    เพิ่มวันสอน
                  </button>

                  <span className="text-sm" style={{ color: C.sub }}>
                    รวม {filledSessions.length} วัน ·{" "}
                    <span className="font-semibold" style={{ color: C.ink }}>
                      {formatDuration(totalMinutes)}
                    </span>{" "}
                    (คงเหลือ {remaining} ชม.)
                  </span>
                </div>

                {errors.sessionsTotal && (
                  <p className="text-xs mt-2" style={{ color: C.rose }}>
                    {errors.sessionsTotal}
                  </p>
                )}
              </div>

              <Field label="อัตราค่าตอบแทน">
                <div
                  className="fld bg-[#F8FBFC]"
                  style={{
                    color: C.ink,
                  }}
                >
                  ฿{rate.toLocaleString()}
                  {" / ชั่วโมง"}
                </div>

                <p className="text-xs mt-1.5" style={{ color: C.sub }}>
                  อัตราคงที่ทุกตำแหน่ง
                </p>
              </Field>

              <Field label="จำนวนเงิน">
                <div className="relative">
                  <Wallet
                    size={16}
                    className="absolute left-4 top-1/2 -translate-y-1/2"
                    style={{
                      color: C.sub,
                    }}
                  />

                  {/* ใช้ style แทน pl-10 เพราะ .fld ใน index.css ทับ padding ของ Tailwind ทำให้ไอคอนซ้อนตัวเลข */}
                  <input
                    readOnly
                    className="fld bg-[#F8FBFC]"
                    style={{ paddingLeft: "2.75rem" }}
                    value={totalMinutes ? amount.toLocaleString() : ""}
                    placeholder="คำนวณอัตโนมัติ"
                  />
                </div>

                {totalMinutes > 0 && (
                  <p className="text-xs mt-1.5" style={{ color: C.sub }}>
                    {formatDuration(totalMinutes)} × ฿{rate.toLocaleString()}
                    /ชม. (คิดตามนาทีจริง)
                  </p>
                )}
              </Field>

              <Field label="รายละเอียดเพิ่มเติม (ถ้ามี)" error={errors.notes}>
                <textarea
                  rows={3}
                  maxLength={MAX_NOTES_LENGTH}
                  className="fld resize-none"
                  value={form.notes}
                  onChange={(e) => set("notes", e.target.value)}
                />
                <p className="text-xs text-right mt-1" style={{ color: C.sub }}>
                  {form.notes.length}/{MAX_NOTES_LENGTH}
                </p>
              </Field>
            </div>
          )}

          {/* STEP 3 — เอกสารลงนาม + หลักฐานประกอบ */}
          {step === 3 && (
            <div className="space-y-8">
              {/* 3.1 ดาวน์โหลดแบบฟอร์มลงนาม */}
              <div
                className="rounded-2xl border p-5"
                style={{ borderColor: C.border, background: "#FAFDFE" }}
              >
                <p
                  className="flex items-center gap-2 text-sm font-bold mb-1"
                  style={{ color: C.ink }}
                >
                  <FileSignature size={16} style={{ color: C.tealDark }} />
                  1) ดาวน์โหลดแบบขอเบิกเพื่อลงนาม
                </p>

                <p className="text-xs leading-5 mb-4" style={{ color: C.sub }}>
                  {getCompType(user?.roleKey) === "TA"
                    ? "TA ดาวน์โหลดเอกสารนี้ → พิมพ์ → นำไปให้อาจารย์ผู้สอนลงนามรับรอง → สแกนแล้วแนบกลับด้านล่าง"
                    : "ดาวน์โหลดเอกสารนี้ → พิมพ์ → ลงนาม (และให้ผู้มีอำนาจลงนามรับรอง) → สแกนแล้วแนบกลับด้านล่าง"}
                  {" "}
                  หรือกด “เปิดเพื่อพิมพ์” เพื่อใช้ฉบับที่กรอกข้อมูลจากคำขอนี้ไว้ให้แล้ว หากแก้ไขวันสอน/ชั่วโมงภายหลัง ต้องลงนามใหม่
                </p>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={downloadSignFormPdf}
                    className="flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold text-white"
                    style={{
                      background: `linear-gradient(90deg, ${C.teal}, ${C.tealDark})`,
                    }}
                  >
                    <Download size={15} />
                    ดาวน์โหลดเอกสารลงนาม (PDF)
                  </button>

                  <button
                    type="button"
                    onClick={() => printSignForm(buildSignFormData())}
                    className="flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold border"
                    style={{ borderColor: C.teal, color: C.tealDark }}
                  >
                    <Printer size={15} />
                    เปิดเพื่อพิมพ์ (กรอกข้อมูลให้แล้ว)
                  </button>
                </div>
              </div>

              {/* 3.2 แนบเอกสารลงนาม (บังคับ) */}
              <div>
                <p
                  className="text-sm font-bold mb-1"
                  style={{ color: C.ink }}
                >
                  2) แนบเอกสารที่ลงนามแล้ว
                  <span style={{ color: C.rose }}> *</span>
                </p>

                <p className="text-xs mb-3" style={{ color: C.sub }}>
                  ไฟล์สแกน/ภาพถ่ายของแบบขอเบิกที่ลงนามครบแล้ว (สูงสุด {MAX_SIGNED_FILES} ไฟล์)
                  {existingSignedCount > 0 &&
                    ` · มีเอกสารลงนามในคำขอเดิมแล้ว ${existingSignedCount} ไฟล์ (แนบเพิ่มได้)`}
                </p>

                {existingFiles.signed.length > 0 && (
                  <ul
                    className="text-xs mb-3 rounded-xl px-3.5 py-2.5 space-y-1"
                    style={{ background: C.tealSoft, color: C.tealDark }}
                  >
                    {existingFiles.signed.map((name, index) => (
                      <li key={`${name}-${index}`} className="flex items-center gap-1.5 min-w-0">
                        <CheckCircle2 size={13} className="shrink-0" />
                        <span className="truncate">{name}</span>
                        <span className="shrink-0 opacity-70">· แนบไว้แล้ว</span>
                      </li>
                    ))}
                  </ul>
                )}

                <div
                  id="signed-upload-zone"
                  className="rounded-2xl border-2 border-dashed flex flex-col items-center justify-center py-8 px-6 text-center"
                  style={{
                    borderColor: errors.signed ? C.rose : C.border,
                    background: "#FAFDFE",
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleFiles(e.dataTransfer.files, "signed");
                  }}
                >
                  <UploadCloud
                    size={22}
                    className="mb-2"
                    style={{ color: C.tealDark }}
                  />

                  <p className="text-xs mb-3" style={{ color: C.sub }}>
                    PDF, JPG, PNG ไฟล์ละไม่เกิน {MAX_FILE_MB} MB
                  </p>

                  <input
                    ref={signedInputRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    hidden
                    multiple
                    onChange={(e) => {
                      handleFiles(e.target.files, "signed");
                      e.target.value = "";
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => signedInputRef.current?.click()}
                    className="px-5 py-2 rounded-full text-sm font-semibold border"
                    style={{ borderColor: C.teal, color: C.tealDark }}
                  >
                    {signedFiles.length > 0 ? "เพิ่มไฟล์" : "เลือกไฟล์เอกสารลงนาม"}
                  </button>
                </div>

                {(errors.signed || errors.signedFile) && (
                  <p
                    className="text-xs mt-2 flex items-center gap-1.5"
                    style={{ color: C.rose }}
                  >
                    <AlertTriangle size={13} />
                    {errors.signed || errors.signedFile}
                  </p>
                )}

                {signedFiles.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {signedFiles.map((file, index) => (
                      <div
                        key={`${file.name}-${file.size}-${file.lastModified}`}
                        className="flex items-center justify-between rounded-2xl border px-5 py-3"
                        style={{ borderColor: C.border }}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <FileSignature
                            size={18}
                            style={{ color: C.tealDark }}
                          />

                          <div className="min-w-0">
                            <p
                              className="text-sm font-medium truncate"
                              style={{ color: C.ink }}
                            >
                              {file.name}
                            </p>

                            <p className="text-xs" style={{ color: C.sub }}>
                              {(file.size / 1024 / 1024).toFixed(2)} MB
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeFile(index, "signed")}
                          aria-label={`ลบไฟล์ ${file.name}`}
                        >
                          <Trash2 size={16} style={{ color: C.sub }} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 3.3 หลักฐานประกอบเพิ่มเติม (ไม่บังคับ) */}
              <div>
                <p
                  className="text-sm font-bold mb-1"
                  style={{ color: C.ink }}
                >
                  3) หลักฐานประกอบการเบิกเพิ่มเติม (ถ้ามี)
                </p>

                <p className="text-xs mb-3" style={{ color: C.sub }}>
                  เช่น ใบลงเวลาสอน ตารางสอน คำสั่งแต่งตั้ง ใบรับรองการปฏิบัติงาน (สูงสุด {MAX_FILES} ไฟล์)
                </p>

                {existingFiles.supporting.length > 0 && (
                  <ul
                    className="text-xs mb-3 rounded-xl px-3.5 py-2.5 space-y-1"
                    style={{ background: C.tealSoft, color: C.tealDark }}
                  >
                    {existingFiles.supporting.map((name, index) => (
                      <li key={`${name}-${index}`} className="flex items-center gap-1.5 min-w-0">
                        <CheckCircle2 size={13} className="shrink-0" />
                        <span className="truncate">{name}</span>
                        <span className="shrink-0 opacity-70">· แนบไว้แล้ว</span>
                      </li>
                    ))}
                  </ul>
                )}

                <div
                  className="rounded-2xl border-2 border-dashed flex flex-col items-center justify-center py-8 px-6 text-center"
                  style={{ borderColor: C.border, background: "#FAFDFE" }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleFiles(e.dataTransfer.files, "support");
                  }}
                >
                  <UploadCloud
                    size={22}
                    className="mb-2"
                    style={{ color: C.tealDark }}
                  />

                  <p className="text-xs mb-3" style={{ color: C.sub }}>
                    PDF, JPG, PNG ไฟล์ละไม่เกิน {MAX_FILE_MB} MB
                  </p>

                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                    hidden
                    multiple
                    onChange={(e) => {
                      handleFiles(e.target.files, "support");
                      e.target.value = "";
                    }}
                  />

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-5 py-2 rounded-full text-sm font-semibold border"
                    style={{ borderColor: C.teal, color: C.tealDark }}
                  >
                    {evidenceFiles.length > 0 ? "เพิ่มไฟล์" : "เลือกไฟล์"}
                  </button>
                </div>

                {errors.file && (
                  <p
                    className="text-xs mt-2 flex items-center gap-1.5"
                    style={{ color: C.rose }}
                  >
                    <AlertTriangle size={13} />
                    {errors.file}
                  </p>
                )}

                {evidenceFiles.length > 0 && (
                  <div className="mt-3 space-y-2">
                    <p className="text-xs" style={{ color: C.sub }}>
                      แนบแล้ว {evidenceFiles.length} / {MAX_FILES} ไฟล์
                    </p>

                    {evidenceFiles.map((file, index) => (
                      <div
                        key={`${file.name}-${file.size}-${file.lastModified}`}
                        className="flex items-center justify-between rounded-2xl border px-5 py-3"
                        style={{ borderColor: C.border }}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <FileText
                            size={18}
                            style={{ color: C.tealDark }}
                          />

                          <div className="min-w-0">
                            <p
                              className="text-sm font-medium truncate"
                              style={{ color: C.ink }}
                            >
                              {file.name}
                            </p>

                            <p className="text-xs" style={{ color: C.sub }}>
                              {(file.size / 1024 / 1024).toFixed(2)} MB
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeFile(index, "support")}
                          aria-label={`ลบไฟล์ ${file.name}`}
                        >
                          <Trash2 size={16} style={{ color: C.sub }} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 4 */}
          {step === 4 && (
            <div className="space-y-5">
              {/* อาจารย์ไม่มีขั้นแนบไฟล์ ให้ดาวน์โหลดแบบขอเบิกได้จากหน้านี้ */}
              {!needsFiles && (
                <div
                  className="rounded-2xl border p-5"
                  style={{ borderColor: C.border, background: "#FAFDFE" }}
                >
                  <p
                    className="flex items-center gap-2 text-sm font-bold mb-1"
                    style={{ color: C.ink }}
                  >
                    <FileSignature size={16} style={{ color: C.tealDark }} />
                    แบบขอเบิกค่าตอบแทนการสอน
                  </p>

                  <p className="text-xs leading-5 mb-4" style={{ color: C.sub }}>
                    ดาวน์โหลดหรือเปิดฉบับที่กรอกข้อมูลจากคำขอนี้ไว้ให้แล้ว เพื่อพิมพ์เก็บไว้ (ไม่ต้องแนบกลับในระบบ)
                  </p>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={downloadSignFormPdf}
                      className="flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold text-white whitespace-nowrap"
                      style={{
                        background: `linear-gradient(90deg, ${C.teal}, ${C.tealDark})`,
                      }}
                    >
                      <Download size={15} />
                      ดาวน์โหลดแบบฟอร์ม (PDF)
                    </button>

                    <button
                      type="button"
                      onClick={() => printSignForm(buildSignFormData())}
                      className="flex items-center gap-2 px-5 py-2 rounded-full text-sm font-semibold border whitespace-nowrap"
                      style={{ borderColor: C.teal, color: C.tealDark }}
                    >
                      <Printer size={15} />
                      เปิดเพื่อพิมพ์ (กรอกข้อมูลให้แล้ว)
                    </button>
                  </div>
                </div>
              )}

              <SummaryRow
                label="รายวิชา"
                value={`${form.courseCode || "-"} — ${form.courseName || "-"}`}
              />

              <SummaryRow
                label="ภาคการศึกษา / รอบ"
                value={`${form.semester} · ${form.round || "-"}`}
              />

              <SummaryRow
                label={`วันที่สอน (${filledSessions.length} วัน)`}
                value={
                  filledSessions.length > 0 ? (
                    <span className="flex flex-col gap-0.5">
                      {[...filledSessions]
                        .sort((a, b) => a.date.localeCompare(b.date))
                        .map((session) => (
                          <span key={session.id}>
                            {formatThaiDate(session.date)} ·{" "}
                            {formatDuration(sessionMinutes(session))}
                          </span>
                        ))}
                    </span>
                  ) : (
                    "—"
                  )
                }
              />

              <SummaryRow
                label="เวลาสอนรวม"
                value={formatDuration(totalMinutes)}
              />

              <SummaryRow
                label="อัตราค่าตอบแทน"
                value={`฿${rate.toLocaleString()} / ชั่วโมง`}
              />

              <SummaryRow
                label="จำนวนเงิน"
                value={`฿${amount.toLocaleString()}`}
              />

              <SummaryRow
                label="รายละเอียดเพิ่มเติม"
                value={form.notes || "—"}
              />

{needsFiles && (
            <>
              <SummaryRow
                label="เอกสารลงนาม"
                value={
                  signedFiles.length > 0
                    ? `${signedFiles.length} ไฟล์: ${signedFiles.map((f) => f.name).join(", ")}`
                    : existingSignedCount > 0
                      ? `ใช้เอกสารลงนามเดิมในระบบ (${existingSignedCount} ไฟล์)`
                      : "ยังไม่ได้แนบ"
                }
              />

              <SummaryRow
                label="หลักฐานประกอบเพิ่มเติม"
                value={
                  evidenceFiles.length > 0
                    ? `${evidenceFiles.length} ไฟล์: ${evidenceFiles.map((f) => f.name).join(", ")}${
                        existingFiles.supporting.length > 0
                          ? ` (+ แนบไว้แล้ว ${existingFiles.supporting.length} ไฟล์)`
                          : ""
                      }`
                    : existingFiles.supporting.length > 0
                      ? `ใช้ไฟล์ที่แนบไว้แล้ว (${existingFiles.supporting.length} ไฟล์)`
                      : "ไม่มี"
                }
              />

                          </>
              )}

              {needsFiles && signedFiles.length + existingSignedCount === 0 && (
                <div
                  className="flex items-start gap-2 text-xs rounded-xl px-4 py-3"
                  style={{
                    background: C.roseSoft,
                    color: C.rose,
                  }}
                >
                  <AlertTriangle size={15} />

                  <span>
                    ยังไม่ได้แนบเอกสารลงนาม ยื่นคำขอไม่ได้ (บันทึกเป็นแบบร่างไว้ก่อนได้)
                    — กลับไปขั้นที่ 3 เพื่อดาวน์โหลดแบบฟอร์มและแนบไฟล์
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Buttons */}
          <div className="flex flex-wrap items-center justify-between gap-2 mt-10">
            <button
              type="button"
              onClick={back}
              disabled={submitting}
              className="px-4 sm:px-6 py-2.5 whitespace-nowrap rounded-full text-sm font-semibold disabled:opacity-40"
              style={{
                background: "#EEF2F5",
                color: C.ink,
              }}
            >
              ย้อนกลับ
            </button>

            <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3 ml-auto">
              <button
                type="button"
                // 0 = แบบร่าง (กันกดซ้ำระหว่างรอ API ด้วย submittingRef)
                onClick={handleSaveDraft}
                // ไม่มีวิชาที่ได้รับมอบหมาย = บันทึกร่างไม่ได้เช่นกัน
                disabled={normalizedCourses.length === 0 || submitting}
                className="flex items-center gap-2 px-4 sm:px-6 py-2.5 whitespace-nowrap rounded-full text-sm font-semibold border disabled:opacity-40 disabled:cursor-not-allowed"
                style={{
                  borderColor: C.border,
                  color: C.tealDark,
                }}
              >
                <Save size={14} />
                บันทึกร่าง
              </button>

              {step < 4 ? (
                <button
                  type="button"
                  onClick={next}
                  className="px-5 sm:px-7 py-2.5 whitespace-nowrap rounded-full text-sm font-semibold text-white flex items-center gap-2"
                  style={{
                    background: `linear-gradient(90deg, ${C.teal}, ${C.tealDark})`,
                  }}
                >
                  ถัดไป
                  <ArrowRight size={15} />
                </button>
              ) : (
                <div className="flex flex-wrap items-center justify-end gap-2 sm:gap-3 ml-auto">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    disabled={submitting}
                    className="flex items-center gap-2 px-4 sm:px-6 py-2.5 whitespace-nowrap rounded-full text-sm font-semibold border disabled:opacity-40"
                    style={{
                      borderColor: C.border,
                      color: C.ink,
                    }}
                  >
                    <Pencil size={14} />
                    แก้ไข
                  </button>

                  <button
                    type="button"
                    onClick={handleSubmit}
                    disabled={submitting}
                    className="flex items-center gap-2 px-5 sm:px-7 py-2.5 whitespace-nowrap rounded-full text-sm font-semibold text-white disabled:opacity-60 disabled:cursor-wait"
                    style={{
                      background: `linear-gradient(90deg, ${C.teal}, ${C.tealDark})`,
                    }}
                  >
                    {submitting ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Send size={14} />
                    )}
                    {submitting
                      ? "กำลังยื่นคำขอ..."
                      : isEditing
                        ? "ยื่นคำขออีกครั้ง"
                        : "ยื่นคำขอ"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
