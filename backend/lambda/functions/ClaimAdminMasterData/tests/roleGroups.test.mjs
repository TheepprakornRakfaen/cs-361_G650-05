import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeRequestedRoles,
  planRoleGroupChanges,
  rolesFromGroups,
  wouldRemoveLastAdmin,
} from "../roleGroups.mjs";

test("validates and orders requested Cognito roles", () => {
  assert.deepEqual(normalizeRequestedRoles(["ADMIN", "TA", "ADMIN"]), [
    "TA",
    "ADMIN",
  ]);
  assert.deepEqual(normalizeRequestedRoles([]), []);
  assert.equal(normalizeRequestedRoles(["ADMIN", "UNKNOWN"]), null);
  assert.equal(normalizeRequestedRoles("ADMIN"), null);
});

test("preserves unrelated Cognito groups and recognizes legacy STAFF reviewers", () => {
  assert.deepEqual(rolesFromGroups(["STAFF", "CUSTOM"]), ["REVIEWER"]);
  assert.deepEqual(
    planRoleGroupChanges(
      ["STAFF", "TEACHER", "CUSTOM"],
      ["REVIEWER", "ADMIN"],
    ),
    { add: ["ADMIN"], remove: ["TEACHER"] },
  );
});

test("prevents removing the only ADMIN group member", () => {
  assert.equal(wouldRemoveLastAdmin(["ADMIN"], [], 1), true);
  assert.equal(wouldRemoveLastAdmin(["ADMIN"], [], 2), false);
  assert.equal(wouldRemoveLastAdmin(["TEACHER"], [], 0), false);
});
