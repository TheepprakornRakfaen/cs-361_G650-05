import test from "node:test";
import assert from "node:assert/strict";

import {
  ADMIN_FIELDS,
  USER_ALWAYS_FIELDS,
  USER_ONCE_FIELDS,
  disallowedFields,
  normalizeProfileFields,
  toProfile,
} from "../userProfile.mjs";

test("cleans valid values and leaves missing fields untouched", () => {
  const { values, errors } = normalizeProfileFields(
    {
      staff_id: " ab123 ",
      phone: "081-234-5678",
      bank_account_no: "123 456 7890",
      faculty: "  วิทยาศาสตร์ ",
    },
    ADMIN_FIELDS,
  );
  assert.deepEqual(errors, {});
  assert.deepEqual(values, {
    staff_id: "AB123",
    phone: "0812345678",
    bank_account_no: "1234567890",
    faculty: "วิทยาศาสตร์",
  });
});

test("empty string or null clears a field", () => {
  const { values } = normalizeProfileFields({ phone: "", student_id: null }, ADMIN_FIELDS);
  assert.deepEqual(values, { phone: null, student_id: null });
});

test("rejects malformed values", () => {
  const { errors } = normalizeProfileFields(
    { phone: "12345", bank_account_no: "12ab", staff_id: "x".repeat(21), student_id: {} },
    ADMIN_FIELDS,
  );
  assert.deepEqual(Object.keys(errors).sort(), ["bank_account_no", "phone", "staff_id", "student_id"]);
});

test("ignores fields outside the allowed list", () => {
  const { values } = normalizeProfileFields({ staff_id: "A1", phone: "0812345678" }, USER_ALWAYS_FIELDS);
  assert.deepEqual(values, { phone: "0812345678" });
});

test("lists fields a user may not change", () => {
  const allowed = [...USER_ALWAYS_FIELDS, ...USER_ONCE_FIELDS];
  assert.deepEqual(disallowedFields({ phone: "0812345678", staff_id: "A1" }, allowed), ["staff_id"]);
  assert.deepEqual(disallowedFields({ faculty: "x" }, USER_ALWAYS_FIELDS), ["faculty"]);
  assert.deepEqual(disallowedFields({ phone: "0812345678" }, USER_ALWAYS_FIELDS), []);
});

test("toProfile reports lock state", () => {
  assert.equal(toProfile(null).locked, false);
  assert.equal(toProfile({ profile_completed_at: "2026-12-03T00:00:00Z" }).locked, true);
});
