export const ROLE_GROUPS = Object.freeze([
  "TEACHER",
  "TA",
  "REVIEWER",
  "APPROVER",
  "ADMIN",
]);

export const MANAGED_ROLE_GROUPS = Object.freeze([...ROLE_GROUPS, "STAFF"]);

export function normalizeRequestedRoles(roles) {
  if (!Array.isArray(roles) || roles.some((role) => typeof role !== "string")) {
    return null;
  }

  const requested = new Set(roles);
  if ([...requested].some((role) => !ROLE_GROUPS.includes(role))) {
    return null;
  }

  return ROLE_GROUPS.filter((role) => requested.has(role));
}

export function rolesFromGroups(groups) {
  const roles = new Set(
    groups
      .map((group) => (group === "STAFF" ? "REVIEWER" : group))
      .filter((group) => ROLE_GROUPS.includes(group)),
  );
  return ROLE_GROUPS.filter((role) => roles.has(role));
}

export function planRoleGroupChanges(currentGroups, desiredRoles) {
  const currentRoles = new Set(rolesFromGroups(currentGroups));
  const desired = new Set(desiredRoles);

  return {
    add: desiredRoles.filter((role) => !currentRoles.has(role)),
    remove: currentGroups.filter((group) => {
      if (!MANAGED_ROLE_GROUPS.includes(group)) return false;
      if (group === "STAFF" && currentGroups.includes("REVIEWER")) return true;
      return !desired.has(group === "STAFF" ? "REVIEWER" : group);
    }),
  };
}

export function wouldRemoveLastAdmin(currentGroups, desiredRoles, adminCount) {
  return (
    currentGroups.includes("ADMIN") &&
    !desiredRoles.includes("ADMIN") &&
    adminCount <= 1
  );
}
