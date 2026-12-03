import test from "node:test";
import assert from "node:assert/strict";

import { normalizePeriodCreate, normalizePeriodPatch } from "../periods.mjs";

test("normalizes valid period create payload", () => {
  const res = normalizePeriodCreate({
    term_id: 3,
    month: 12,
    open_at: "2026-12-01T00:00:00.000Z",
    close_at: "2026-12-15T16:59:00.000Z",
    status: 1,
  });
  assert.deepEqual(res, {
    data: {
      term_id: 3,
      month: 12,
      open_at: "2026-12-01T00:00:00.000Z",
      close_at: "2026-12-15T16:59:00.000Z",
      status: 1,
      section_ids: [],
    },
  });
});

test("accepts section_ids on create and de-duplicates them", () => {
  const res = normalizePeriodCreate({
    term_id: 3,
    month: 12,
    open_at: "2026-12-01T00:00:00.000Z",
    close_at: "2026-12-15T16:59:00.000Z",
    section_ids: [5, "7", 5],
  });
  assert.deepEqual(res.data.section_ids, [5, 7]);
});

test("rejects invalid section_ids", () => {
  const base = {
    term_id: 3,
    month: 12,
    open_at: "2026-12-01T00:00:00.000Z",
    close_at: "2026-12-15T16:59:00.000Z",
  };
  assert.ok(normalizePeriodCreate({ ...base, section_ids: "1" }).error);
  assert.ok(normalizePeriodCreate({ ...base, section_ids: [1, "x"] }).error);
  assert.ok(normalizePeriodCreate({ ...base, section_ids: [0] }).error);
});

test("PATCH with only section_ids is valid and keeps current dates", () => {
  const res = normalizePeriodPatch(
    { section_ids: [1, 2] },
    {
      open_at: "2026-12-01T00:00:00.000Z",
      close_at: "2026-12-15T00:00:00.000Z",
      status: 1,
    },
  );
  assert.deepEqual(res.data.section_ids, [1, 2]);
  assert.equal(res.data.status, 1);
});

test("rejects invalid month or open_at >= close_at", () => {
  assert.match(
    normalizePeriodCreate({
      term_id: 3,
      month: 13,
      open_at: "2026-12-01T00:00:00Z",
      close_at: "2026-12-15T00:00:00Z",
    }).error,
    /เดือน/,
  );

  assert.match(
    normalizePeriodCreate({
      term_id: 3,
      month: 12,
      open_at: "2026-12-15T00:00:00Z",
      close_at: "2026-12-01T00:00:00Z",
    }).error,
    /ปิดรับต้องอยู่หลัง/,
  );
});

test("supports partial PATCH updates and validates merged range", () => {
  const current = {
    open_at: new Date("2026-12-01T00:00:00Z"),
    close_at: new Date("2026-12-15T00:00:00Z"),
    status: 1,
  };

  assert.deepEqual(normalizePeriodPatch({ status: 0 }, current), {
    data: {
      open_at: "2026-12-01T00:00:00.000Z",
      close_at: "2026-12-15T00:00:00.000Z",
      status: 0,
    },
  });

  assert.match(
    normalizePeriodPatch({ close_at: "2026-11-30T00:00:00Z" }, current).error,
    /ปิดรับต้องอยู่หลัง/,
  );
});
