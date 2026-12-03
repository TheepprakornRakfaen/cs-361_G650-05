import React, { useState } from "react";
import {
  FileSignature,
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowLeft,
  ShieldCheck,
  Wallet,
  FileCheck2,
  Loader2,
  FlaskConical,
} from "lucide-react";
import { C } from "../theme";
import { loginWithCognito, confirmNewPassword} from "../services/auth";
import {
  DEV_AUTH_BYPASS,
  DEV_ROLE_OPTIONS,
  DEV_TEST_ACCOUNT_OPTIONS,
  startDevSession,
} from "../services/devAuth";
import ForgotPasswordForm from "../components/ForgotPasswordForm";
// import { syncCurrentUser } from "../services/api";

const FEATURES = [
  { icon: Wallet, text: "ยื่นคำขอเบิกค่าสอนได้ทุกที่ ทุกเวลา" },
  { icon: FileCheck2, text: "ติดตามสถานะคำขอแบบเรียลไทม์" },
  { icon: ShieldCheck, text: "ข้อมูลปลอดภัย เข้าถึงได้เฉพาะผู้มีสิทธิ์" },
];

export default function Login({ onBack, onLoginSuccess, notice = "" }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [error, setError] = useState("");

  const [loading, setLoading] =
    useState(false);

  const [requiresNewPassword, setRequiresNewPassword] =
    useState(false);

  const [newPassword, setNewPassword] =
    useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();

    setError("");

    if (requiresNewPassword) {
      if (!newPassword) {
        setError(
          "กรุณากรอกรหัสผ่านใหม่"
        );
        return;
      }

      try {
        setLoading(true);

        const result =
          await confirmNewPassword(
            newPassword
          );

        if (result.signedIn) {
          onLoginSuccess?.(
            result.user
          );

          return;
        }

        setError(
          "ยังไม่สามารถเข้าสู่ระบบได้"
        );
      } catch (err) {
        console.error(err);

        setError(
          "ไม่สามารถตั้งรหัสผ่านใหม่ได้"
        );
      } finally {
        setLoading(false);
      }

      return;
    }

    if (
      !email.trim() ||
      !password
    ) {
      setError(
        "กรุณากรอกอีเมลและรหัสผ่าน"
      );
      return;
    }

    try {
      setLoading(true);

      const result =
        await loginWithCognito(
          email,
          password
        );

      if (
        result.requiresNewPassword
      ) {
        setRequiresNewPassword(
          true
        );

        setError("");

        return;
      }

      if (result.signedIn) {
        onLoginSuccess?.(
          result.user
        );

        return;
      }

      setError(
        "ยังไม่สามารถเข้าสู่ระบบได้"
      );
    } catch (err) {
      console.error(
        "Login error:",
        err
      );

      switch (err.name) {
        case "UserNotFoundException":
          setError(
            "ไม่พบบัญชีผู้ใช้นี้"
          );
          break;

        case "NotAuthorizedException":
          setError(
            "อีเมลหรือรหัสผ่านไม่ถูกต้อง"
          );
          break;

        case "UserNotConfirmedException":
          setError(
            "บัญชียังไม่ได้ยืนยันอีเมล"
          );
          break;

        case "PasswordResetRequiredException":
          setError(
            "บัญชีนี้ต้องตั้งรหัสผ่านใหม่"
          );
          break;

        default:
          setError(
            "เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่"
          );
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="w-full min-h-screen flex flex-col md:flex-row" style={{ background: C.card }}>
      {/* ===== Left / Branding panel ===== */}
      <div
        className="relative hidden md:flex md:w-1/2 lg:w-[45%] flex-col justify-between gap-8 p-8 lg:p-16 [@media(max-height:700px)]:py-6 overflow-hidden shrink-0"
        style={{
          background: `linear-gradient(160deg, ${C.tealDark}, ${C.teal})`,
        }}
      >
        {/* ลวดลายตกแต่งพื้นหลัง */}
        <div
          className="pointer-events-none absolute -top-24 -right-24 w-80 h-80 rounded-full"
          style={{ background: "rgba(255,255,255,0.08)" }}
        />
        <div
          className="pointer-events-none absolute bottom-[-4rem] left-[-3rem] w-72 h-72 rounded-full"
          style={{ background: "rgba(255,255,255,0.06)" }}
        />

        <button
          onClick={onBack}
          className="relative z-10 flex items-center gap-2 text-sm font-semibold text-white/90 hover:text-white transition-colors w-fit"
        >
          <span
            className="flex items-center justify-center w-8 h-8 rounded-full border-2 border-white/70"
          >
            <ArrowLeft size={16} />
          </span>
          กลับสู่หน้าแรก
        </button>

        <div className="relative z-10 py-4">
          <div
            className="w-16 h-16 rounded-2xl flex items-center justify-center mb-6 [@media(max-height:700px)]:w-12 [@media(max-height:700px)]:h-12 [@media(max-height:700px)]:mb-4"
            style={{ background: C.roseSoft }}
          >
            <FileSignature size={32} style={{ color: C.rose }} />
          </div>

          <h1 className="text-2xl lg:text-4xl font-extrabold text-white leading-snug">
            ระบบเบิกค่าตอบแทนการสอน
          </h1>
          <p className="text-white/80 text-sm mt-3 max-w-sm leading-relaxed">
            พื้นที่สำหรับอาจารย์ผู้สอนและผู้ช่วยสอน (TA) ในการยื่น ติดตาม
            และจัดการคำขอเบิกค่าตอบแทนการสอนทั้งหมดในที่เดียว
          </p>

          <div className="flex flex-col gap-4 mt-10 [@media(max-height:700px)]:mt-6 [@media(max-height:700px)]:gap-3">
            {FEATURES.map(({ icon: Icon, text }, i) => (
              <div key={i} className="flex items-center gap-3">
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                  style={{ background: "rgba(255,255,255,0.15)" }}
                >
                  <Icon size={16} color="#FFFFFF" />
                </div>
                <span className="text-sm text-white/90">{text}</span>
              </div>
            ))}
          </div>
        </div>

        <p className="relative z-10 text-xs text-white/60">
          © 2569 มหาวิทยาลัยธรรมศาสตร์
        </p>
      </div>

      {/* ===== Right / Form panel ===== */}
      <div className="flex-1 flex flex-col min-h-screen">
        {/* Topbar เล็ก ๆ สำหรับจอมือถือ */}
        <div className="flex items-center justify-between px-5 md:px-12 h-20 shrink-0 md:hidden">
          <button
            onClick={onBack}
            className="w-10 h-10 rounded-full flex items-center justify-center border-2"
            style={{ color: C.ink, borderColor: C.border }}
          >
            <ArrowLeft size={18} />
          </button>
          <span className="text-sm font-semibold" style={{ color: C.ink }}>
            ระบบเบิกค่าสอน
          </span>
          <div className="w-10" />
        </div>

        <div className="hidden md:flex justify-end px-6 lg:px-12 pt-8 lg:pt-10">
          <button
            onClick={onBack}
            className="text-sm font-semibold"
            style={{ color: C.sub }}
          >
            กลับสู่หน้าแรก
          </button>
        </div>

        <div className="flex-1 flex items-center justify-center px-5 sm:px-6 md:px-8 lg:px-12 py-8">
          <div className="w-full max-w-sm">
            <div className="flex flex-col mb-8">
              <div
                className="w-14 h-14 rounded-full flex items-center justify-center mb-5 md:hidden"
                style={{ background: C.roseSoft }}
              >
                <FileSignature size={26} style={{ color: C.rose }} />
              </div>
              <h2 className="font-extrabold text-2xl" style={{ color: C.ink }}>
                เข้าสู่ระบบ
              </h2>
              <p className="text-sm mt-1.5" style={{ color: C.sub }}>
                สำหรับอาจารย์ผู้สอนและผู้ช่วยสอน (TA)
              </p>
            </div>

            {/* แจ้งเมื่อถูกพามาหน้านี้เพราะเข้าหน้าที่ต้องล็อกอิน */}
            {notice && (
              <div
                className="flex items-center gap-2 text-sm font-medium rounded-xl px-4 py-3 mb-5"
                style={{ background: C.tealSoft, color: C.tealDark }}
              >
                <Lock size={15} className="shrink-0" />
                {notice}
              </div>
            )}

            {forgotOpen ? (
              <ForgotPasswordForm
                onBack={() => setForgotOpen(false)}
              />
            ) : (
            <>
            <form onSubmit={handleSubmit}>
              {/* ระหว่างกำลังเข้าสู่ระบบ ล็อกทุกช่อง/ปุ่มในฟอร์ม กันแก้ค่าหรือกดซ้ำ */}
              <fieldset
                disabled={loading}
                className="flex flex-col gap-4 min-w-0 border-0 p-0 m-0"
              >
              <div>
                <label
                  className="text-xs font-semibold mb-1.5 block"
                  style={{ color: C.ink }}
                >
                  อีเมล / รหัสผู้ใช้
                </label>
                <div
                  className="flex items-center gap-2 rounded-xl px-3 py-3 border"
                  style={{ borderColor: C.border, background: C.bg }}
                >
                  <Mail size={16} style={{ color: C.sub }} className="shrink-0" />
                  <input
                    type="text"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      setError("");
                    }}
                    placeholder="name@tu.ac.th"
                    className="bg-transparent outline-none text-sm w-full"
                    style={{ color: C.ink }}
                    autoFocus
                  />
                </div>
              </div>

              <div>
                <label
                  className="text-xs font-semibold mb-1.5 block"
                  style={{ color: C.ink }}
                >
                  รหัสผ่าน
                </label>
                <div
                  className="flex items-center gap-2 rounded-xl px-3 py-3 border"
                  style={{ borderColor: C.border, background: C.bg }}
                >
                  <Lock size={16} style={{ color: C.sub }} className="shrink-0" />
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setError("");
                    }}
                    placeholder="••••••••"
                    className="bg-transparent outline-none text-sm w-full"
                    style={{ color: C.ink }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="shrink-0"
                    style={{ color: C.sub }}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {requiresNewPassword && (
                <div>
                  <label
                    className="text-xs font-semibold mb-1.5 block"
                    style={{
                      color: C.ink,
                    }}
                  >
                    ตั้งรหัสผ่านใหม่
                  </label>

                  <div
                    className="flex items-center gap-2 rounded-xl px-3 py-3 border"
                    style={{
                      borderColor: C.border,
                      background: C.bg,
                    }}
                  >
                    <Lock
                      size={16}
                      style={{
                        color: C.sub,
                      }}
                    />

                    <input
                      type="password"
                      value={newPassword}
                      onChange={(e) => {
                        setNewPassword(
                          e.target.value
                        );

                        setError("");
                      }}
                      placeholder="รหัสผ่านใหม่"
                      className="bg-transparent outline-none text-sm w-full"
                    />
                  </div>

                  <p
                    className="text-xs mt-1.5"
                    style={{
                      color: C.sub,
                    }}
                  >
                    Cognito กำหนดให้เปลี่ยนรหัสผ่านในการเข้าสู่ระบบครั้งแรก
                  </p>
                </div>
              )}

              {error && (
                <p
                  className="text-xs font-medium rounded-lg px-3 py-2"
                  style={{ color: C.rose, background: C.roseSoft }}
                >
                  {error}
                </p>
              )}

              <div className="flex justify-end -mt-1">
                <button
                  type="button"
                  onClick={() => setForgotOpen(true)}
                  className="text-xs font-semibold"
                  style={{ color: C.tealDark }}
                >
                  ลืมรหัสผ่าน?
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                aria-busy={loading}
                className="w-full flex items-center justify-center gap-2 py-3.5 rounded-xl font-bold text-sm text-white mt-1 transition-transform duration-150 active:scale-[0.98] disabled:opacity-70 disabled:cursor-wait disabled:active:scale-100"
                style={{
                  background: `linear-gradient(90deg, ${C.teal}, ${C.tealDark})`,
                }}
              >
                {/* ไอคอนหมุนระหว่างรอ Cognito ตอบกลับ */}
                {loading && (
                  <Loader2
                    size={16}
                    className="animate-spin"
                    aria-hidden="true"
                  />
                )}
                {loading
                  ? requiresNewPassword
                    ? "กำลังบันทึกรหัสผ่านใหม่..."
                    : "กำลังเข้าสู่ระบบ..."
                  : requiresNewPassword
                  ? "ยืนยันรหัสผ่านใหม่"
                  : "เข้าสู่ระบบ"}
              </button>
              </fieldset>
            </form>

            <p className="text-xs text-center mt-8" style={{ color: C.sub }}>
              พบปัญหาการเข้าสู่ระบบ ติดต่อเจ้าหน้าที่ดูแลระบบ
            </p>

            {/* โหมดทดลอง — แสดงเฉพาะตอน npm run dev (ไม่มีใน build จริง) */}
            {DEV_AUTH_BYPASS && (
              <div
                className="mt-6 rounded-xl border border-dashed p-4"
                style={{ borderColor: "#F0B37E", background: "#FFF8F1" }}
              >
                <p
                  className="flex items-center gap-1.5 text-xs font-bold"
                  style={{ color: C.orange }}
                >
                  <FlaskConical size={14} />
                  โหมดทดลอง (เฉพาะตอนพัฒนา)
                </p>
                <p className="text-[0.6875rem] mt-1 mb-3" style={{ color: C.sub }}>
                  เข้าระบบโดยไม่ต้องล็อกอิน ใช้ข้อมูลจำลอง ไม่แตะ backend จริง
                </p>

                <div className="grid grid-cols-2 gap-2">
                  {DEV_ROLE_OPTIONS.map(({ role, label }) => (
                    <button
                      key={role}
                      type="button"
                      onClick={() => onLoginSuccess?.(startDevSession(role))}
                      className="px-3 py-2 rounded-lg text-xs font-semibold bg-white border transition-colors hover:bg-[#FDEBDD]"
                      style={{ borderColor: "#F0B37E", color: C.orange }}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {DEV_TEST_ACCOUNT_OPTIONS.length > 0 && (
                  <>
                <p className="text-[0.6875rem] mt-3 mb-2 font-semibold" style={{ color: C.orange }}>
                  ผู้ใช้จริงตามสถานการณ์ทดสอบ V4
                </p>

                <div className="grid grid-cols-2 gap-2">
                  {DEV_TEST_ACCOUNT_OPTIONS.map(({ role, label }) => (
                    <button
                      key={role}
                      type="button"
                      onClick={() => onLoginSuccess?.(startDevSession(role))}
                      className="px-3 py-2 rounded-lg text-xs font-semibold bg-white border transition-colors hover:bg-[#FDEBDD]"
                      style={{ borderColor: "#F0B37E", color: C.orange }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                  </>
                )}
              </div>
            )}
            </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}