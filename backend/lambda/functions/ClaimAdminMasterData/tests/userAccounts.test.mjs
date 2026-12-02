import test from "node:test";
import assert from "node:assert/strict";

import { normalizeNewUser, normalizeUserName } from "../userAccounts.mjs";

test("normalizes valid account details and requires at least one role", () => {
  assert.deepEqual(
    normalizeNewUser({
      email: "  User@Example.com ",
      name: "  Sam User  ",
      roles: ["TEACHER"],
    }),
    { email: "user@example.com", name: "Sam User", roles: ["TEACHER"] },
  );
  assert.equal(
    normalizeNewUser({ email: "user@example.com", name: "Sam User", roles: [] }),
    null,
  );
});

test("rejects malformed email and out-of-range names", () => {
  assert.equal(
    normalizeNewUser({ email: "not-an-email", name: "Sam User", roles: ["TA"] }),
    null,
  );
  assert.equal(normalizeUserName(" "), null);
  assert.equal(normalizeUserName("x".repeat(101)), null);
});
