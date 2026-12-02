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

export function normalizeUserName(input) {
  const name = String(input ?? "").trim();
  return name.length >= 2 && name.length <= 100 ? name : null;
}
