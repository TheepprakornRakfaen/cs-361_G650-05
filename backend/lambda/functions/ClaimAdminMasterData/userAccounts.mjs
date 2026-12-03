import { normalizeRequestedRoles } from "./roleGroups.mjs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeNewUser(input) {
  const email = String(input?.email ?? "").trim().toLowerCase();
  const name = String(input?.name ?? "").trim();
  const roles = normalizeRequestedRoles(input?.roles);

  if (
    email.length > 254 ||
    !EMAIL_RE.test(email) ||
    name.length < 2 ||
    name.length > 100 ||
    !roles?.length
  ) {
    return null;
  }

  return { email, name, roles };
}

// user pool บังคับ given_name และ family_name (required attributes)
// ถ้าไม่ตั้งไว้ ผู้ใช้จะตั้งรหัสผ่านใหม่ครั้งแรกไม่ได้ ("given_name is missing")
// แยกจากชื่อเต็ม: คำแรก = ชื่อ, ที่เหลือ = นามสกุล (ชื่อคำเดียว นามสกุลใช้ "-")
export function nameAttributes(name) {
  const [given, ...rest] = String(name ?? "").trim().split(/\s+/);
  return [
    { Name: "name", Value: String(name).trim() },
    { Name: "given_name", Value: given || "-" },
    { Name: "family_name", Value: rest.join(" ") || "-" },
  ];
}

export function normalizeUserName(input) {
  const name = String(input ?? "").trim();
  return name.length >= 2 && name.length <= 100 ? name : null;
}
