import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Mail,
  Phone,
  Contact,
  Building2,
  GraduationCap,
  BookOpen,
  Wallet,
  LogIn,
  UserRound,
  Camera,
  X,
  ChevronRight,
  Pencil,
  Save,
  CheckCircle2,
  AlertCircle,
  Landmark,
  CreditCard,
} from "lucide-react";

import { C, STATUS_STYLE } from "../theme";
import { maskBankAccount } from "../data/roles";
import SectionCard from "../components/SectionCard";
import AccountSecurity from "../components/AccountSecurity";
import RoleAccessSummary from "../components/RoleAccessSummary";
import Select from "../components/Select";
import { getInitial } from "../data/users";
import { FACULTIES, getDepartments } from "../data/faculties";
import {
  getEditableProfileFields,
  mergeServerProfile,
  toApiProfile,
  validateProfile,
} from "../data/profile";
import { saveMyProfile } from "../services/api";

// ช่องในฟอร์มแก้ไขข้อมูลส่วนตัว (อีเมลมาจากบัญชีเข้าสู่ระบบ แก้ไม่ได้)
//   ชื่อ / รหัส: ผู้ดูแลระบบกำหนด, เบอร์โทร: แก้ได้ทุกเมื่อ, ที่เหลือ: กรอกได้ 1 ครั้ง
const PROFILE_FIELDS = [
  { key: "name", label: "ชื่อ-นามสกุล", icon: UserRound },
  { key: "staffId", label: "รหัสบุคลากร", icon: Contact },
  { key: "studentId", label: "รหัสนักศึกษา", icon: Contact },
  { key: "phone", label: "เบอร์โทรศัพท์", icon: Phone, inputMode: "tel", placeholder: "เช่น 0812345678" },
  { key: "faculty", label: "คณะ", icon: Building2, select: true, required: true },
  { key: "department", label: "สาขาวิชา", icon: GraduationCap, select: true, required: true },
  { key: "bankName", label: "ธนาคาร", icon: Landmark, placeholder: "เช่น ธนาคารกรุงไทย", required: true },
  {
    key: "bankAccount",
    label: "เลขบัญชีธนาคาร",
    icon: CreditCard,
    inputMode: "numeric",
    placeholder: "เลขบัญชี 10–15 หลัก",
    required: true,
  },
];

function toForm(user) {
  return Object.fromEntries(
    PROFILE_FIELDS.map(({ key }) => [key, user?.[key] || ""])
  );
}

const AVATAR_BG = `linear-gradient(135deg, #F07A7E, ${C.rose})`;

/*
 * การ์ดสถานะในส่วน "สรุปการเบิกค่าสอน" ที่กดแล้วไปหน้าคำขอของฉัน (กรองตามสถานะนั้น)
 * ตอนนี้ทำเฉพาะแบบร่าง — จะให้การ์ดอื่นกดได้ ให้เพิ่มชื่อสถานะในนี้
 * เช่น ["Draft", "Pending", "Approved"]
 */
// กดการ์ดสถานะแล้วไปหน้าคำขอของฉันที่กรองสถานะนั้นไว้
const CLICKABLE_STATUSES = ["Draft", "Submitted", "Reviewed", "Returned", "Approved", "Paid", "Rejected"];

function InfoRow({ icon: Icon, label, value }) {
  return (
    <div
      className="flex items-start gap-3 py-3 border-b last:border-0"
      style={{ borderColor: C.border }}
    >
      <div
        className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
        style={{ background: C.tealSoft }}
      >
        <Icon size={16} style={{ color: C.tealDark }} />
      </div>

      <div className="min-w-0">
        <p className="text-xs" style={{ color: C.sub }}>
          {label}
        </p>

        <p
          className="text-sm font-semibold break-words"
          style={{ color: C.ink }}
        >
          {value || "-"}
        </p>
      </div>
    </div>
  );
}

export default function Profile({
  user,
  courses = [],
  claims = [],
  termLabel = "",
  onLogin,
  onOpenClaims,
  onUserUpdate,
  onLogoutAll,
}) {
  const [profileImage, setProfileImage] = useState(null);
  const [imageError, setImageError] = useState("");

  // แก้ไขข้อมูลส่วนตัว
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(() => toForm(user));
  const [formErrors, setFormErrors] = useState({});
  // { type: "success" | "error", text }
  const [saveMessage, setSaveMessage] = useState(null);
  const [saving, setSaving] = useState(false);
  // บันทึกครั้งแรกต้องยืนยันว่าตรวจข้อมูลแล้ว (หลังบันทึกจะแก้ได้เฉพาะเบอร์โทร)
  const [confirmed, setConfirmed] = useState(false);
  const profileLocked = Boolean(user?.profileLocked);

  // ข้อความบันทึกสำเร็จหายเองหลัง 3 วินาที
  useEffect(() => {
    if (saveMessage?.type !== "success") return undefined;
    const timer = setTimeout(() => setSaveMessage(null), 3000);
    return () => clearTimeout(timer);
  }, [saveMessage]);

  const startEdit = () => {
    setForm(toForm(user));
    setFormErrors({});
    setSaveMessage(null);
    setConfirmed(false);
    setEditing(true);
  };

  const cancelEdit = () => {
    setForm(toForm(user));
    setFormErrors({});
    setSaveMessage(null);
    setEditing(false);
  };

  const handleFieldChange = (key, value) => {
    setForm((prev) => ({
      ...prev,
      [key]: value,
      // เปลี่ยนคณะ → ล้างสาขาเดิม เพราะอาจไม่ใช่ของคณะใหม่
      ...(key === "faculty" && value !== prev.faculty && { department: "" }),
    }));
    // พิมพ์แก้แล้วเอา error ของช่องนั้นออก
    setFormErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleSaveProfile = async (event) => {
    event.preventDefault();
    if (saving) return;

    const fields = getEditableProfileFields(user);
    const errors = validateProfile(form, fields, { requireOnce: !profileLocked });
    setFormErrors(errors);

    if (Object.keys(errors).length > 0) {
      setSaveMessage({
        type: "error",
        text: "กรุณาตรวจสอบข้อมูลที่กรอกอีกครั้ง",
      });
      return;
    }

    if (!profileLocked && !confirmed) {
      setSaveMessage({
        type: "error",
        text: "กรุณาติ๊กยืนยันว่าตรวจสอบข้อมูลแล้วก่อนบันทึก",
      });
      return;
    }

    setSaving(true);
    try {
      const serverUser = await saveMyProfile(toApiProfile(form, fields));
      onUserUpdate?.(mergeServerProfile(user, serverUser));
      setEditing(false);
      setSaveMessage({
        type: "success",
        text: profileLocked
          ? "บันทึกเบอร์โทรศัพท์เรียบร้อยแล้ว"
          : "บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว",
      });
    } catch (error) {
      console.error("Cannot save profile:", error);
      setSaveMessage({
        type: "error",
        text: error?.message || "ไม่สามารถบันทึกข้อมูลได้ กรุณาลองใหม่อีกครั้ง",
      });
    } finally {
      setSaving(false);
    }
  };

  const fileInputRef = useRef(null);

  /*
   * โหลดรูป Profile ที่เคยบันทึกไว้
   * รูปจะเก็บใน localStorage ของ Browser
   */
  useEffect(() => {
    if (!user?.username) {
      setProfileImage(null);
      return;
    }

    const storageKey = `teaching-claim:profile-image:${user.username}`;

    try {
      const savedImage = localStorage.getItem(storageKey);
      setProfileImage(savedImage || null);
    } catch (error) {
      console.error("Cannot load profile image:", error);
      setProfileImage(null);
    }
  }, [user?.username]);

  /*
   * เลือกรูป Profile
   */
  const handleProfileImageChange = (event) => {
    const file = event.target.files?.[0];

    if (!file || !user?.username) return;

    setImageError("");

    // ตรวจสอบว่าเป็นรูปภาพหรือไม่
    if (!file.type.startsWith("image/")) {
      setImageError("กรุณาเลือกไฟล์รูปภาพเท่านั้น");
      event.target.value = "";
      return;
    }

    // จำกัดขนาดไฟล์ไม่เกิน 2 MB
    if (file.size > 2 * 1024 * 1024) {
      setImageError("ขนาดรูปต้องไม่เกิน 2 MB");
      event.target.value = "";
      return;
    }

    const reader = new FileReader();

    reader.onload = () => {
      const imageData = reader.result;

      if (typeof imageData !== "string") return;

      const storageKey =
        `teaching-claim:profile-image:${user.username}`;

      try {
        localStorage.setItem(storageKey, imageData);
        setProfileImage(imageData);
      } catch (error) {
        console.error("Cannot save profile image:", error);
        setImageError(
          "ไม่สามารถบันทึกรูปได้ กรุณาลองใช้รูปที่มีขนาดเล็กลง"
        );
      }
    };

    reader.onerror = () => {
      setImageError("ไม่สามารถอ่านไฟล์รูปภาพได้");
    };

    reader.readAsDataURL(file);

    // ทำให้เลือกไฟล์เดิมซ้ำได้
    event.target.value = "";
  };

  /*
   * ลบรูป Profile
   */
  const handleRemoveProfileImage = () => {
    if (!user?.username) return;

    const storageKey =
      `teaching-claim:profile-image:${user.username}`;

    try {
      localStorage.removeItem(storageKey);
      setProfileImage(null);
      setImageError("");
    } catch (error) {
      console.error("Cannot remove profile image:", error);
    }
  };

  const editableFields = useMemo(
    () => new Set(getEditableProfileFields(user)),
    [user]
  );

  const counts = useMemo(() => {
    const result = {
      Draft: 0,
      Submitted: 0,
      Reviewed: 0,
      Returned: 0,
      Approved: 0,
      Paid: 0,
      Rejected: 0,
    };

    claims.forEach((claim) => {
      if (result[claim.status] !== undefined) {
        result[claim.status] += 1;
      }
    });

    return result;
  }, [claims]);

  const approvedAmount = claims
    .filter((claim) =>
      ["Approved", "Paid"].includes(claim.status)
    )
    .reduce(
      (sum, claim) => sum + Number(claim.amount || 0),
      0
    );

  // ยังไม่ได้เข้าสู่ระบบ
  if (!user) {
    return (
      <SectionCard
        className="max-w-md mx-auto p-10 text-center"
        hoverable={false}
      >
        <div
          className="mx-auto mb-4 w-14 h-14 rounded-full flex items-center justify-center"
          style={{ background: C.tealSoft }}
        >
          <UserRound
            size={26}
            style={{ color: C.tealDark }}
          />
        </div>

        <p className="font-bold" style={{ color: C.ink }}>
          กรุณาเข้าสู่ระบบ
        </p>

        <p
          className="text-sm mt-1 mb-5"
          style={{ color: C.sub }}
        >
          เข้าสู่ระบบเพื่อดูข้อมูลส่วนตัวและรายวิชาที่สอน
        </p>

        <button
          onClick={onLogin}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-sm font-semibold text-white"
          style={{
            background: `linear-gradient(90deg, ${C.teal}, ${C.tealDark})`,
          }}
        >
          <LogIn size={16} />
          เข้าสู่ระบบ
        </button>
      </SectionCard>
    );
  }

  return (
    <div className="w-full">
      {/* ส่วนหัวโปรไฟล์ */}
      <div
        className="relative rounded-3xl p-6 md:p-8 mb-6 overflow-hidden text-white"
        style={{
          background: `linear-gradient(120deg, ${C.tealDark}, ${C.teal})`,
        }}
      >
        <div
          className="pointer-events-none absolute -right-12 -top-20 w-72 h-72 rounded-full"
          style={{
            background: "rgba(255,255,255,0.10)",
          }}
        />

        <div
          className="pointer-events-none absolute right-40 -bottom-24 w-48 h-48 rounded-full"
          style={{
            background: "rgba(255,255,255,0.06)",
          }}
        />

        <div className="relative flex flex-col sm:flex-row sm:items-center gap-5">
          {/* =========================
              Profile Image
             ========================= */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="relative w-20 h-20 md:w-24 md:h-24 rounded-full overflow-hidden flex items-center justify-center text-3xl md:text-4xl font-bold ring-4 ring-white/60 transition-transform hover:scale-105"
              style={{
                background: profileImage
                  ? "#fff"
                  : AVATAR_BG,
                boxShadow:
                  "0 10px 25px rgba(0,0,0,0.20)",
              }}
              aria-label="เปลี่ยนรูปโปรไฟล์"
            >
              {profileImage ? (
                <img
                  src={profileImage}
                  alt="รูปโปรไฟล์"
                  className="w-full h-full object-cover"
                />
              ) : (
                getInitial(user)
              )}

              {/* Overlay ตอน hover */}
              <span className="absolute inset-0 bg-black/45 opacity-0 hover:opacity-100 transition-opacity flex flex-col items-center justify-center text-white">
                <Camera size={22} />
                <span className="text-[0.625rem] mt-1 font-semibold">
                  เปลี่ยนรูป
                </span>
              </span>
            </button>

            {/* ปุ่มกล้อง */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="absolute -right-1 -bottom-1 w-8 h-8 rounded-full bg-white text-gray-700 flex items-center justify-center shadow-md hover:bg-gray-100 transition-colors"
              aria-label="เปลี่ยนรูปโปรไฟล์"
            >
              <Camera size={15} />
            </button>

            {/* ปุ่มลบรูป */}
            {profileImage && (
              <button
                type="button"
                onClick={handleRemoveProfileImage}
                className="absolute -right-1 -top-1 w-7 h-7 rounded-full bg-white text-red-500 flex items-center justify-center shadow-md hover:bg-red-50 transition-colors"
                aria-label="ลบรูปโปรไฟล์"
              >
                <X size={14} />
              </button>
            )}

            {/* input file ซ่อน */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleProfileImageChange}
              className="hidden"
            />
          </div>

          <div className="min-w-0">
            <p className="text-sm opacity-80">
              ข้อมูลส่วนตัว
            </p>

            <h2 className="text-2xl md:text-3xl font-extrabold mt-0.5 break-words">
              {user.name}
            </h2>

            <div className="flex flex-wrap items-center gap-2 mt-3">
              {user.role && (
                <span
                  className="px-3 py-1 rounded-full text-xs font-semibold"
                  style={{
                    background:
                      "rgba(255,255,255,0.20)",
                  }}
                >
                  {user.role}
                </span>
              )}

              {user.email && (
                <span className="flex items-center gap-1.5 text-sm opacity-90">
                  <Mail size={14} />
                  {user.email}
                </span>
              )}
            </div>

            {/* ข้อความ Error */}
            {imageError && (
              <p className="text-xs text-red-100 mt-2">
                {imageError}
              </p>
            )}

            <p className="text-xs opacity-70 mt-2">
              คลิกที่รูปเพื่อเปลี่ยนรูปโปรไฟล์
            </p>
          </div>
        </div>
      </div>

      {/* grid-cols-1 กันไม่ให้ชื่อวิชายาวๆ ดันการ์ดล้นจอบบนมือถือ */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* ข้อมูลส่วนตัว */}
        <SectionCard
          className="p-6 h-fit"
          hoverable={false}
        >
          <div className="flex items-center justify-between gap-3 mb-2">
            <h3
              className="font-bold"
              style={{ color: C.ink }}
            >
              ข้อมูลส่วนตัว
            </h3>

            {!editing && (
              <button
                type="button"
                onClick={startEdit}
                disabled={!user.profileLoaded && !user.isDevUser}
                title={
                  !user.profileLoaded && !user.isDevUser
                    ? "กำลังโหลดข้อมูลส่วนตัว..."
                    : undefined
                }
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors hover:bg-[#D6E4F5] disabled:opacity-50 disabled:cursor-not-allowed"
                style={{
                  background: C.tealSoft,
                  color: C.tealDark,
                }}
              >
                <Pencil size={13} />
                {profileLocked ? "แก้ไขเบอร์โทร" : "กรอกข้อมูลส่วนตัว"}
              </button>
            )}
          </div>

          {/* บอกกติกาการแก้ไข: ยังไม่บันทึก = กรอกได้ 1 ครั้ง, บันทึกแล้ว = แก้ได้เฉพาะเบอร์โทร */}
          {(user.profileLoaded || user.isDevUser) && (
            <div
              className="flex items-start gap-2 rounded-xl px-3 py-2.5 my-2 text-xs"
              style={{
                background: profileLocked ? "#F1F4F7" : STATUS_STYLE.Returned.bg,
                color: profileLocked ? C.sub : STATUS_STYLE.Returned.fg,
              }}
            >
              <AlertCircle size={15} className="shrink-0 mt-px" />
              <span>
                {profileLocked
                  ? "บันทึกข้อมูลส่วนตัวแล้ว แก้ไขเองได้เฉพาะเบอร์โทรศัพท์ หากต้องการแก้ส่วนอื่นกรุณาติดต่อผู้ดูแลระบบ"
                  : "กรุณากรอกคณะ สาขาวิชา และบัญชีธนาคาร (บันทึกได้ 1 ครั้ง หลังบันทึกแล้วแก้ไขเองได้เฉพาะเบอร์โทรศัพท์)"}
              </span>
            </div>
          )}

          {saveMessage && (
            <div
              role={saveMessage.type === "error" ? "alert" : "status"}
              className="flex items-start gap-2 rounded-xl px-3 py-2.5 my-2 text-xs font-semibold"
              style={{
                background:
                  saveMessage.type === "success"
                    ? STATUS_STYLE.Approved.bg
                    : STATUS_STYLE.Rejected.bg,
                color:
                  saveMessage.type === "success"
                    ? STATUS_STYLE.Approved.fg
                    : STATUS_STYLE.Rejected.fg,
              }}
            >
              {saveMessage.type === "success" ? (
                <CheckCircle2 size={15} className="shrink-0" />
              ) : (
                <AlertCircle size={15} className="shrink-0" />
              )}
              {saveMessage.text}
            </div>
          )}

          {editing ? (
            <form
              onSubmit={handleSaveProfile}
              noValidate
              className="flex flex-col gap-3 mt-2"
            >
              {PROFILE_FIELDS.map(
                ({ key, label, required, inputMode, placeholder, select }) => {
                  const isEditable = editableFields.has(key);

                  // ช่องที่ผู้ดูแลระบบกำหนด หรือบันทึกไปแล้ว — แสดงแบบอ่านอย่างเดียว
                  if (!isEditable) {
                    // ไม่มีรหัสนักศึกษา/รหัสบุคลากร ก็ไม่ต้องแสดงช่องว่าง
                    if ((key === "staffId" || key === "studentId") && !user[key]) {
                      return null;
                    }
                    const readOnlyValue =
                      key === "bankAccount"
                        ? maskBankAccount(user[key])
                        : user[key];
                    return (
                      <div key={key}>
                        <span
                          className="text-xs font-semibold"
                          style={{ color: C.sub }}
                        >
                          {label}
                        </span>
                        <p
                          className="mt-1 rounded-xl px-3 py-2 text-sm break-words"
                          style={{
                            background: "#F1F4F7",
                            color: C.sub,
                          }}
                        >
                          {readOnlyValue || "-"}
                        </p>
                        <span
                          className="block text-[0.6875rem] mt-1"
                          style={{ color: C.sub }}
                        >
                          {["name", "staffId", "studentId"].includes(key)
                            ? "ผู้ดูแลระบบเป็นผู้กำหนด"
                            : "บันทึกแล้ว แก้ไขได้โดยผู้ดูแลระบบเท่านั้น"}
                        </span>
                      </div>
                    );
                  }

                  // คณะ / สาขา ใช้ dropdown — สาขามีเฉพาะของคณะที่เลือก
                  const options =
                    key === "faculty"
                      ? FACULTIES.map((faculty) => faculty.name)
                      : getDepartments(form.faculty);
                  const Wrapper = select ? "div" : "label";

                  return (
                  <Wrapper key={key} className="block">
                    <span
                      className="text-xs font-semibold"
                      style={{ color: C.sub }}
                    >
                      {label}
                      {required && (
                        <span style={{ color: C.rose }}> *</span>
                      )}
                    </span>

                    {select ? (
                      <Select
                        value={form[key]}
                        onChange={(e) =>
                          handleFieldChange(key, e.target.value)
                        }
                        disabled={key === "department" && !form.faculty}
                        aria-label={label}
                        wrapperClassName="mt-1"
                        className="w-full rounded-xl border px-3 py-2 text-sm bg-white outline-none"
                        style={{
                          borderColor: formErrors[key]
                            ? C.rose
                            : C.border,
                          color: C.ink,
                        }}
                      >
                        <option value="">
                          {key === "department" && !form.faculty
                            ? "เลือกคณะก่อน"
                            : `เลือก${label}`}
                        </option>
                        {options.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </Select>
                    ) : (
                    <input
                      type="text"
                      value={form[key]}
                      onChange={(e) =>
                        handleFieldChange(key, e.target.value)
                      }
                      inputMode={inputMode}
                      placeholder={placeholder}
                      maxLength={
                        key === "phone" ? 12 : key === "bankAccount" ? 15 : 100
                      }
                      aria-invalid={Boolean(formErrors[key])}
                      className="mt-1 w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#3E7FC1]/30"
                      style={{
                        borderColor: formErrors[key]
                          ? C.rose
                          : C.border,
                        color: C.ink,
                      }}
                    />
                    )}

                    {formErrors[key] && (
                      <span
                        className="block text-xs mt-1"
                        style={{ color: C.rose }}
                      >
                        {formErrors[key]}
                      </span>
                    )}

                    {key === "bankAccount" && !formErrors[key] && (
                      <span
                        className="block text-[0.6875rem] mt-1"
                        style={{ color: C.sub }}
                      >
                        ระบบจะแสดงเลขบัญชีแบบปกปิดบางส่วน (เห็นเฉพาะ 4 ตัวท้าย)
                      </span>
                    )}
                  </Wrapper>
                  );
                }
              )}

              <div>
                <span
                  className="text-xs font-semibold"
                  style={{ color: C.sub }}
                >
                  อีเมล
                </span>
                <p
                  className="mt-1 rounded-xl px-3 py-2 text-sm break-words"
                  style={{
                    background: "#F1F4F7",
                    color: C.sub,
                  }}
                >
                  {user.email || "-"}
                </p>
                <span
                  className="block text-[0.6875rem] mt-1"
                  style={{ color: C.sub }}
                >
                  อีเมลใช้เข้าสู่ระบบ แก้ไขไม่ได้
                </span>
              </div>

              {!profileLocked && (
                <label
                  className="flex items-start gap-2 rounded-xl px-3 py-2.5 text-xs cursor-pointer"
                  style={{
                    background: STATUS_STYLE.Returned.bg,
                    color: STATUS_STYLE.Returned.fg,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0"
                  />
                  <span>
                    ฉันตรวจสอบข้อมูลแล้ว และเข้าใจว่าหลังบันทึกจะแก้ไขคณะ สาขาวิชา
                    และบัญชีธนาคารเองไม่ได้ (ต้องติดต่อผู้ดูแลระบบ)
                  </span>
                </label>
              )}

              <div className="flex gap-2 mt-2">
                <button
                  type="button"
                  onClick={cancelEdit}
                  className="flex-1 px-4 py-2 rounded-full border text-sm font-semibold transition-colors hover:bg-[#F1F4F7]"
                  style={{
                    borderColor: C.border,
                    color: C.sub,
                  }}
                >
                  ยกเลิก
                </button>

                <button
                  type="submit"
                  disabled={saving || (!profileLocked && !confirmed)}
                  className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2 rounded-full text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{
                    background: `linear-gradient(90deg, ${C.teal}, ${C.tealDark})`,
                  }}
                >
                  <Save size={14} />
                  {saving ? "กำลังบันทึก..." : "บันทึก"}
                </button>
              </div>
            </form>
          ) : (
            <>
              <InfoRow
                icon={UserRound}
                label="ชื่อ-นามสกุล"
                value={user.name}
              />

              {user.staffId || user.studentId ? (
                <>
                  {user.staffId && (
                    <InfoRow icon={Contact} label="รหัสบุคลากร" value={user.staffId} />
                  )}
                  {user.studentId && (
                    <InfoRow icon={Contact} label="รหัสนักศึกษา" value={user.studentId} />
                  )}
                </>
              ) : (
                <InfoRow
                  icon={Contact}
                  label="รหัสบุคลากร / รหัสนักศึกษา"
                  value=""
                />
              )}

              <InfoRow
                icon={Mail}
                label="อีเมล"
                value={user.email}
              />

              <InfoRow
                icon={Phone}
                label="เบอร์โทรศัพท์"
                value={user.phone}
              />

              <InfoRow
                icon={Building2}
                label="คณะ"
                value={user.faculty}
              />

              <InfoRow
                icon={GraduationCap}
                label="สาขาวิชา"
                value={user.department}
              />

              <InfoRow
                icon={Landmark}
                label="ธนาคาร"
                value={user.bankName}
              />

              <InfoRow
                icon={CreditCard}
                label="เลขบัญชีธนาคาร"
                value={maskBankAccount(user.bankAccount)}
              />
            </>
          )}
        </SectionCard>

        <div className="lg:col-span-2 flex flex-col gap-6 min-w-0">
          {/* สรุปการเบิก */}
          <SectionCard
            className="p-6"
            hoverable={false}
          >
            <div className="flex items-center justify-between flex-wrap gap-3 mb-4">
              <h3
                className="font-bold"
                style={{ color: C.ink }}
              >
                สรุปการเบิกค่าสอน
              </h3>

              <span
                className="flex items-center gap-2 px-3 py-1.5 rounded-full text-sm font-semibold"
                style={{
                  background:
                    STATUS_STYLE.Approved.bg,
                  color:
                    STATUS_STYLE.Approved.fg,
                }}
              >
                <Wallet size={15} />
                อนุมัติแล้ว{" "}
                <span className="figure">
                  ฿{approvedAmount.toLocaleString()}
                </span>
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-4 2xl:grid-cols-7 gap-2.5 sm:gap-3">
              {["Draft", "Submitted", "Reviewed", "Returned", "Approved", "Paid", "Rejected"]
                .map((key) => [key, STATUS_STYLE[key]])
                .map(
                ([key, style]) => {
                  const clickable =
                    CLICKABLE_STATUSES.includes(key) &&
                    Boolean(onOpenClaims);

                  // การ์ดที่กดได้เป็นปุ่ม พากลับไปหน้าคำขอของฉันที่กรองสถานะนั้นไว้
                  const Card = clickable ? "button" : "div";

                  return (
                    <Card
                      key={key}
                      {...(clickable && {
                        type: "button",
                        onClick: () => onOpenClaims(key),
                        title: `ดูรายการ${style.label}`,
                      })}
                      className={`rounded-2xl px-3 sm:px-4 py-3 text-left ${
                        clickable
                          ? "transition-transform hover:-translate-y-0.5 hover:shadow-md cursor-pointer"
                          : ""
                      }`}
                      style={{
                        background: style.bg,
                      }}
                    >
                      <p
                        className="text-[0.6875rem] sm:text-xs font-semibold leading-4 flex items-start justify-between gap-1 min-h-[2rem]"
                        style={{
                          color: style.fg,
                        }}
                      >
                        {style.label}
                        {clickable && <ChevronRight size={14} className="shrink-0" />}
                      </p>

                      <p
                        className="text-2xl font-extrabold figure mt-0.5"
                        style={{
                          color: style.fg,
                        }}
                      >
                        {counts[key] || 0}
                      </p>
                    </Card>
                  );
                }
              )}
            </div>
          </SectionCard>

          {/* วิชาที่สอน */}
          <SectionCard
            className="p-6"
            hoverable={false}
          >
            <div className="flex items-center justify-between mb-4">
              <h3
                className="font-bold"
                style={{ color: C.ink }}
              >
                {(() => {
                  const courseTerm = courses.find(
                    (course) => course?.term_label || course?.termLabel,
                  );
                  const displayTerm =
                    courseTerm?.term_label || courseTerm?.termLabel || termLabel;
                  return displayTerm
                    ? `รายวิชาที่สอน ภาคการศึกษา ${displayTerm}`
                    : "รายวิชาที่สอน";
                })()}
              </h3>

              <span
                className="text-xs"
                style={{ color: C.sub }}
              >
                {courses.length} รายวิชา
              </span>
            </div>

            {courses.length === 0 ? (
              <p
                className="text-sm text-center py-6"
                style={{ color: C.sub }}
              >
                ยังไม่มีรายวิชาที่ได้รับมอบหมาย
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {courses.map((course) => {
                  const quota = Number(
                    course.quota || 45
                  );

                  const used = Number(
                    course.used || 0
                  );

                  const percent =
                    quota > 0
                      ? Math.min(
                          100,
                          Math.round(
                            (used / quota) * 100
                          )
                        )
                      : 0;

                  return (
                    <div
                      key={course.code}
                      className="flex items-center gap-4 rounded-2xl border px-4 py-3"
                      style={{
                        borderColor: C.border,
                      }}
                    >
                      <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                        style={{
                          background: C.tealSoft,
                        }}
                      >
                        <BookOpen
                          size={18}
                          style={{
                            color: C.tealDark,
                          }}
                        />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-3">
                          <p
                            className="text-sm font-bold truncate"
                            style={{
                              color: C.ink,
                            }}
                          >
                            {course.code}

                            <span
                              className="font-medium"
                              style={{
                                color: C.sub,
                              }}
                            >
                              {" "}
                              · {course.name}
                            </span>
                          </p>

                          <span
                            className="text-xs font-semibold shrink-0"
                            style={{
                              color: C.tealDark,
                            }}
                          >
                            ฿
                            {Number(
                              course.rate || 0
                            ).toLocaleString()}
                            /ชม.
                          </span>
                        </div>

                        <div className="flex items-center gap-3 mt-2">
                          <div className="flex-1 h-1.5 rounded-full bg-[#EEF2F5] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${percent}%`,
                                background:
                                  percent > 85
                                    ? C.rose
                                    : C.teal,
                              }}
                            />
                          </div>

                          <span
                            className="text-xs shrink-0"
                            style={{
                              color: C.sub,
                            }}
                          >
                            {used}/{quota} ชม.
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>

          {/* [V3] สิทธิ์ของบทบาทที่ล็อกอินอยู่ — ทำได้/ไม่ได้อะไรบ้าง */}
          <RoleAccessSummary user={user} />

          {/* [V3] ความปลอดภัยของบัญชี */}
          <AccountSecurity onLogoutAll={onLogoutAll} />
        </div>
      </div>
    </div>
  );
}