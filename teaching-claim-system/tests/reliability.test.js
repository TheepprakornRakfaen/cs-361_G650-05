/*
 * V7-05 — Reliability & Availability Verification (Frontend Services)
 * ทดสอบการจัดการ API error (401/403/500/502/504), network error,
 * cache recovery หลังล้มเหลว, GET deduplication, และ partial failure / retry ของหลักฐาน
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

// ตั้งค่า environment จำลองก่อนโหลด service
const dispatchedEvents = [];
globalThis.window = {
  dispatchEvent(event) {
    dispatchedEvents.push(event);
  },
};
if (typeof globalThis.CustomEvent === "undefined") {
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  };
}
if (typeof globalThis.File === "undefined") {
  globalThis.File = class File {
    constructor(parts, name, options = {}) {
      this.name = name;
      this.type = options.type || "";
      this.size = options.size ?? parts.reduce((s, p) => s + String(p).length, 0);
      this.lastModified = Date.now();
    }
  };
}

globalThis.__mockViteEnv = {
  DEV: false,
  VITE_API_URL: "https://api.example.test/v2",
};
globalThis.__mockAuthToken = "mock-jwt-token";
globalThis.__mockAuthError = null;

register("./helpers/vite-service-loader.mjs", import.meta.url);

const api = await import("../src/services/api.js");
const evidence = await import("../src/services/evidence.js");

function jsonResponse(status, body) {
  return new Response(body === null ? "" : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function resetMocks() {
  dispatchedEvents.length = 0;
  globalThis.__mockAuthToken = "mock-jwt-token";
  globalThis.__mockAuthError = null;
  api.clearApiCache();
}

test("ไม่มี token (session หาย) → แจ้ง AUTH_EXPIRED และโยน error โดยไม่ยิง API", async () => {
  resetMocks();
  globalThis.__mockAuthToken = "";
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return jsonResponse(200, {});
  };

  await assert.rejects(() => api.getClaims("mine"), /NO_AUTH_TOKEN/);
  assert.equal(fetchCalled, false);
  assert.equal(dispatchedEvents.length, 1);
  assert.equal(dispatchedEvents[0].type, api.AUTH_EXPIRED_EVENT);
});

test("HTTP 401 → แจ้ง AUTH_EXPIRED และโยน error พร้อม status 401", async () => {
  resetMocks();
  globalThis.fetch = async () => jsonResponse(401, { message: "Unauthorized" });

  await assert.rejects(
    () => api.createClaim({ status: 1 }),
    (err) => err.status === 401 && err.message === "Unauthorized",
  );
  assert.equal(dispatchedEvents.length, 1);
  assert.equal(dispatchedEvents[0].type, api.AUTH_EXPIRED_EVENT);
});

test("HTTP 403 → ไม่เตะออกจากระบบ และโยนข้อความสิทธิ์ภาษาไทย", async () => {
  resetMocks();
  globalThis.fetch = async () => jsonResponse(403, {});

  await assert.rejects(
    () => api.submitClaimAction("claim-1", "APPROVE"),
    (err) =>
      err.status === 403 && err.message === "คุณไม่มีสิทธิ์ดำเนินการนี้",
  );
  assert.equal(dispatchedEvents.length, 0);
});

test("HTTP 500 / 502 / 504 (Lambda/RDS/API Gateway ล่มหรือ timeout) → โยน error ไม่คืนค่าสำเร็จ", async () => {
  resetMocks();

  for (const status of [500, 502, 504]) {
    globalThis.fetch = async () =>
      jsonResponse(status, { message: `Server failure ${status}` });

    await assert.rejects(
      () => api.createClaim({ status: 1 }),
      (err) => err.status === status && err.message === `Server failure ${status}`,
    );
  }
});

test("Network failure และ lookupCache recovery → ไม่เก็บ error ลง cache และลองใหม่ได้", async () => {
  resetMocks();
  let calls = 0;

  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      throw new TypeError("Failed to fetch");
    }
    return jsonResponse(200, { terms: [{ id: 1, label: "1/2569" }] });
  };

  await assert.rejects(() => api.getTerms(), /Failed to fetch/);
  const recovered = await api.getTerms();
  assert.deepEqual(recovered, { terms: [{ id: 1, label: "1/2569" }] });
  assert.equal(calls, 2);

  // ครั้งที่ 3 ใช้ cache ที่สำเร็จแล้ว
  const cached = await api.getTerms();
  assert.deepEqual(cached, { terms: [{ id: 1, label: "1/2569" }] });
  assert.equal(calls, 2);
});

test("GET พร้อมกันหลายครั้งใช้ request เดียวกัน และลองใหม่ได้หลังพัง", async () => {
  resetMocks();
  let calls = 0;

  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return jsonResponse(503, { message: "Service Unavailable" });
    }
    return jsonResponse(200, { claims: [{ id: "c1" }] });
  };

  const [r1, r2] = await Promise.allSettled([
    api.getClaims("mine"),
    api.getClaims("mine"),
  ]);
  assert.equal(calls, 1);
  assert.equal(r1.status, "rejected");
  assert.equal(r2.status, "rejected");

  const retry = await api.getClaims("mine");
  assert.equal(calls, 2);
  assert.deepEqual(retry, { claims: [{ id: "c1" }] });
});

test("อัปโหลดหลักฐานบางไฟล์พลาด → เก็บไฟล์ที่สำเร็จ และ retry เฉพาะขั้น register โดยไม่อัปโหลด S3 ซ้ำ", async () => {
  resetMocks();
  const calls = { presign: 0, s3Put: 0, register: 0 };
  let failRegisterOnce = true;

  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes("/evidence/upload-url")) {
      calls.presign += 1;
      const body = JSON.parse(opts.body);
      return jsonResponse(200, {
        files: body.files.map((f, idx) => ({
          evidenceId: `ev-${idx + 1}`,
          claimId: "claim-1",
          objectKey: `sub/claim-1/ev-${idx + 1}.pdf`,
          uploadUrl: `https://s3.example.test/put-${idx + 1}`,
        })),
      });
    }

    if (String(url).startsWith("https://s3.example.test/")) {
      calls.s3Put += 1;
      if (String(url).endsWith("put-2")) {
        return new Response("S3 Error", { status: 500 });
      }
      return new Response("", { status: 200, headers: { ETag: '"etag-1"' } });
    }

    if (String(url).includes("/evidence")) {
      calls.register += 1;
      if (failRegisterOnce) {
        failRegisterOnce = false;
        return jsonResponse(500, { message: "DB connection failed" });
      }
      const body = JSON.parse(opts.body);
      return jsonResponse(200, {
        results: body.files.map((f) => ({ ok: true, evidence: f })),
      });
    }

    throw new Error(`Unexpected URL: ${url}`);
  };

  const file1 = new File(["pdf1"], "doc1.pdf", { type: "application/pdf" });
  const file2 = new File(["pdf2"], "doc2.pdf", { type: "application/pdf" });

  // รอบแรก: file2 พังที่ S3, file1 ขึ้น S3 แล้วแต่ register พังที่ DB
  const firstRun = await evidence.uploadAndRegisterEvidence("claim-1", [
    { file: file1, category: "signed_form" },
    { file: file2, category: "supporting" },
  ]);

  assert.equal(firstRun.registered.length, 0);
  assert.equal(firstRun.failed.length, 2);

  const failed1 = firstRun.failed.find((f) => f.fileName === "doc1.pdf");
  const failed2 = firstRun.failed.find((f) => f.fileName === "doc2.pdf");
  assert.equal(failed1.stage, "register");
  assert.ok(failed1.uploaded, "ต้องเก็บ metadata ที่ขึ้น S3 แล้วไว้ retry");
  assert.equal(failed2.stage, "upload");
  assert.equal(failed2.uploaded, null);

  // รอบ retry เฉพาะ failed1: ต้องไม่เรียก presign หรือ S3 PUT ซ้ำ
  const prevPresign = calls.presign;
  const prevS3Put = calls.s3Put;
  const retryRun = await evidence.uploadAndRegisterEvidence("claim-1", [failed1]);

  assert.equal(calls.presign, prevPresign, "ห้ามขอ presign ซ้ำเมื่อขึ้น S3 แล้ว");
  assert.equal(calls.s3Put, prevS3Put, "ห้ามอัปโหลด S3 ซ้ำเมื่อขึ้น S3 แล้ว");
  assert.equal(calls.register, 2);
  assert.equal(retryRun.registered.length, 1);
  assert.equal(retryRun.failed.length, 0);
});

test("ไฟล์ขนาดเกิน 10 MB หรือชนิดไม่รองรับ → ปฏิเสธฝั่งหน้าเว็บก่อนยิง API", async () => {
  resetMocks();
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return jsonResponse(200, {});
  };

  const oversized = new File(
    [new Uint8Array(11 * 1024 * 1024)],
    "big.pdf",
    { type: "application/pdf" },
  );
  const badType = new File(["mz"], "virus.exe", {
    type: "application/x-msdownload",
  });

  const res = await evidence.uploadAndRegisterEvidence("claim-1", [oversized, badType]);
  assert.equal(fetchCalled, false);
  assert.equal(res.registered.length, 0);
  assert.equal(res.failed.length, 2);
  assert.match(res.failed[0].message, /10 MB/);
  assert.match(res.failed[1].message, /PDF, JPG/);
});

test("createAdminPeriod / updateAdminPeriod / deleteAdminPeriod ส่งคำขอและโยน error 409 เมื่อซ้ำ", async () => {
  resetMocks();
  const requests = [];
  globalThis.fetch = async (url, opts = {}) => {
    requests.push({ url: String(url), method: opts.method, body: opts.body });
    if (opts.method === "POST") {
      return jsonResponse(409, { message: "ภาคการศึกษานี้มีรอบของเดือนนี้อยู่แล้ว" });
    }
    return jsonResponse(200, { ok: true });
  };

  await assert.rejects(
    () =>
      api.createAdminPeriod({
        term_id: 3,
        month: 12,
        open_at: "2026-12-01T00:00:00.000Z",
        close_at: "2026-12-15T00:00:00.000Z",
        status: 1,
      }),
    (err) => err.status === 409 && /รอบของเดือนนี้อยู่แล้ว/.test(err.message),
  );

  await api.updateAdminPeriod(10, { status: 0 });
  await api.deleteAdminPeriod(10);

  assert.equal(requests.length, 3);
  assert.equal(requests[0].method, "POST");
  assert.match(requests[0].url, /\/api\/admin\/periods$/);
  assert.equal(requests[1].method, "PATCH");
  assert.match(requests[1].url, /\/api\/admin\/periods\/10$/);
  assert.equal(requests[2].method, "DELETE");
  assert.match(requests[2].url, /\/api\/admin\/periods\/10$/);
});
