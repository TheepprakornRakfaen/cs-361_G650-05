import test from "node:test";
import assert from "node:assert/strict";

import {
  normalizeCompTypeCreate,
  normalizeCompTypePatch,
  normalizeTermCreate,
  normalizeTermPatch,
  normalizeRules,
} from "../masterData.mjs";

test("compensation type: valid create is normalized", () => {
  assert.deepEqual(
    normalizeCompTypeCreate({ code: " ta_assist ", name: "  ค่าตอบแทน TA  ", hourly_rate: "450.555" }),
    { data: { code: "TA_ASSIST", name: "ค่าตอบแทน TA", hourly_rate: 450.56 } },
  );
});

test("compensation type: rejects bad code, empty name, negative rate", () => {
  assert.ok(normalizeCompTypeCreate({ code: "x", name: "a", hourly_rate: 1 }).error);
  assert.ok(normalizeCompTypeCreate({ code: "TA-1", name: "a", hourly_rate: 1 }).error);
  assert.ok(normalizeCompTypeCreate({ code: "TA", name: " ", hourly_rate: 1 }).error);
  assert.ok(normalizeCompTypeCreate({ code: "TA", name: "a", hourly_rate: -5 }).error);
  assert.ok(normalizeCompTypeCreate({ code: "TA", name: "a" }).error);
});

test("compensation type: patch needs at least one valid field", () => {
  assert.deepEqual(normalizeCompTypePatch({ hourly_rate: 700 }), { data: { hourly_rate: 700 } });
  assert.ok(normalizeCompTypePatch({}).error);
  assert.ok(normalizeCompTypePatch({ name: "" }).error);
});

test("term: valid create and date checks", () => {
  assert.deepEqual(
    normalizeTermCreate({ year: 2570, semester: 1, start_date: "2027-06-14", end_date: "2027-10-15" }),
    { data: { year: 2570, semester: 1, start_date: "2027-06-14", end_date: "2027-10-15" } },
  );
  assert.ok(normalizeTermCreate({ year: 2027, semester: 1, start_date: "2027-06-14", end_date: "2027-10-15" }).error);
  assert.ok(normalizeTermCreate({ year: 2570, semester: 4, start_date: "2027-06-14", end_date: "2027-10-15" }).error);
  assert.ok(normalizeTermCreate({ year: 2570, semester: 1, start_date: "2027-02-30", end_date: "2027-10-15" }).error);
  assert.ok(normalizeTermCreate({ year: 2570, semester: 1, start_date: "2027-10-15", end_date: "2027-06-14" }).error);
});

test("term: patch merges with current dates", () => {
  const current = { start_date: "2027-06-14", end_date: "2027-10-15" };
  assert.deepEqual(normalizeTermPatch({ end_date: "2027-10-30" }, current), {
    data: { start_date: "2027-06-14", end_date: "2027-10-30" },
  });
  assert.ok(normalizeTermPatch({ end_date: "2027-06-01" }, current).error);
  assert.ok(normalizeTermPatch({}, current).error);
});

test("rules: keeps known keys, validates ranges and types, drops unknown", () => {
  assert.deepEqual(
    normalizeRules({ rules: { dailyMaxHours: 10, requireEvidence: false, hacked: "x", policyNotice: "  ประกาศ  " } }),
    { data: { dailyMaxHours: 10, requireEvidence: false, policyNotice: "ประกาศ" } },
  );
  assert.ok(normalizeRules({ dailyMaxHours: 99 }).error);
  assert.ok(normalizeRules({ requireEvidence: "yes" }).error);
  assert.ok(normalizeRules({ unknown: 1 }).error);
});
