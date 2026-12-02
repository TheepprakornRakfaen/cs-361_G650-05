import assert from "node:assert/strict";
import test from "node:test";
import {
  createSearchIndex,
  matchesSearch,
  normalizeSearchQuery,
} from "../src/utils/searchIndex.js";

test("matches any indexed field case-insensitively without cross-field matches", () => {
  const claims = [
    { id: "A-10", code: "CLM-010", courseCode: "CS361" },
    { id: "B-20", code: "CLM-020", courseCode: "CS101" },
  ];
  const index = createSearchIndex(claims, ["id", "code", "courseCode"]);

  assert.equal(matchesSearch(index, "A-10", normalizeSearchQuery(" CS361 ")), true);
  assert.equal(matchesSearch(index, "B-20", normalizeSearchQuery("clm-020")), true);
  assert.equal(
    matchesSearch(index, "A-10", normalizeSearchQuery("clm-010 cs361")),
    false,
  );
  assert.equal(matchesSearch(index, "B-20", ""), true);
  assert.equal(matchesSearch(index, "missing", "CS361"), false);
});
