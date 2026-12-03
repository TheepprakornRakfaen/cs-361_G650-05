
export const CONFIG = {
  warmup: Number(__ENV.WARMUP ?? 10),
  iterations: Number(__ENV.ITERATIONS ?? 100),
  thinkTime: Number(__ENV.THINK_TIME ?? 1),
  timeout: "35s",
};

export const SCENARIOS = {
  "TS-01": {
    name: "My Claims",
    method: "GET",
    path: "/api/claims?scope=mine&page=1&page_size=20",
    token: "TOKEN_CLAIMANT",
    expectedStatus: 200,
    targetP95: 500,
  },

  "TS-02": {
    name: "Review Queue",
    method: "GET",
    path: "/api/claims?scope=review&status=1&page=1&page_size=20",
    token: "TOKEN_REVIEWER",
    expectedStatus: 200,
    targetP95: 800,
  },

  "TS-03": {
    name: "Search and Filter",
    method: "GET",
    path: "/api/claims?scope=review&q=CS361&status=1&page=1&page_size=20",
    token: "TOKEN_REVIEWER",
    expectedStatus: 200,
    targetP95: 1000,
  },

  "TS-04": {
    name: "Report",
    method: "GET",
    path: "/api/claims?scope=report&page=1&page_size=100",
    token: "TOKEN_ADMIN",
    expectedStatus: 200,
    targetP95: 1500,
  },

  "TS-05": {
    name: "Claim Submission",
    method: "POST",
    path: "/api/claims",
    token: "TOKEN_CLAIMANT",
    expectedStatus: 201,
    targetP95: 1500,
  },

  "TS-06": {
    name: "Claim Review",
    method: "POST",
    path: "/api/claims/{id}/actions",
    token: "TOKEN_REVIEWER",
    expectedStatus: 200,
    targetP95: 1000,
  },
};
