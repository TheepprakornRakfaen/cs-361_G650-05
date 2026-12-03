
import http from "k6/http";
import { check, sleep } from "k6";
import { Trend, Rate, Counter } from "k6/metrics";
import exec from "k6/execution";
import { CONFIG, SCENARIOS } from "./config.js";

// ======================================================
// Configuration
// ======================================================

const scenarioId = __ENV.SCENARIO ?? "TS-01";
const scenario = SCENARIOS[scenarioId];

if (!scenario) {
  throw new Error(`Unknown scenario: ${scenarioId}`);
}

const baseUrl = (__ENV.BASE_URL ?? "").replace(/\/+$/, "");
const token = __ENV[scenario.token];

if (!baseUrl.startsWith("https://")) {
  throw new Error("A valid HTTPS test BASE_URL is required");
}

if (__ENV.TEST_ENV_CONFIRMED !== "true") {
  throw new Error("Confirm the isolated test environment first");
}

if (!token) {
  throw new Error(`Missing token: ${scenario.token}`);
}

if (
  !Number.isInteger(CONFIG.warmup) ||
  CONFIG.warmup < 0 ||
  !Number.isInteger(CONFIG.iterations) ||
  CONFIG.iterations < 1 ||
  !Number.isFinite(CONFIG.thinkTime) ||
  CONFIG.thinkTime < 0
) {
  throw new Error("Invalid benchmark configuration");
}

const totalIterations =
  CONFIG.warmup + CONFIG.iterations;

const isWrite = scenario.method !== "GET";

if (isWrite && __ENV.ALLOW_WRITES !== "true") {
  throw new Error("Write operations are disabled");
}

// ======================================================
// Write Fixtures
// ======================================================

const fixtures = isWrite
  ? JSON.parse(open("./fixtures.local.json"))
  : {};

const writeData = fixtures[scenarioId] ?? [];

if (isWrite && writeData.length < totalIterations) {
  throw new Error(
    `At least ${totalIterations} independent fixtures required`
  );
}

if (
  scenarioId === "TS-06" &&
  new Set(writeData.map((item) => item.claimId)).size
    !== writeData.length
) {
  throw new Error("Duplicate claim IDs in review fixtures");
}

// ======================================================
// Measured Metrics (excluding warm-up)
// ======================================================

const apiDuration = new Trend(
  "benchmark_response_time", true
);

const apiErrors = new Rate(
  "benchmark_http_error_rate"
);

const validationErrors = new Rate(
  "benchmark_validation_error_rate"
);

const measuredRequests = new Counter(
  "benchmark_requests"
);

const responseLength = new Trend(
  "benchmark_response_chars"
);

// ======================================================
// k6 Options
// ======================================================

export const options = {
  scenarios: {
    baseline: {
      executor: "per-vu-iterations",
      vus: 1,
      iterations: totalIterations,
      maxDuration: "2h",
    },
  },

  summaryTrendStats: [
    "avg",
    "min",
    "med",
    "max",
    "p(95)",
    "p(99)",
  ],

  thresholds: {
    benchmark_response_time: [
      `p(95)<=${scenario.targetP95}`,
    ],
    benchmark_http_error_rate: ["rate<0.01"],
    benchmark_validation_error_rate: ["rate==0"],
    benchmark_requests: [
      `count==${CONFIG.iterations}`,
    ],
  },
};

// ======================================================
// Response Validation
// ======================================================

function validateResponse(response, fixture) {
  if (response.status !== scenario.expectedStatus) {
    return false;
  }

  let body;

  try {
    body = response.json();
  } catch {
    return false;
  }

  if (!body || typeof body !== "object") {
    return false;
  }

  if (scenario.method === "GET") {
    if (!Array.isArray(body.claims)) {
      return false;
    }

    const pageSize = scenarioId === "TS-04" ? 100 : 20;

    const paginationValid =
      body.count === body.claims.length &&
      Number.isInteger(body.total) &&
      body.total >= body.count &&
      body.claims.length <= pageSize;

    if (!paginationValid) {
      return false;
    }

    if (scenarioId === "TS-02" ||
        scenarioId === "TS-03") {
      return body.claims.length > 0 &&
        body.claims.every(
          (claim) => Number(claim.status) === 1
        );
    }

    return body.claims.length > 0;
  }

  if (scenarioId === "TS-05") {
    return Boolean(body.id) &&
      Number(body.status) === 1;
  }

  if (scenarioId === "TS-06") {
    return body.claim?.id === fixture.claimId &&
      Number(body.claim?.status) === 2;
  }


  if (scenarioId === "TS-05" && responseOK) {
    console.log(
      "[CREATED_CLAIM] " + JSON.stringify({
        claimId: response.json().id,
        iteration: iteration,
        phase: isWarmup ? "warmup" : "measured"
      })
    );
  }

  return false;
}

// ======================================================
// Benchmark Execution
// ======================================================

export default function () {
  const iteration = exec.scenario.iterationInTest;
  const isWarmup = iteration < CONFIG.warmup;

  let path = scenario.path;
  let body = null;
  const fixture = isWrite ? writeData[iteration] : null;

  if (scenarioId === "TS-05") {
    body = JSON.stringify({
      ...fixture,
      status: 1,
    });
  }

  if (scenarioId === "TS-06") {
    path = path.replace(
      "{id}",
      encodeURIComponent(fixture.claimId)
    );

    body = JSON.stringify({
      action: "REVIEW_PASS",
    });
  }

  const response = http.request(
    scenario.method,
    `${baseUrl}${path}`,
    body,
    {
      headers: {
        Authorization: token,
        "Content-Type": "application/json",
      },
      timeout: CONFIG.timeout,
      redirects: 0,
      tags: {
        test_case: scenarioId,
        phase: isWarmup ? "warmup" : "measured",
        name: scenario.path,
      },
    }
  );

  const httpOK =
    response.status === scenario.expectedStatus;

  const responseOK =
    validateResponse(response, fixture);

  check(response, {
    "expected HTTP status": () => httpOK,
    "valid response": () => responseOK,
  });

  // Do not continue if the test setup is invalid.
  if (
    response.status === 401 ||
    response.status === 403 ||
    (isWarmup && !responseOK)
  ) {
    exec.test.abort(
      `Test setup failed: ${scenarioId}, HTTP ${response.status}`
    );
  }

  // Record only measured requests.
  if (!isWarmup) {
    apiDuration.add(response.timings.duration);
    apiErrors.add(!httpOK);
    validationErrors.add(!responseOK);
    measuredRequests.add(1);

    if (typeof response.body === "string") {
      responseLength.add(response.body.length);
    }
  }

  sleep(CONFIG.thinkTime);
}

// ======================================================
// JSON Report
// ======================================================

export function handleSummary(data) {
  const metrics = data.metrics;
  const timing =
    metrics.benchmark_response_time?.values ?? {};

  const requests =
    metrics.benchmark_requests?.values?.count ?? 0;

  const result = {
    scenario: scenarioId,
    name: scenario.name,
    run_id: __ENV.RUN_ID ?? "manual",
    timestamp_utc: new Date().toISOString(),
    baseline_commit: __ENV.BASELINE_COMMIT ?? "UNVERIFIED",
    virtual_users: 1,

    warmup_requests: CONFIG.warmup,
    planned_requests: CONFIG.iterations,
    measured_requests: requests,
    complete: requests === CONFIG.iterations,

    think_time_seconds: CONFIG.thinkTime,

    response_time_ms: {
      average: timing.avg ?? null,
      min: timing.min ?? null,
      p50: timing.med ?? null,
      p95: timing["p(95)"] ?? null,
      p99: timing["p(99)"] ?? null,
      max: timing.max ?? null,
    },

    http_error_rate_percent:
      requests > 0
        ? metrics.benchmark_http_error_rate.values.rate * 100
        : null,

    validation_error_rate_percent:
      requests > 0
        ? metrics.benchmark_validation_error_rate.values.rate * 100
        : null,

    average_response_chars:
      metrics.benchmark_response_chars?.values?.avg ?? null,

    target_p95_ms: scenario.targetP95,
  };

  const output = JSON.stringify(result, null, 2);

  const outputFile =
    __ENV.RESULT_FILE ?? `results/${scenarioId}.json`;

  return {
    stdout: `${output}\n`,
    [outputFile]: output,
  };
}
