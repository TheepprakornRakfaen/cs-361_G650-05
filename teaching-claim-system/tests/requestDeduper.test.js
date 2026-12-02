import assert from "node:assert/strict";
import test from "node:test";
import { dedupeInFlightRequest } from "../src/utils/requestDeduper.js";

test("shares an in-flight request but does not cache its result", async () => {
  let calls = 0;
  let resolveRequest;
  const request = () => {
    calls += 1;
    return new Promise((resolve) => {
      resolveRequest = resolve;
    });
  };

  const first = dedupeInFlightRequest("claims:user-a", request);
  const second = dedupeInFlightRequest("claims:user-a", request);

  assert.strictEqual(first, second);
  await Promise.resolve();
  assert.equal(calls, 1);

  resolveRequest({ claims: [] });
  assert.deepEqual(await Promise.all([first, second]), [
    { claims: [] },
    { claims: [] },
  ]);

  await dedupeInFlightRequest("claims:user-a", async () => {
    calls += 1;
    return { claims: ["fresh"] };
  });
  assert.equal(calls, 2);
});

test("allows a failed request to be retried", async () => {
  let calls = 0;

  await assert.rejects(
    dedupeInFlightRequest("claims:retry", async () => {
      calls += 1;
      throw new Error("temporary failure");
    }),
    /temporary failure/,
  );

  assert.deepEqual(
    await dedupeInFlightRequest("claims:retry", async () => {
      calls += 1;
      return "recovered";
    }),
    "recovered",
  );
  assert.equal(calls, 2);
});
