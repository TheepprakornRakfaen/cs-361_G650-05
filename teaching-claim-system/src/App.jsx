import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";

import { LogOut, Loader2 } from "lucide-react";

import { C } from "./theme";

import Sidebar from "./components/Sidebar";
import Topbar from "./components/Topbar";
import { scrollToSection } from "./utils/scroll";
import { readRoute, buildRoute } from "./utils/route";
import Footer from "./components/Footer";
import DevRoleSwitcher from "./components/DevRoleSwitcher";
import Toast from "./components/Toast";
import ConfirmDialog from "./components/ConfirmDialog";

import Home from "./pages/Home";
import Login from "./pages/Login";
import { applyProfileEdits, mergeServerProfile } from "./data/profile";
import NotFound from "./pages/NotFound";
import AccessDenied from "./components/AccessDenied";

// หน้าอื่นโหลดเมื่อเปิดใช้ครั้งแรก (หน้าแรก/เข้าสู่ระบบโหลดทันที) → ไฟล์เริ่มต้นเล็กลง เปิดเว็บเร็วขึ้น
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Assignments = lazy(() => import("./pages/Assignments"));
const MyClaims = lazy(() => import("./pages/MyClaims"));
const CreateClaim = lazy(() => import("./pages/CreateClaim"));
const ClaimDetail = lazy(() => import("./pages/ClaimDetail"));
const CreateClaimList = lazy(() => import("./pages/CreateClaimList"));
const Profile = lazy(() => import("./pages/Profile"));
const Contact = lazy(() => import("./pages/Contact"));
const Notifications = lazy(() => import("./pages/Notifications"));
const ReviewQueue = lazy(() => import("./pages/ReviewQueue"));
const AdminOverview = lazy(() => import("./pages/AdminOverview"));
const AuditLog = lazy(() => import("./pages/AuditLog"));
const AccessControl = lazy(() => import("./pages/AccessControl"));
const AdminManagement = lazy(() => import("./pages/AdminManagement"));
const Report = lazy(() => import("./pages/Report"));

import {
  canAccessQueue,
  canAccessView,
  getLandingView,
  isClaimant,
  getQueueLabel,
  PERMISSION as P,
  can,
} from "./data/roles";

import { STATUS, normalizeStatus } from "./data/workflow";

import { getAuthenticatedUser, logoutFromCognito } from "./services/auth";

import useNotifications from "./hooks/useNotifications";
import useEscalations from "./hooks/useEscalations";

import {
  syncCurrentUser,
  getSystemSettings,
  getTerms,
  getPeriods,
  clearApiCache,
  getCourses,
  getClaims,
  getReportClaims,
  createClaim,
  deleteClaim,
  submitClaimAction,
  resubmitClaim,
  AUTH_EXPIRED_EVENT,
} from "./services/api";
import { saveSystemRules } from "./data/rulesConfig";

import { uploadAndRegisterEvidence } from "./services/evidence";

import {
  buildClaimApiPayload,
  buildClaimCode,
  normalizeClaimsResponse,
} from "./services/claimMapper";

const SUBTITLE_MAP = {
  home: "หน้าแรก",
  dashboard: "แดชบอร์ด",
  assignments: "งานสอน",
  myclaims: "คำขอของฉัน",
  create: "สร้างคำขอ",
  "claim-create": "กรอกข้อมูลคำขอ",
  rounds: "รอบการยื่น",
  detail: "รายละเอียดคำขอ",
  profile: "ข้อมูลส่วนตัว",
  contact: "ติดต่อเรา",
  notifications: "การแจ้งเตือน",
  admin: "แดชบอร์ด",
  review: "ตรวจสอบ / อนุมัติ",
  auditlog: "ประวัติการดำเนินการ",
  settings: "จัดการระบบและสิทธิ์",
  report: "รายงานสรุปยอดเบิก",
};

/*
 * หน้าที่ต้องเข้าสู่ระบบก่อน (หน้าแรกกับหน้า Login เข้าได้เลย)
 */
const PROTECTED_VIEWS = new Set([
  "dashboard",
  "assignments",
  "myclaims",
  "create",
  "rounds",
  "claim-create",
  "detail",
  "profile",
  "notifications",
  "admin",
  "review",
  "auditlog",
  "settings",
  "report",
]);

// แสดงระหว่างโหลดไฟล์ของหน้า (lazy)
function PageLoading() {
  return (
    <div className="flex items-center justify-center gap-2 py-24 text-sm font-semibold" style={{ color: C.sub }}>
      <Loader2 size={18} className="animate-spin" />
      กำลังโหลดหน้า...
    </div>
  );
}

// หน้าที่อ่านจาก URL ได้ (ดู utils/route.js)
const ROUTE_VIEWS = new Set([...Object.keys(SUBTITLE_MAP), "login"]);

export default function App() {
  // หน้าเริ่มต้นอ่านจาก URL → รีเฟรชแล้วอยู่หน้าเดิม
  const [initialRoute] = useState(() => readRoute(ROUTE_VIEWS));
  const [view, setView] = useState(initialRoute.view);

  /*
   * ตัวกรองสถานะตอนเปิดหน้า "คำขอของฉัน" จากที่อื่น
   * เช่น กดการ์ด "แบบร่าง" ในหน้าโปรไฟล์ → แสดงเฉพาะแบบร่าง
   */
  const [myClaimsFilter, setMyClaimsFilter] = useState("All");

  // ตัวกรองสถานะตอนเปิดคิวตรวจสอบจากหน้าภาพรวมระบบ (null = ค่าเริ่มต้นของหน้า)
  const [reviewFilter, setReviewFilter] = useState(null);

  // กล่องยืนยันก่อนออกจากระบบ
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  // แจ้งเตือนแบบ Toast (แทน alert ของเบราว์เซอร์)
  // { message, type }  — type: "success" | "error" | "info"
  const [toast, setToast] = useState(null);
  const notify = (message, type = "info") => setToast({ message, type });

  /*
   * กล่องยืนยันทั่วไป (แทน window.confirm)
   * เก็บ callback ไว้ยิงเมื่อผู้ใช้กดยืนยัน
   */
  const [confirmState, setConfirmState] = useState(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // เปิดกล่องยืนยัน: ask({ title, message, confirmText, tone, onConfirm })
  const ask = (options) => setConfirmState(options);

  const handleConfirmAccept = async () => {
    if (!confirmState?.onConfirm) {
      setConfirmState(null);
      return;
    }
    try {
      setConfirmBusy(true);
      await confirmState.onConfirm();
    } finally {
      setConfirmBusy(false);
      setConfirmState(null);
    }
  };

  const openReview = (status = null) => {
    setReviewFilter(status);
    setView("review");
  };

  const openMyClaims = (status = "All") => {
    setMyClaimsFilter(status);
    setView("myclaims");
  };

  // ออกจากหน้าคำขอของฉันแล้ว รอบหน้าเปิดจากเมนูให้กลับมาแสดงทั้งหมด
  useEffect(() => {
    if (view !== "myclaims") {
      setMyClaimsFilter("All");
    }

    // ออกจากคิวแล้วกลับเข้าทางเมนู → ใช้ตัวกรองเริ่มต้น (ยกเว้นไปดูรายละเอียดแล้วกดย้อนกลับ)
    if (view !== "review" && view !== "detail") {
      setReviewFilter(null);
    }
  }, [view]);

  const [collapsed, setCollapsed] = useState(false);

  const [mobileOpen, setMobileOpen] = useState(false);

  const [search, setSearch] = useState("");

  const [selectedClaimId, setSelectedClaimId] = useState(initialRoute.claimId || null);

  const [presetSectionId, setPresetSectionId] = useState(null);

  const [presetCourse, setPresetCourse] = useState("");

  const [presetRound, setPresetRound] = useState(null);

  // หน้าที่จะพาไปหลังล็อกอินสำเร็จ (เช่น กดปุ่ม "เข้าสู่ระบบเพื่อยื่นคำขอ" จากหน้าแรก)
  const [afterLoginView, setAfterLoginView] = useState(null);

  // ออกจากขั้นตอนสร้างคำขอแล้วให้ล้างค่าที่จำไว้ ไม่ให้ค้างไปรอบถัดไป
  useEffect(() => {
    if (!["create", "rounds", "claim-create"].includes(view)) {
      setPresetCourse("");
      setPresetSectionId(null);
      setPresetRound(null);
    }
  }, [view]);

  const [editingClaimId, setEditingClaimId] = useState(null);

  // =========================
  // Semester & Submission Period
  // =========================
  const [terms, setTerms] = useState([]);
  // promise ของ syncCurrentUser ตอนล็อกอิน — การบันทึกคำขอต้องรอให้เสร็จก่อน
  const userSyncRef = useRef(Promise.resolve());
  const [selectedTermId, setSelectedTermId] = useState(null);
  const [periods, setPeriods] = useState([]);
  const [allPeriods, setAllPeriods] = useState([]);
  const [allPeriodsLoading, setAllPeriodsLoading] = useState(false);
  const [allPeriodsError, setAllPeriodsError] = useState("");
  const [selectedPeriodId, setSelectedPeriodId] = useState(null);
  const [apiCourses, setApiCourses] = useState([]);

  const [termLoading, setTermLoading] = useState(false);
  const [termError, setTermError] = useState("");
  const [periodLoading, setPeriodLoading] = useState(false);

  const [courseLoading, setCourseLoading] = useState(false);
  const [courseError, setCourseError] = useState("");

  const loadTerms = async () => {
    setTermLoading(true);
    setTermError("");

    try {
      const data = await getTerms();

      const nextTerms = Array.isArray(data?.terms)
        ? data.terms
        : Array.isArray(data)
          ? data
          : [];

      setTerms(nextTerms);

      return nextTerms;
    } catch (error) {
      console.error("Load terms error:", error);

      setTerms([]);

      setTermError(error?.message || "ไม่สามารถโหลดภาคการศึกษาได้");

      return [];
    } finally {
      setTermLoading(false);
    }
  };

  const loadPeriods = async (termId) => {
    if (!termId) {
      setPeriods([]);
      setSelectedPeriodId(null);

      return [];
    }

    setPeriodLoading(true);
    setTermError("");

    try {
      const data = await getPeriods(termId);

      const nextPeriods = Array.isArray(data?.periods)
        ? data.periods
        : Array.isArray(data)
          ? data
          : [];

      setPeriods(nextPeriods);

      return nextPeriods;
    } catch (error) {
      console.error("Load periods error:", error);

      setPeriods([]);

      setSelectedPeriodId(null);

      setTermError(error?.message || "ไม่สามารถโหลดรอบการยื่นได้");

      return [];
    } finally {
      setPeriodLoading(false);
    }
  };

  /*
   * โหลดรอบการยื่น (ที่เปิดรับอยู่) ของทุกภาคการศึกษา
   * ยิงครั้งเดียวโดยไม่ส่ง term_id — ได้ผลเท่ากับยิงรายภาค แต่ไม่เปิด Lambda หลาย container
   * พร้อมกัน (แต่ละ container รับทีละ request → ยิงขนานไป Lambda เดียว = cold start หลายครั้ง)
   */
  const loadAllPeriods = async (termList = terms) => {
    if (!Array.isArray(termList) || termList.length === 0) {
      setAllPeriods([]);
      return;
    }

    setAllPeriodsLoading(true);
    setAllPeriodsError("");

    try {
      const data = await getPeriods();

      const list = Array.isArray(data?.periods)
        ? data.periods
        : Array.isArray(data)
          ? data
          : [];

      // แสดงเฉพาะรอบของภาคที่รู้จัก (เหมือนเดิมที่ยิงตาม termList)
      const termIds = new Set(termList.map((term) => String(term.id)));

      setAllPeriods(list.filter((period) => termIds.has(String(period.term_id))));
    } catch (error) {
      console.error("Load periods failed:", error);

      setAllPeriods([]);
      setAllPeriodsError(error?.message || "ไม่สามารถโหลดรอบการยื่นได้");
    }

    setAllPeriodsLoading(false);
  };

  // เข้าหน้ารอบการยื่นเมื่อไหร่ โหลดรอบของทุกภาคใหม่ให้ข้อมูลสด
  useEffect(() => {
    if ((view === "create" || view === "rounds") && terms.length > 0) {
      loadAllPeriods(terms);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, terms]);

  const loadCourses = async (termId) => {
    if (!termId) {
      setApiCourses([]);
      setCourseError("");

      return [];
    }

    setCourseLoading(true);
    setCourseError("");

    try {
      const data = await getCourses(termId);

      const nextCourses = Array.isArray(data?.courses)
        ? data.courses
        : Array.isArray(data)
          ? data
          : [];

      setApiCourses(nextCourses);

      return nextCourses;
    } catch (error) {
      console.error("Load courses error:", error);

      setApiCourses([]);

      setCourseError(error?.message || "ไม่สามารถโหลดรายวิชาได้");

      return [];
    } finally {
      setCourseLoading(false);
    }
  };

  const handleTermChange = async (termId) => {
    setSelectedTermId(termId);

    setPeriods([]);

    setSelectedPeriodId(null);

    setApiCourses([]);

    if (!termId) {
      return;
    }

    try {
      await Promise.all([loadPeriods(termId), loadCourses(termId)]);
    } catch (error) {
      console.error("Load term-dependent data error:", error);
    }
  };

  const [apiClaims, setApiClaims] = useState([]);

  const [claimsLoading, setClaimsLoading] = useState(false);

  const [claimsError, setClaimsError] = useState("");

  const loadClaims = async () => {
    setClaimsLoading(true);
    setClaimsError("");

    try {
      const data = await getClaims();

      const nextClaims = normalizeClaimsResponse(data);

      setApiClaims(nextClaims);

      return nextClaims;
    } catch (error) {
      console.error("Load claims error:", error);

      setClaimsError(error?.message || "ไม่สามารถโหลดคำขอได้");

      return [];
    } finally {
      setClaimsLoading(false);
    }
  };
  /*
   * [V3] คิวตรวจสอบ/อนุมัติ — backend เป็นผู้กำหนดว่าเห็นคำขอของใครได้บ้าง
   * แยก state จาก "คำขอของฉัน" เพื่อไม่ให้คำขอของผู้อื่นไปโผล่ในหน้าของตัวเอง
   */
  const [reviewClaims, setReviewClaims] = useState([]);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState("");

  // [V4] Report — แยกข้อมูลจาก Review Queue
  const [reportClaims, setReportClaims] = useState([]);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState("");

  // หน้ารายละเอียดเปิดมาจากที่ไหน (ใช้กำหนดปุ่มย้อนกลับ/เมนูที่ไฮไลต์)
  const [detailFrom, setDetailFrom] = useState(initialRoute.from || "myclaims");

  // พื้นที่เลื่อนของหน้า — เปลี่ยนหน้าแล้วกลับขึ้นบนสุด
  const mainRef = useRef(null);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [view, selectedClaimId]);

  // เขียนหน้าปัจจุบันลง URL (เพิ่มประวัติ → ปุ่มย้อนกลับของเบราว์เซอร์ใช้ได้)
  // ครั้งแรกแค่แทนที่ ไม่เพิ่มประวัติซ้อนหน้าเดิม
  const routeReady = useRef(false);

  useEffect(() => {
    const hash = buildRoute(view, { claimId: selectedClaimId, from: detailFrom });
    if (window.location.hash !== hash) {
      window.history[routeReady.current ? "pushState" : "replaceState"](null, "", hash);
    }
    routeReady.current = true;
  }, [view, selectedClaimId, detailFrom]);

  // กดย้อนกลับ/ไปข้างหน้า → เปิดหน้าตาม URL
  useEffect(() => {
    const onPop = () => {
      const route = readRoute(ROUTE_VIEWS);
      if (route.view === "detail") {
        setSelectedClaimId(route.claimId);
        setDetailFrom(route.from);
      }
      setView(route.view);
    };

    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // ข้อความบนหน้า Login เมื่อถูกเด้งออก (เช่น เซสชันหมดอายุ)
  const [loginNotice, setLoginNotice] = useState("");

  const loadReviewClaims = async () => {
    setReviewLoading(true);
    setReviewError("");

    try {
      const data = await getClaims("review");

      const next = normalizeClaimsResponse(data);

      setReviewClaims(next);

      return next;
    } catch (error) {
      console.error("Load review queue error:", error);

      setReviewClaims([]);

      setReviewError(
        error?.status === 403
          ? "คุณไม่มีสิทธิ์ดูคิวตรวจสอบ"
          : error?.message || "ไม่สามารถโหลดคิวตรวจสอบได้",
      );

      return [];
    } finally {
      setReviewLoading(false);
    }
  };

  // [V4][61] โหลดข้อมูลรายงานจาก Backend
  const loadReportClaims = async () => {
    setReportLoading(true);
    setReportError("");

    try {
      const data = await getReportClaims();

      const nextClaims = normalizeClaimsResponse(data);

      setReportClaims(nextClaims);

      return nextClaims;
    } catch (error) {
      console.error("Load report claims error:", error);

      setReportClaims([]);

      setReportError(
        error?.status === 403
          ? "คุณไม่มีสิทธิ์ดูรายงาน"
          : error?.message || "ไม่สามารถโหลดข้อมูลรายงานได้",
      );

      return [];
    } finally {
      setReportLoading(false);
    }
  };

  /*
   * ผู้ใช้ที่เข้าสู่ระบบอยู่ (null = ยังไม่เข้าสู่ระบบ)
   * เก็บไว้ใน localStorage เพื่อให้รีเฟรชแล้วไม่หลุด
   */
  const [currentUser, setCurrentUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  const isLoggedIn = Boolean(currentUser);

  // [V4][61] โหลดรายงานเมื่อเปิดหน้า Report
  useEffect(() => {
    // ไม่มีสิทธิ์ดูรายงาน → ไม่ต้องยิง API (จะถูกพากลับหน้าอื่นอยู่แล้ว)
    if (view !== "report" || !currentUser || !canAccessView(currentUser, "report")) return;

    loadReportClaims();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, currentUser]);

  /*
   * [V3] token หมดอายุ / ถูกเพิกถอน (API ตอบ 401)
   * → ออกจากระบบ ล้างข้อมูลในหน้าจอ แล้วพาไปหน้า Login พร้อมแจ้งเหตุผล
   */
  useEffect(() => {
    const onExpired = async () => {
      try {
        await logoutFromCognito();
      } catch {
        /* session หมดอยู่แล้ว */
      }

      setCurrentUser(null);
      setLoginNotice("เซสชันหมดอายุหรือไม่ถูกต้อง กรุณาเข้าสู่ระบบอีกครั้ง");
      setView("login");
    };

    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);

    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
  }, []);

  /*
   * ตรวจ Cognito session
   * ทุกครั้งที่เปิดเว็บ / refresh
   */
  useEffect(() => {
    let active = true;

    async function restoreSession() {
      try {
        const user = await getAuthenticatedUser();

        if (active) {
          setCurrentUser(applyProfileEdits(user));
        }
      } catch {
        if (active) {
          setCurrentUser(null);
        }
      } finally {
        if (active) {
          setAuthLoading(false);
        }
      }
    }

    restoreSession();

    return () => {
      active = false;
    };
  }, []);

  /*
   * โหลดข้อมูลใหม่เฉพาะเมื่อ "ผู้ใช้หรือบทบาท" เปลี่ยน
   * (แก้ข้อมูลส่วนตัว/ได้ profile จาก backend เปลี่ยน currentUser แต่ไม่ต้องโหลดคำขอใหม่ทั้งหมด)
   */
  const sessionKey = currentUser
    ? [
        currentUser.cognitoSub || currentUser.username,
        ...(currentUser.roles || []),
      ].join("|")
    : "";

  useEffect(() => {
    if (!currentUser) {
      // ออกจากระบบ/หมดอายุ → ล้าง cache ภาคการศึกษา/ประเภทค่าตอบแทน
      clearApiCache();
      setApiClaims([]);
      setPendingEvidence({});
      setReviewClaims([]);

      setReportClaims([]);
      setReportLoading(false);
      setReportError("");

      setTerms([]);
      setPeriods([]);
      setApiCourses([]);
      setSelectedTermId(null);
      setSelectedPeriodId(null);

      return;
    }

    let active = true;

    async function bootstrap() {
      /*
       * Sync Cognito user กับ backend (สร้าง/อัปเดตแถวใน app_user)
       * ไม่ต้องรอ — การอ่าน terms/claims ใช้ sub จาก token ไม่ได้พึ่งผล sync
       * แต่การบันทึกคำขอต้องมีแถว app_user ก่อน → saveClaimToApi รอ userSyncRef
       */
      // ผลลัพธ์มีข้อมูลส่วนตัว (รหัสบุคลากร/นักศึกษา, คณะ, บัญชีธนาคาร ...) จาก app_user
      userSyncRef.current = syncCurrentUser()
        .then((serverUser) => {
          if (active && serverUser?.profile) {
            setCurrentUser((prev) => mergeServerProfile(prev, serverUser));
          }
        })
        .catch((error) => {
          console.error("User sync failed:", error);
        });

      // กฎ/การตั้งค่าที่ผู้ดูแลบันทึกไว้ใน DB → เก็บไว้ในเครื่อง ให้ตรวจความผิดปกติและรายงานใช้ค่าเดียวกันทุกเครื่อง
      getSystemSettings()
        .then((data) => {
          if (data?.rules) saveSystemRules(data.rules);
        })
        .catch(() => {});

      /*
       * Sync, Claims และ Terms โหลดพร้อมกันได้
       */
      const [nextTerms] = await Promise.all([
        loadTerms(),

        isClaimant(currentUser)
          ? loadClaims().catch(() => [])
          : Promise.resolve([]),

        canAccessQueue(currentUser)
          ? loadReviewClaims().catch(() => [])
          : Promise.resolve([]),
      ]);

      if (!active || nextTerms.length === 0) {
        return;
      }

      /*
       * หา term ปัจจุบัน
       * 1) flag จาก backend
       * 2) term ที่วันนี้อยู่ในช่วง start_date–end_date
       * 3) term ล่าสุด (id มากสุด)
       */
      const today = new Date().toISOString().slice(0, 10);

      const termByDate = nextTerms.find(
        (term) =>
          term.start_date &&
          term.end_date &&
          String(term.start_date).slice(0, 10) <= today &&
          String(term.end_date).slice(0, 10) >= today,
      );

      const latestTerm = [...nextTerms].sort(
        (a, b) => Number(b.id) - Number(a.id),
      )[0];

      const defaultTerm =
        nextTerms.find(
          (term) =>
            term.is_current === true ||
            term.is_active === true ||
            String(term.status || "").toUpperCase() === "OPEN",
        ) ||
        termByDate ||
        latestTerm;

      const termId = Number(defaultTerm.id);

      setSelectedTermId(termId);

      await Promise.all([loadPeriods(termId), loadCourses(termId)]);
    }

    bootstrap();

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey]);

  /*
   * เติมภาค ("1/2569") กับรหัสคำขอที่อ่านง่าย
   * ใช้ทั้งคำขอของฉัน และคิวตรวจสอบ
   */
  const decorateClaim = (claim) => {
    /*
     * เติมภาค ("1/2569") กับรหัสคำขอที่อ่านง่าย
     * ใช้ในตาราง คำขอของฉัน / หน้ารายละเอียด / แจ้งเตือน
     */
    const term = terms.find((item) => String(item.id) === String(claim.termId));

    const termLabel = term
      ? `${term.semester}/${term.year}`
      : claim.semester || "";

    const period = periods.find(
      (item) => String(item.id) === String(claim.periodId),
    );

    return {
      ...claim,

      termLabel,

      code: buildClaimCode({
        id: claim.id,
        courseCode: claim.courseCode,
        termLabel,
        periodMonth: claim.period_month ?? period?.month,
        submittedAt: claim.submittedAt || claim.createdAt,
      }),
    };
  };

  /*
   * คำขอของฉันจาก backend (รวมแบบร่าง status 0)
   */
  const claims = [...apiClaims]
    .sort((a, b) => {
      const aTime = new Date(a.createdAt || 0).getTime();

      const bTime = new Date(b.createdAt || 0).getTime();

      return bTime - aTime;
    })
    .map(decorateClaim);

  /*
   * ชั่วโมงที่เบิกไปแล้วต่อ section — รวมจากคำขอที่ยื่นแล้วของผู้ใช้
   * (ไม่นับแบบร่าง / ส่งกลับ / ไม่อนุมัติ) ใช้คู่กับ class_schedule.hour จาก backend
   * เอาค่าที่มากกว่า เผื่อ backend ยังไม่ได้บวกชั่วโมงตอนยื่น → 1 รอบยื่นได้หลายคำขอจนกว่าจะครบ
   */
  const claimedHoursBySection = claims.reduce((map, claim) => {
    if (
      claim.sectionId == null ||
      ![
        STATUS.SUBMITTED,
        STATUS.REVIEWED,
        STATUS.APPROVED,
        STATUS.PAID,
      ].includes(claim.status)
    ) {
      return map;
    }

    const key = String(claim.sectionId);
    map[key] = (map[key] || 0) + Number(claim.hours || 0);
    return map;
  }, {});

  const coursesWithUsage = apiCourses.map((course) => {
    const sectionId = course.section_id ?? course.sectionId ?? course.id;
    const quota = Number(course.max_hour ?? course.quota ?? 45);
    const used = Math.max(
      Number(course.hour ?? course.used ?? 0),
      Math.round((claimedHoursBySection[String(sectionId)] || 0) * 100) / 100,
    );

    return {
      ...course,
      hour: used,
      used,
      remaining_hour: Math.max(quota - used, 0),
      remaining: Math.max(quota - used, 0),
    };
  });

  /*
   * Courses จาก Teaching Assignment API
   */
  const courses = coursesWithUsage.map((course) => {
    const role = course.role || "";

    return {
      ...course,

      sectionId: course.section_id ?? course.sectionId ?? course.id,

      code: course.course_code ?? course.code ?? "",

      name: course.course_name_th ?? course.course_name_en ?? course.name ?? "",

      position: role,

      positionLabel:
        role === "INSTRUCTOR"
          ? "อาจารย์ผู้สอน"
          : role === "TA"
            ? "ผู้ช่วยสอน (TA)"
            : role || "ไม่ระบุตำแหน่ง",

      used: Number(course.hour ?? course.used ?? 0),

      quota: Number(course.max_hour ?? course.quota ?? 45),

      remaining: Number(
        course.remaining_hour ??
          course.remaining ??
          Math.max(Number(course.max_hour ?? 45) - Number(course.hour ?? 0), 0),
      ),

      rate: Number(course.rate || 0),
    };
  });

  /*
   * การแจ้งเตือนในเว็บ (สร้างจากสถานะคำขอ + คิวงานตามบทบาท + ข่าวสาร)
   *  - ผู้ยื่น: คำขอของตัวเองถูกตรวจ/ส่งกลับ/อนุมัติ/ไม่อนุมัติ/จ่ายเงิน
   *  - ผู้ตรวจสอบ: คำขอใหม่รอตรวจ · ผู้อนุมัติ: คำขอที่ตรวจแล้วรออนุมัติ
   * สถานะอ่านแล้วเก็บใน localStorage แยกตามผู้ใช้ (ดู hooks/useNotifications.js)
   */
  // คำขอที่ผู้ตรวจสอบขอให้ผู้อนุมัติตรวจสอบหลักฐาน → ติด claim.escalation ให้ทุกหน้าของเจ้าหน้าที่ใช้ร่วมกัน
  const escalations = useEscalations(
    reviewClaims,
    canAccessQueue(currentUser) && can(currentUser, P.AUDIT_VIEW),
  );

  const queueClaims = useMemo(
    () =>
      reviewClaims.map((raw) => {
        const claim = decorateClaim(raw);
        const escalation = escalations.get(String(claim.id));
        return escalation ? { ...claim, escalation } : claim;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reviewClaims, terms, periods, escalations],
  );
  const queueClaimsForNotif = queueClaims;

  const ownClaimsKey = claims
    .map((claim) => `${claim.id}:${claim.status}:${claim.updatedAt || ""}`)
    .join("|");

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ownClaimsForNotif = useMemo(
    () => claims,
    [ownClaimsKey, terms, periods],
  );

  const { notifications, unreadCount, markRead, markAllRead, markClaimRead } =
    useNotifications({
      user: currentUser,
      ownClaims: ownClaimsForNotif,
      queueClaims: queueClaimsForNotif,
    });

  // เปิดดูคำขอไหน → แจ้งเตือนของคำขอนั้นถือว่าอ่านแล้ว
  useEffect(() => {
    if (view === "detail" && selectedClaimId) {
      markClaimRead(selectedClaimId);
    }
  }, [view, selectedClaimId, markClaimRead]);

  /*
   * ดึงสถานะคำขอใหม่เป็นระยะ (ทุก 60 วินาที ตอนเปิดแท็บนี้อยู่ และทันทีที่กลับมาที่แท็บ)
   * → แจ้งเตือนใหม่ขึ้นที่กระดิ่งเองโดยไม่ต้องรีเฟรชหน้า
   */
  useEffect(() => {
    if (!currentUser) return undefined;

    let last = Date.now();

    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      last = Date.now();

      if (isClaimant(currentUser)) loadClaims().catch(() => {});
      if (canAccessQueue(currentUser)) loadReviewClaims().catch(() => {});
    };

    const timer = setInterval(refresh, 60000);

    // กลับมาที่แท็บหลังหายไปเกิน 15 วินาที → ดึงใหม่ทันที
    const onVisible = () => {
      if (Date.now() - last > 15000) refresh();
    };

    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUser]);

  const mapPeriodToRound = (period) => {
    const formatDate = (value) => {
      if (!value) {
        return "";
      }

      const date = new Date(value);

      // วันที่เพี้ยนจาก API ต้องไม่ทำให้หน้าพัง
      if (Number.isNaN(date.getTime())) {
        return "";
      }

      return new Intl.DateTimeFormat("th-TH", {
        day: "numeric",
        month: "long",
        year: "numeric",
      }).format(date);
    };

    /*
     * Database:
     * 0 = Closed
     * 1 = Open
     *
     * รองรับกรณี API ส่ง
     * number / string / "OPEN"
     */
    const statusValue = String(period.status ?? "")
      .trim()
      .toUpperCase();

    const statusEnabled =
      period.status === 1 || period.status === "1" || statusValue === "OPEN";

    /*
     * ตรวจช่วงเวลาเปิดจริงด้วย
     */
    const now = new Date();

    const openAt = period.open_at ? new Date(period.open_at) : null;

    const closeAt = period.close_at ? new Date(period.close_at) : null;

    const withinPeriod =
      (!openAt || now >= openAt) && (!closeAt || now <= closeAt);

    const isOpen = statusEnabled && withinPeriod;

    const term = terms.find(
      (item) => String(item.id) === String(period.term_id),
    );

    return {
      id: period.id,

      termId: period.term_id,

      // ปีการศึกษา / ภาคการศึกษา ใช้ค้นหาและจัดกลุ่มในหน้ารอบการยื่น
      year: term?.year != null ? String(term.year) : "",

      semester: term?.semester != null ? String(term.semester) : "",

      termLabel: term ? `${term.semester}/${term.year}` : "",

      month: period.month,

      label: period.label || `รอบเดือน ${period.month || "-"}`,

      period: `${formatDate(period.open_at)} - ${formatDate(period.close_at)}`,

      deadline: formatDate(period.close_at),

      openAt: period.open_at,

      closeAt: period.close_at,

      status: isOpen ? "Open" : "Closed",
    };
  };

  const rounds = periods.map(mapPeriodToRound);

  // รอบการยื่นของทุกภาคการศึกษา (ไว้ให้หน้ารอบการยื่นค้นหาข้ามปีได้)
  const allRounds = allPeriods.map(mapPeriodToRound);

  // ภาคที่เลือกอยู่ เช่น "1/2569"
  const currentTermLabel = (() => {
    const term = terms.find(
      (item) => String(item.id) === String(selectedTermId),
    );

    return term ? `${term.semester}/${term.year}` : "";
  })();

  /*
   * เปิด/ปิด Sidebar
   */
  // เลือกผลการค้นหา: กลับไปหน้าแรก แล้วเลื่อนสมูทไปหัวข้อนั้น
  const handleSearchSelect = (sectionId) => {
    setSearch("");
    setMobileOpen(false);
    const go = () => scrollToSection(sectionId);
    if (view === "home") {
      go();
    } else {
      setView("home");
      // รอให้หน้าแรก render เสร็จก่อนค่อยเลื่อน
      setTimeout(go, 120);
    }
  };

  const handleMenuClick = () => {
    const isMobile = window.matchMedia("(max-width: 767px)").matches;

    if (isMobile) {
      setMobileOpen((value) => !value);
    } else {
      setCollapsed((value) => !value);
    }
  };

  /*
   * สร้างคำขอใหม่
   */
  const goLoginThenCreate = () => {
    setAfterLoginView("create");
    setView("login");
  };

  const goCreate = () => {
    setPresetCourse("");
    setPresetRound(null);
    setEditingClaimId(null);
    setView("create"); // ไปหน้าเลือกรอบก่อน (สร้างได้เฉพาะรอบที่เปิดรับ)
    setPresetSectionId(null);
  };

  /*
   * สร้างคำขอจากรายวิชา
   */
  const goCreateFor = (course) => {
    setPresetCourse(course?.code || course?.course_code || "");

    setPresetSectionId(course?.sectionId ?? course?.section_id ?? null);

    setPresetRound(null);
    setEditingClaimId(null);

    setView("create");
  };

  /*
   * สร้างคำขอจากรอบ
   */
  const goCreateForRound = async (round) => {
    setPresetRound(round);
    setEditingClaimId(null);
    setView("claim-create");

    // รอบอาจอยู่คนละภาคกับที่เลือกอยู่ → สลับภาค (โหลดวิชา/รอบของภาคนั้น) ก่อนเลือกรอบ
    if (round?.termId && String(round.termId) !== String(selectedTermId)) {
      await handleTermChange(round.termId);
    }

    setSelectedPeriodId(Number(round?.id) || null);
  };

  /*
   * คำขอที่ยื่นไปแล้วของรอบนี้ (ไม่นับแบบร่าง)
   * มีแล้ว → ปุ่ม "สร้างคำขอ" เปลี่ยนเป็น "ยื่นคำขอแล้ว" กดแล้วเปิดคำขอนั้น
   */
  /*
   * คำขอที่ยื่นไปแล้วของรอบนี้ (ไม่นับแบบร่าง) — 1 รอบยื่นได้หลายคำขอ
   * จนกว่าชั่วโมงของวิชาจะครบ จึงคืนเป็นรายการ (ใหม่สุดก่อน)
   */
  const findRoundClaims = (round) =>
    round
      ? claims
          .filter(
            (claim) =>
              String(claim.periodId) === String(round.id) &&
              claim.status !== STATUS.DRAFT &&
              claim.status !== STATUS.UNKNOWN,
          )
          .sort(
            (a, b) =>
              new Date(b.createdAt || 0).getTime() -
              new Date(a.createdAt || 0).getTime(),
          )
      : [];

  /*
   * แก้ไขคำขอเดิม (แบบร่าง / ถูกส่งกลับ)
   */
  const goEditClaim = (id) => {
    setPresetCourse("");
    setPresetRound(null);
    setEditingClaimId(id);
    setView("claim-create");
  };

  /*
   * ออกจากระบบ — กดปุ่มแล้วถามยืนยันก่อน (ออกจริงที่ confirmLogout)
   */
  const handleLogout = () => {
    setLogoutConfirmOpen(true);
  };

  const confirmLogout = async () => {
    setLoggingOut(true);
    try {
      await logoutFromCognito();
    } catch (error) {
      console.error("Logout error:", error);
    } finally {
      setLoggingOut(false);
      setLogoutConfirmOpen(false);
      setCurrentUser(null);
      setView("home");
    }
  };

  /*
   * ออกจากระบบทุกอุปกรณ์ (เพิกถอน token ทั้งหมด)
   */
  const handleLogoutAll = async () => {
    try {
      await logoutFromCognito({ global: true });
    } catch (error) {
      console.error("Global logout error:", error);
      notify("ออกจากระบบทุกอุปกรณ์ไม่สำเร็จ กรุณาลองใหม่", "error");
      return;
    }

    setCurrentUser(null);
    setView("home");
  };

  /*
   * เปิดรายละเอียดคำขอ
   */
  const goDetail = (id, from = "myclaims") => {
    setSelectedClaimId(id);
    setDetailFrom(from);
    setView("detail");
  };

  const goReviewDetail = (id) => goDetail(id, "review");

  /*
   * [V3] ตรวจสอบผ่าน / อนุมัติ / ไม่อนุมัติ / ส่งกลับแก้ไข
   * โยน error ต่อให้กล่องยืนยันแสดง (เช่น 403, 409 สถานะเปลี่ยนไปแล้ว)
   * หลังสำเร็จโหลดข้อมูลใหม่จาก backend เสมอ ไม่เดาสถานะเอง
   */
  /*
   * ไฟล์แนบที่ยังค้าง (อัปโหลด/บันทึกไม่สำเร็จ) แยกตาม claimId
   * เก็บ File ไว้ในหน่วยความจำ เพื่อกด "ลองอีกครั้ง" ได้โดยไม่ต้องเลือกไฟล์ใหม่
   * (รีเฟรชหน้าแล้วหาย — ผู้ใช้ยังกด "แนบไฟล์เพิ่ม" เลือกไฟล์ใหม่ได้)
   */
  const [pendingEvidence, setPendingEvidence] = useState({});

  // entries = File[] (แนบเพิ่ม) หรือรายการค้าง (ลองใหม่) → คืนผลให้ ClaimDetail รีโหลดรายการ
  const handleAttachEvidence = async (claimId, entries) => {
    const result = await uploadAndRegisterEvidence(claimId, entries);

    setPendingEvidence((current) => {
      const next = { ...current };
      const retriedNames = new Set(
        entries.map((entry) =>
          entry instanceof File
            ? entry.name
            : entry?.fileName || entry?.file?.name,
        ),
      );

      // ตัดรายการที่ลองรอบนี้ออก แล้วใส่เฉพาะที่ยังพลาดกลับเข้าไป
      const remaining = (current[claimId] || []).filter(
        (item) => !retriedNames.has(item.fileName),
      );
      const merged = [...remaining, ...result.failed];

      if (merged.length > 0) {
        next[claimId] = merged;
      } else {
        delete next[claimId];
      }

      return next;
    });

    return result;
  };

  const handleClaimAction = async (claimId, action, comment, extra) => {
    try {
      await submitClaimAction(claimId, action, comment, extra);
    } catch (error) {
      if (error?.status === 409) {
        // มีคนดำเนินการไปก่อน → ดึงสถานะล่าสุดมาแสดง
        await loadReviewClaims();

        throw new Error(
          "สถานะของคำขอเปลี่ยนไปแล้ว ระบบอัปเดตข้อมูลล่าสุดให้แล้ว กรุณาตรวจสอบอีกครั้ง",
        );
      }

      throw error;
    }

    await Promise.all([
      loadReviewClaims(),
      isClaimant(currentUser) ? loadClaims() : Promise.resolve(),
    ]);
  };

  /*
   * Submit คำขอ (สร้างใหม่ หรือยื่นคำขอที่แก้ไข)
   */
  const handleSubmit = (form, evidenceFiles = []) =>
    saveClaimToApi(form, evidenceFiles, false);

  /*
   * บันทึก/ยื่นคำขอผ่าน backend
   * isDraft = true → POST /api/claims status 0 (แบบร่างเก็บใน DB ไม่ใช่ localStorage)
   */
  const saveClaimToApi = async (form, evidenceFiles = [], isDraft = false) => {
    const editingClaim = editingClaimId
      ? apiClaims.find((item) => String(item.id) === String(editingClaimId))
      : null;

    // backend ไม่มี API แก้คำขอที่ถูกส่งคืนแบบไม่ยื่น → ต้องยื่นอีกครั้ง (resend)
    if (isDraft && editingClaim?.status === STATUS.RETURNED) {
      notify(
        "คำขอที่ถูกส่งคืนบันทึกเป็นแบบร่างไม่ได้ กรุณาแก้ไขแล้วกดยื่นคำขออีกครั้ง",
        "error",
      );
      return;
    }

    try {
      /*
       * STEP 1
       * ตอนนี้ยังไม่ map ตาม API Gateway Model
       * เพราะ Model ไม่ได้ใช้แล้ว
       *
       * ส่ง form ไปดู contract ของ Lambda จริงก่อน
       */
      const payload = buildClaimApiPayload(form);

      console.log("POST /api/claims payload:", payload);

      // claim อ้างถึง app_user → ผู้ใช้ใหม่ต้อง sync เสร็จก่อนบันทึก (ปกติเสร็จไปนานแล้ว)
      await userSyncRef.current;

      /*
       * STEP 2
       * Create Claim
       */
      const returnedClaim =
        !isDraft && editingClaim?.status === STATUS.RETURNED
          ? editingClaim
          : null;

      /*
       * [V3] คำขอที่ถูกส่งกลับ → ยื่นใหม่บนคำขอเดิม (ไม่สร้างใหม่)
       * เพื่อให้ประวัติการตรวจสอบต่อเนื่องในคำขอเดียว
       */
      /*
       * แบบร่างเดิม → แก้บนคำขอเดิม (resend รองรับสถานะร่างแล้ว)
       * เพื่อให้ไฟล์ที่เคยแนบไว้ยังอยู่ ไม่ต้องแนบใหม่
       * ถ้า backend ยังเป็นรุ่นเก่า (ตอบ 409 ว่าส่งใหม่ได้เฉพาะคำขอที่ถูกส่งคืน)
       * จะถอยกลับไปสร้างคำขอใหม่แล้วลบร่างเดิมเหมือนเดิม
       */
      const draftClaim =
        editingClaim?.status === STATUS.DRAFT &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(String(editingClaim.id))
          ? editingClaim
          : null;

      let claimResponse;

      if (returnedClaim) {
        claimResponse = await resubmitClaim(returnedClaim.id, payload).then(
          (response) =>
            response || {
              claimId: returnedClaim.id,
            },
        );
      } else if (draftClaim) {
        try {
          claimResponse = await resubmitClaim(draftClaim.id, {
            ...payload,
            status: isDraft ? 0 : 1,
          }).then((response) => response || { claimId: draftClaim.id });
        } catch (error) {
          const legacyBackend =
            error?.status === 409 &&
            String(error?.message || "").includes("ส่งใหม่ได้เฉพาะคำร้อง");

          if (!legacyBackend) throw error;

          claimResponse = await createClaim(payload);
        }
      } else {
        claimResponse = await createClaim(payload);
      }

      console.log("POST /api/claims response:", claimResponse);

      /*
       * STEP 3
       * ดึง claimId
       */
      const claimId = getClaimIdFromResponse(claimResponse);

      if (!claimId) {
        throw new Error("Backend สร้าง Claim แล้ว แต่ไม่ได้คืน claimId");
      }

      console.log("Created claimId:", claimId);

      /*
       * STEP 4
       * Upload + register Evidence
       *
       * คำขอถูกสร้างแล้วในขั้นนี้ จึง "ห้ามโยน error" ถ้าไฟล์บางไฟล์พลาด
       * ไม่งั้นผู้ใช้จะค้างที่ฟอร์ม กดยื่นซ้ำแล้วได้คำขอซ้ำ และไฟล์ที่ขึ้น S3 แล้ว
       * จะไม่ถูกบันทึก metadata (หน้ารายละเอียดมองไม่เห็น)
       * → บันทึกทุกไฟล์ที่สำเร็จ แล้วเก็บไฟล์ที่พลาดไว้ให้กดลองใหม่ในหน้ารายละเอียด
       */
      const uploadResult =
        evidenceFiles.length > 0
          ? await uploadAndRegisterEvidence(claimId, evidenceFiles)
          : { registered: [], failed: [] };

      if (evidenceFiles.length > 0) {
        console.log("Evidence result:", {
          registered: uploadResult.registered.length,
          failed: uploadResult.failed.length,
        });
      }

      setPendingEvidence((current) => {
        const next = { ...current };

        if (uploadResult.failed.length > 0) {
          next[claimId] = uploadResult.failed;
        } else {
          delete next[claimId];
        }

        return next;
      });

      /*
       * STEP 5
       * สร้าง Claim สำหรับแสดงบน UI
       * ทันทีโดยไม่ต้องรอ GET
       */
      const createdClaim = {
        ...form,

        id: claimId,

        claimId,

        evidence:
          uploadResult.registered.length > 0
            ? uploadResult.registered.map((item) => item.fileName).join(", ")
            : form.fileName || "",

        evidenceFiles: uploadResult.registered,

        status:
          (claimResponse?.status != null &&
            normalizeStatus(claimResponse.status) !== STATUS.UNKNOWN &&
            normalizeStatus(claimResponse.status)) ||
          (isDraft ? STATUS.DRAFT : STATUS.SUBMITTED),

        createdAt:
          claimResponse?.created_at ||
          claimResponse?.createdAt ||
          new Date().toISOString(),
      };

      /*
       * STEP 6
       * เพิ่ม Claim ใน state
       */
      setApiClaims((current) => [
        createdClaim,

        ...current.filter(
          (claim) =>
            String(claim.id ?? claim.claimId ?? claim.claim_id) !==
            String(claimId),
        ),
      ]);

      /*
       * STEP 6.1
       * ถ้ายื่นจากแบบร่างเดิม → ลบแบบร่างนั้นทิ้ง
       * ไม่งั้นจะมีทั้งร่างเก่าและคำขอที่ยื่นแล้วซ้อนกัน
       */
      // ร่างเดิมใน backend → ลบผ่าน API (ถ้าลบไม่ได้ก็ไม่ให้การยื่นล้ม)
      if (
        editingClaim?.status === STATUS.DRAFT &&
        String(editingClaim.id) !== String(claimId)
      ) {
        try {
          await deleteClaim(editingClaim.id, currentUser?.cognitoSub);

          setApiClaims((current) =>
            current.filter(
              (item) => String(item.id) !== String(editingClaim.id),
            ),
          );
        } catch (error) {
          console.error("Saved but old draft delete failed:", error);
        }
      }

      /*
       * STEP 7
       * ลอง refresh Claim จริงจาก backend
       *
       * ถ้าพัง เราก็ยังมี createdClaim
       * ให้หน้า Detail ใช้อยู่
       */
      // ไม่รอ — ไปหน้ารายละเอียดได้เลย แล้วค่อยอัปเดตรายการตามหลัง
      Promise.resolve(loadClaims()).catch((error) => {
        console.error(
          "Claim created but GET /api/claims refresh failed:",
          error,
        );
      });

      setEditingClaimId(null);

      setSelectedClaimId(claimId);

      setView("detail");

      // บางไฟล์ไม่สำเร็จ → หน้ารายละเอียดแสดงแถบแจ้งพร้อมปุ่ม "ลองอีกครั้ง"
      if (uploadResult.failed.length > 0) {
        notify(
          `${isDraft ? "บันทึกแบบร่าง" : "ยื่นคำขอ"}เรียบร้อยแล้ว แต่แนบไฟล์ไม่สำเร็จ ${uploadResult.failed.length} ไฟล์\n` +
            "กดปุ่ม “ลองอีกครั้ง” ในหน้ารายละเอียดคำขอได้เลย",
          "info",
        );
      } else if (isDraft) {
        notify("บันทึกแบบร่างเรียบร้อยแล้ว", "success");
      }
    } catch (error) {
      console.error(isDraft ? "Save draft failed:" : "Submit claim failed:", error);

      notify(
        error?.data?.message ||
          error?.message ||
          (isDraft ? "ไม่สามารถบันทึกแบบร่างได้" : "ไม่สามารถยื่นคำขอได้"),
        "error",
      );
    }
  };

  /*
   * ลบแบบร่าง → DELETE /api/claims (body: { id })
   */
  const handleDeleteClaim = (claim) => {
    // ลบได้เฉพาะแบบร่าง (คำขอที่ยื่นแล้วต้องเก็บไว้เพื่อตรวจสอบย้อนหลัง)
    if (claim.status !== STATUS.DRAFT) {
      notify("ลบได้เฉพาะแบบร่างเท่านั้น", "error");
      return;
    }

    ask({
      title: "ลบแบบร่างคำขอ",
      message: `ต้องการลบคำขอ #${claim.code || claim.id} ใช่หรือไม่? การลบแบบร่างไม่สามารถกู้คืนได้`,
      confirmText: "ลบแบบร่าง",
      tone: "danger",
      onConfirm: () => performDeleteClaim(claim),
    });
  };

  const performDeleteClaim = async (claim) => {
    try {
      await deleteClaim(claim.id, currentUser?.cognitoSub);

      setApiClaims((current) =>
        current.filter((item) => String(item.id) !== String(claim.id)),
      );

      if (String(selectedClaimId) === String(claim.id)) {
        setSelectedClaimId(null);
      }

      notify("ลบแบบร่างเรียบร้อยแล้ว", "success");
    } catch (error) {
      console.error("Delete claim failed:", error);

      notify(
        error?.data?.message || error?.message || "ไม่สามารถลบคำขอได้",
        "error",
      );
    }
  };

  function getClaimIdFromResponse(data) {
    return (
      data?.claimId ||
      data?.claim_id ||
      data?.id ||
      data?.claim?.claimId ||
      data?.claim?.claim_id ||
      data?.claim?.id ||
      null
    );
  }

  /*
   * บันทึกร่างคำขอใน backend (status 0) พร้อมไฟล์แนบ
   * แก้ร่างเดิม = สร้างร่างใหม่แล้วลบร่างเดิม (backend ยังไม่มี API แก้ร่าง)
   */
  const handleSaveDraft = (form, evidenceFiles = []) =>
    saveClaimToApi({ ...form, status: 0 }, evidenceFiles, true);

  /*
   * หาคำขอที่เลือก
   */
  const selectedClaim =
    claims.find((claim) => String(claim.id) === String(selectedClaimId)) ||
    reviewClaims
      .map(decorateClaim)
      .find((claim) => String(claim.id) === String(selectedClaimId)) ||
    null;

  /*
   * เปลี่ยนหน้า
   */
  const renderPage = () => {
    // [V3] ล็อกอินแล้วแต่บทบาทไม่มีสิทธิ์เข้าหน้านี้ → แจ้งชัดเจน ไม่ปล่อยให้เห็นหน้าว่าง/error
    if (isLoggedIn && !canAccessView(currentUser, view)) {
      return (
        <AccessDenied
          onBack={() => setView(getLandingView(currentUser))}
          backLabel="กลับหน้าหลัก"
        />
      );
    }

    switch (view) {
      case "home":
        return (
          <Home
            query={search}
            isLoggedIn={isLoggedIn}
            goCreate={goCreate}
            onLogin={goLoginThenCreate}
            rounds={rounds}
          />
        );

      case "dashboard":
        return (
          <Dashboard
            user={currentUser}
            claims={claims}
            rounds={rounds}
            termLabel={currentTermLabel}
            goCreate={goCreate}
            goCreateForRound={goCreateForRound}
            findRoundClaims={findRoundClaims}
            goDetail={goDetail}
            goMyClaims={openMyClaims}
            courses={courses}
          />
        );

      case "assignments":
        return (
          <Assignments
            courses={coursesWithUsage}
            goCreateFor={goCreateFor}
            courseLoading={courseLoading}
            courseError={courseError}
          />
        );

      case "myclaims":
        return (
          <MyClaims
            claims={claims}
            currentTermLabel={currentTermLabel}
            termLabels={terms.map((term) => `${term.semester}/${term.year}`)}
            courseCodes={courses.map((course) => course.code).filter(Boolean)}
            goDetail={goDetail}
            goCreate={goCreate}
            onDelete={handleDeleteClaim}
            onReload={loadClaims}
            loading={claimsLoading}
            initialStatus={myClaimsFilter}
          />
        );

      case "admin":
        return (
          <AdminOverview
            user={currentUser}
            claims={queueClaims}
            termLabel={currentTermLabel}
            loading={reviewLoading}
            goReview={openReview}
            goDetail={goReviewDetail}
            goAuditLog={() => setView("auditlog")}
            goSettings={() => setView("settings")}
          />
        );

      case "review":
        return (
          <ReviewQueue
            key={reviewFilter || "default"}
            initialStatus={reviewFilter}
            user={currentUser}
            claims={queueClaims}
            loading={reviewLoading}
            error={reviewError}
            onReload={loadReviewClaims}
            goDetail={goReviewDetail}
            goReport={() => setView("report")}
          />
        );

      case "auditlog":
        return <AuditLog claims={queueClaims} goDetail={goReviewDetail} />;

      case "settings":
        return (
          <AdminManagement
            user={currentUser}
            claims={queueClaims}
            onReload={loadReviewClaims}
            onReloadTerms={loadTerms}
            terms={terms}
          />
        );

      case "report":
        return (
          <Report
            user={currentUser}
            claims={reportClaims}
            loading={reportLoading}
            error={reportError}
            onReload={loadReportClaims}
          />
        );

      case "create":
      case "rounds":
        return (
          <CreateClaimList
            rounds={allRounds}
            terms={terms}
            loading={allPeriodsLoading || termLoading}
            error={allPeriodsError || termError}
            onReload={() => loadAllPeriods(terms)}
            courses={courses}
            goCreateForRound={goCreateForRound}
            findRoundClaims={findRoundClaims}
            goDetail={goDetail}
          />
        );

      case "claim-create": {
        const editingClaim = editingClaimId
          ? claims.find((claim) => String(claim.id) === String(editingClaimId))
          : null;

        return (
          <CreateClaim
            presetCourse={presetCourse}
            presetSectionId={presetSectionId}
            presetRound={presetRound}
            initialClaim={editingClaim}
            courses={coursesWithUsage}
            rounds={rounds}
            terms={terms}
            periods={periods}
            selectedTermId={selectedTermId}
            onTermChange={handleTermChange}
            selectedPeriodId={selectedPeriodId}
            onPeriodChange={setSelectedPeriodId}
            termLoading={termLoading}
            periodLoading={periodLoading}
            courseLoading={courseLoading}
            courseError={courseError}
            termError={termError}
            onCancel={() => setView("myclaims")}
            onSubmit={handleSubmit}
            onSaveDraft={handleSaveDraft}
            claims={claims}
            user={currentUser}
          />
        );
      }

      case "detail":
        return (
          <ClaimDetail
            claim={selectedClaim}
            loading={claimsLoading || reviewLoading}
            claims={queueClaims}
            course={
              courses.find(
                (course) =>
                  String(course.sectionId) === String(selectedClaim?.sectionId),
              ) ||
              courses.find(
                (course) => course.code === selectedClaim?.courseCode,
              )
            }
            user={currentUser}
            goBack={() =>
              setView(detailFrom === "review" ? "review" : "myclaims")
            }
            backLabel={
              detailFrom === "review" ? "กลับไปคิวตรวจสอบ" : "กลับไปคำขอของฉัน"
            }
            onEdit={goEditClaim}
            onAction={handleClaimAction}
            pendingEvidence={pendingEvidence[selectedClaim?.id] || []}
            onAttachEvidence={handleAttachEvidence}
          />
        );

      case "profile":
        return (
          <Profile
            user={currentUser}
            courses={courses}
            claims={claims}
            termLabel={currentTermLabel}
            onLogin={() => setView("login")}
            onOpenClaims={canAccessView(currentUser, "myclaims") ? openMyClaims : undefined}
            onUserUpdate={setCurrentUser}
            onLogoutAll={handleLogoutAll}
          />
        );

      case "notifications":
        return (
          <Notifications
            notifications={notifications}
            onRead={markRead}
            onReadAll={markAllRead}
            goDetail={goDetail}
          />
        );

      case "contact":
        return <Contact user={currentUser} onDone={() => setView("home")} />;

      default:
        return <NotFound onBack={() => setView("home")} />;
    }
  };

  /*
   * หน้า Login แยกต่างหาก (ไม่ใช่ popup)
   * ถ้ายังไม่ล็อกอินแล้วเข้าหน้าที่ต้องล็อกอิน จะแสดงหน้า Login แทน
   * และล็อกอินเสร็จแล้วพากลับไปหน้าที่ตั้งใจจะเข้า
   *
   * หมายเหตุ: เป็นการกันฝั่ง frontend เพื่อการใช้งานเท่านั้น
   * ความปลอดภัยจริงต้องให้ API ตรวจ token จาก Cognito
   */
  if (authLoading) {
    return (
      <div
        className="w-full min-h-screen flex items-center justify-center"
        style={{
          background: C.bg,
          color: C.tealDark,
        }}
      >
        <p className="text-sm font-semibold">กำลังตรวจสอบการเข้าสู่ระบบ...</p>
      </div>
    );
  }

  const needsLogin = !isLoggedIn && PROTECTED_VIEWS.has(view);

  if (view === "login" || needsLogin) {
    return (
      <Login
        notice={
          loginNotice || (needsLogin ? "กรุณาเข้าสู่ระบบก่อนใช้งานหน้านี้" : "")
        }
        onBack={() => {
          setAfterLoginView(null);
          setLoginNotice("");
          setView("home");
        }}
        onLoginSuccess={(user) => {
          const nextUser = applyProfileEdits(user);
          const wanted = needsLogin ? view : afterLoginView;

          setCurrentUser(nextUser);
          setLoginNotice("");

          /*
           * พาไปหน้าที่ตั้งใจจะเข้า ถ้าบทบาทเข้าได้
           * ไม่งั้นไปหน้าหลักของบทบาท (เช่น เจ้าหน้าที่ → คิวตรวจสอบ)
           */
          setView(
            wanted && canAccessView(nextUser, wanted)
              ? wanted
              : getLandingView(nextUser),
          );

          setAfterLoginView(null);
        }}
      />
    );
  }

  return (
    <div
      className="w-full h-screen overflow-hidden flex flex-col"
      style={{
        background: C.bg,
      }}
    >
      {/* =========================
          Header ด้านบน
          ========================= */}
      <Topbar
        onMenuClick={handleMenuClick}
        subtitle={
          view === "review"
            ? getQueueLabel(currentUser)
            : SUBTITLE_MAP[view] || "ระบบเบิกค่าสอน"
        }
        searchQuery={search}
        onSearchChange={setSearch}
        onSearchSelect={handleSearchSelect}
        onProfileClick={() => setView("login")}
        isLoggedIn={isLoggedIn}
        user={currentUser}
        onLogout={handleLogout}
        onOpenProfile={() => setView("profile")}
        isHome={view === "home"}
        showBell={view !== "contact"}
        unreadCount={unreadCount}
        onBellClick={() => setView("notifications")}
        onContactClick={() => setView("contact")}
      />

      {/* =========================
          ส่วนด้านล่าง Header
          Sidebar + Content
          ========================= */}
      <div className="flex flex-1 min-h-0">
        {/* Sidebar */}
        <Sidebar
          view={view}
          setView={setView}
          collapsed={collapsed}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
          isLoggedIn={isLoggedIn}
          user={currentUser}
          detailFrom={detailFrom}
          onLogout={handleLogout}
          onLogin={() => setView("login")}
        />

        {/* Main Content */}
        <div
          className={`
            flex-1
            flex
            flex-col
            min-w-0
            transition-all
            duration-200

            ${collapsed ? "md:ml-[84px]" : "md:ml-[280px]"}
            print:!ml-0
          `}
        >
          <main ref={mainRef} className="flex-1 overflow-y-auto">
            <div className="p-5 md:p-9">
              <Suspense fallback={<PageLoading />}>{renderPage()}</Suspense>
            </div>

            {view === "home" && (
              <Footer onContactClick={() => setView("contact")} />
            )}
          </main>
        </div>
      </div>

      {/* ยืนยันก่อนออกจากระบบ */}
      <ConfirmDialog
        open={logoutConfirmOpen}
        title="ออกจากระบบ"
        message="ต้องการออกจากระบบใช่หรือไม่?"
        confirmText="ออกจากระบบ"
        cancelText="อยู่ต่อ"
        tone="danger"
        icon={LogOut}
        loading={loggingOut}
        onConfirm={confirmLogout}
        onClose={() => !loggingOut && setLogoutConfirmOpen(false)}
      />

      {/* กล่องยืนยันทั่วไป (ลบแบบร่าง ฯลฯ) */}
      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title}
        message={confirmState?.message}
        confirmText={confirmState?.confirmText}
        cancelText={confirmState?.cancelText}
        tone={confirmState?.tone || "danger"}
        loading={confirmBusy}
        onConfirm={handleConfirmAccept}
        onClose={() => !confirmBusy && setConfirmState(null)}
      />

      {/* สลับบทบาทในโหมดทดลอง (ไม่แสดงกับผู้ใช้จริง) */}
      <DevRoleSwitcher
        user={currentUser}
        onSwitch={(user) => {
          const nextUser = applyProfileEdits(user);
          setCurrentUser(nextUser);
          setView(getLandingView(nextUser));
        }}
      />

      {/* แจ้งเตือนแบบ Toast */}
      {toast && (
        <Toast
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
    </div>
  );
}
