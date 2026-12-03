
import http from "k6/http";
import { check, sleep } from "k6";
import { Trend, Rate, Counter } from "k6/metrics";
import exec from "k6/execution";
import { SCENARIOS } from "./config.js";

const baseUrl = (__ENV.BASE_URL ?? "").replace(/\/+$/, "");
const vus = Number(__ENV.VUS ?? 5);
const iterations = 6;

const scenarioIds = ["TS-02", "TS-03", "TS-04"];

if (!baseUrl.startsWith("https://")) {
  throw new Error("Missing HTTPS BASE_URL");
}

if (__ENV.TEST_ENV_CONFIRMED !== "true") {
  throw new Error("Test environment not confirmed");
}

if (![5, 10, 20].includes(vus)) {
  throw new Error("VUS must be 5, 10 or 20");
}

if (!__ENV.TOKEN_REVIEWER || !__ENV.TOKEN_ADMIN) {
  throw new Error("Missing reviewer or admin token");
}

// Metrics
const latency = new Trend("concurrent_latency", true);
const errors = new Rate("concurrent_http_errors");
const validation = new Rate("concurrent_validation_errors");
const consistency = new Rate("concurrent_consistency_errors");
const requests = new Counter("concurrent_requests");
const postConsistency = new Rate("post_consistency_errors");

export const options = {
  scenarios: {
    concurrent_test: {
      executor: "per-vu-iterations",
      vus: vus,
      iterations: iterations,
      maxDuration: "5m",
    },
  },

  summaryTrendStats: [
    "avg", "min", "med", "max", "p(95)", "p(99)"
  ],

  thresholds: {
    concurrent_http_errors: ["rate<0.01"],
    concurrent_validation_errors: ["rate==0"],
    concurrent_consistency_errors: ["rate==0"],
    post_consistency_errors: ["rate==0"],
    concurrent_requests: [`count==${vus * iterations}`],

    "concurrent_latency{test_case:TS-02}": ["p(95)<=800"],
    "concurrent_latency{test_case:TS-03}": ["p(95)<=1000"],
    "concurrent_latency{test_case:TS-04}": ["p(95)<=1500"],
  },
};

function getResponse(id, phase) {
  const scenario = SCENARIOS[id];

  return http.get(`${baseUrl}${scenario.path}`, {
    headers: {
      Authorization: __ENV[scenario.token],
      "Content-Type": "application/json",
    },
    timeout: "35s",
    redirects: 0,
    tags: {
      test_case: id,
      phase: phase,
      name: id,
    },
  });
}

// Validate response without exposing personal data.
function getSnapshot(response, id) {
  if (response.status !== 200) return null;

  let body;

  try {
    body = response.json();
  } catch {
    return null;
  }

  if (!body || !Array.isArray(body.claims)) return null;

  const pageSize = id === "TS-04" ? 100 : 20;

  if (
    body.count !== body.claims.length ||
    !Number.isInteger(body.total) ||
    body.total < body.count ||
    body.claims.length > pageSize
  ) return null;

  if (
    id !== "TS-04" &&
    !body.claims.every(c => Number(c.status) === 1)
  ) return null;

  if (id === "TS-04" && body.claims.length === 0) {
    return null;
  }

  if (body.claims.some(c => !c.id)) return null;

  const ids = body.claims.map(c => String(c.id));

  if (new Set(ids).size !== ids.length) return null;

  const claims = body.claims.map(c => ({
    id: String(c.id),
    status: Number(c.status),
  })).sort((a, b) => a.id.localeCompare(b.id));

  return {
    count: body.count,
    total: body.total,
    claims: claims,
  };
}

function sameSnapshot(a, b) {
  if (!a || !b) return false;

  return (
    a.count === b.count &&
    a.total === b.total &&
    a.claims.length === b.claims.length &&
    a.claims.every((claim, index) =>
      claim.id === b.claims[index].id &&
      claim.status === b.claims[index].status
    )
  );
}

// Capture reference data before concurrent requests.
export function setup() {
  const snapshots = {};

  for (const id of scenarioIds) {
    const response = getResponse(id, "setup");
    const snapshot = getSnapshot(response, id);

    if (!snapshot) {
      throw new Error(
        `Setup failed: ${id}, HTTP ${response.status}`
      );
    }

    snapshots[id] = snapshot;

    console.log(
      `${id}: count=${snapshot.count}, total=${snapshot.total}`
    );
  }

  return {
    snapshots,
  };
}

// Concurrent workload
export default function (data) {
  const index = (
    exec.vu.idInTest - 1 +
    exec.vu.iterationInScenario
  ) % scenarioIds.length;

  const id = scenarioIds[index];
  const response = getResponse(id, "load");
  const snapshot = getSnapshot(response, id);

  const httpOK = response.status === 200;
  const valid = snapshot !== null;

  const sameData = valid &&
    sameSnapshot(snapshot, data.snapshots[id]);

  latency.add(response.timings.duration, {
    test_case: id,
  });

  errors.add(!httpOK);
  validation.add(!valid);
  consistency.add(!sameData);
  requests.add(1);

  check(response, {
    "HTTP 200": () => httpOK,
    "Valid response": () => valid,
    "Consistent response": () => sameData,
  });

  sleep(1);
}

// Verify reference data after the workload.
export function teardown(data) {
  for (const id of scenarioIds) {
    const response = getResponse(id, "teardown");
    const snapshot = getSnapshot(response, id);

    const sameData =
      sameSnapshot(snapshot, data.snapshots[id]);

    postConsistency.add(!sameData);

    console.log(`${id} post-test consistency: ${sameData}`);
  }
}

// Export benchmark evidence.
export function handleSummary(data) {
  const m = data.metrics;

  const getValues = name => m[name]?.values ?? {};
  const requestCount = getValues("concurrent_requests").count ?? 0;

  const result = {
    run_id: __ENV.RUN_ID ?? `concurrent-${vus}vu`,
    timestamp_utc: new Date().toISOString(),
    configured_virtual_users: vus,
    observed_max_virtual_users: getValues("vus").max ?? null,
    iterations_per_vu: iterations,
    planned_requests: vus * iterations,
    measured_requests: requestCount,
    complete: requestCount === vus * iterations,

    response_time_ms: getValues("concurrent_latency"),

    scenario_latency_ms: {
      "TS-02": getValues("concurrent_latency{test_case:TS-02}"),
      "TS-03": getValues("concurrent_latency{test_case:TS-03}"),
      "TS-04": getValues("concurrent_latency{test_case:TS-04}"),
    },

    http_error_rate_percent: requestCount
      ? getValues("concurrent_http_errors").rate * 100
      : null,

    validation_error_rate_percent: requestCount
      ? getValues("concurrent_validation_errors").rate * 100
      : null,

    consistency_error_rate_percent: requestCount
      ? getValues("concurrent_consistency_errors").rate * 100
      : null,

    post_consistency_error_rate_percent:
      getValues("post_consistency_errors").rate == null
        ? null
        : getValues("post_consistency_errors").rate * 100,

    duration_seconds: data.state.testRunDurationMs / 1000,
  };

  const output = JSON.stringify(result, null, 2);

  return {
    stdout: output + "\n",
    [`results/${result.run_id}.json`]: output,
  };
}
