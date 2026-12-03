# V7-06: Scalability & Concurrent Usage

## 1. Overview

- Project: Teaching Claim System
- Issue: #93
- Branch: development
- Test date: 2026-12-03
- AWS Region: us-east-1
- Benchmark tool: k6
- Maximum tested load: 20 Virtual Users
- Deployment commit: UNVERIFIED
- Status: Concurrent read-operation verification completed

## 2. Objective

Evaluate system behavior under concurrent API requests, measure response times and error rates, monitor AWS resource utilization, and verify read-data consistency.

The objective is to evaluate the tested concurrency levels rather than establish the maximum system capacity.

## 3. Test Scenarios

| Scenario | Description | Method | Role |
|---|---|---|---|
| TS-02 | Review Queue | GET | REVIEWER |
| TS-03 | Search and Filter | GET | REVIEWER |
| TS-04 | Report | GET | ADMIN |

All scenarios use the `/api/claims` endpoint with scenario-specific query parameters.

Write operations were excluded from the test scope.

## 4. Test Configuration

| Parameter | Value |
|---|---|
| Executor | per-vu-iterations |
| Concurrent Virtual Users | 5, 10, 20 |
| Iterations per VU | 6 |
| Think Time | 1 second |
| Expected HTTP Status | 200 |
| HTTP Error Rate Target | Below 1% |
| Validation Error Rate Target | 0% |
| Read Consistency Error Target | 0% |

Virtual users share dedicated reviewer and administrator test credentials.

Before the workload, the setup function captures reference snapshots. During and after the workload, responses are checked against the reference snapshots.

Each load level includes three setup and three teardown requests in addition to the measured workload.

## 5. Initial Test Results

The initial test completed all 210 measured requests without HTTP or response validation errors.

However, snapshot consistency checks reported the following results:

| Metric | 5 VUs | 10 VUs | 20 VUs |
|---|---:|---:|---:|
| Measured Requests | 30 | 60 | 120 |
| HTTP Error Rate | 0% | 0% | 0% |
| Validation Error Rate | 0% | 0% | 0% |
| Consistency Error Rate | 93.33% | 88.33% | 86.67% |
| Post Consistency Error Rate | 100% | 33.33% | 100% |

The initial comparison relied on JSON.stringify() equality, which can be sensitive to object property ordering.

The comparison was replaced with field-by-field equality using claim count, total, sorted claim IDs, and claim statuses.

No backend modification was required for this test-script correction.

The successful retest supports the hypothesis that the original failures were related to the comparison method. The exact cause of every original mismatch was not independently established.

## 6. Final Concurrent Test Results

All latency values are in milliseconds.

| Metric | 5 VUs | 10 VUs | 20 VUs |
|---|---:|---:|---:|
| Observed Maximum VUs | 5 | 10 | 20 |
| Planned Requests | 30 | 60 | 120 |
| Measured Requests | 30 | 60 | 120 |
| Average | 366.37 | 357.82 | 340.85 |
| Minimum | 300.13 | 296.09 | 288.42 |
| P50 | 321.76 | 321.20 | 328.12 |
| P95 | 610.94 | 456.25 | 432.62 |
| P99 | 859.27 | 972.24 | 442.57 |
| Maximum | 943.21 | 979.65 | 1109.78 |
| HTTP Error Rate | 0% | 0% | 0% |
| Validation Error Rate | 0% | 0% | 0% |
| Consistency Error Rate | 0% | 0% | 0% |
| Post Consistency Error Rate | 0% | 0% | 0% |
| Test Duration (seconds) | 12.45 | 12.21 | 12.44 |
| Result | PASS | PASS | PASS |

A total of 210 measured requests completed successfully across the three retest load levels.

## 7. Scenario-Specific Performance

P95 response times in milliseconds:

| Scenario | 5 VUs | 10 VUs | 20 VUs | Target |
|---|---:|---:|---:|---:|
| TS-02 | 610.94 | 349.09 | 376.48 | 800 |
| TS-03 | 676.65 | 400.84 | 432.62 | 1000 |
| TS-04 | 328.48 | 967.72 | 437.59 | 1500 |

All scenario-specific P95 thresholds passed.

## 8. AWS Lambda Metrics

Function: ClaimUserRequest

| Metric | Observed Value |
|---|---:|
| Total Invocations | 752 |
| Minimum Duration | 4.98 ms |
| Dashboard Average Duration | 75.26 ms |
| Maximum Duration | 1189 ms |
| Invocation Errors | 0 |
| Success Rate | 100% |
| Throttles | 0 |
| Maximum Concurrent Executions | 18 |

The monitoring dashboard covers a broader time window than the concurrent retest and may include unrelated traffic.

Lambda concurrency and k6 virtual-user counts are different measurements.

## 9. Amazon RDS Metrics

Database: cs361-claims-db

| Metric | Approximate Observed Value |
|---|---|
| CPU Utilization | 3.44–5.04% |
| Database Connections | 0–9.4 |
| DB Backends Count | 2–11.2 |
| Freeable Memory | 148.4–196.7 MB |
| Disk Queue Depth | 0.02–0.04 |
| Peak Read Latency | 2.2 ms |
| Peak Write Latency | 1.7 ms |
| CPU Surplus Credit Balance | 0 |
| CPU Surplus Credits Charged | 0 |

Values are estimated from monitoring screenshots and may represent aggregated samples.

No clear CPU or storage saturation was observed in the displayed monitoring window.

## 10. Data Consistency Verification

The corrected snapshot comparison verifies:

- Valid HTTP responses.
- Valid response structure.
- Consistent claim counts and total counts.
- Unique claim IDs within the returned page.
- Consistent claim IDs and statuses.
- Matching reference snapshots during and after testing.

All 210 measured retest requests passed the implemented consistency checks.

No read-data inconsistency was detected within the tested scope.

These checks do not establish transactional consistency or prove the absence of database corruption across the entire system.

## 11. Scalability Findings

- All three concurrency levels completed successfully.
- The maximum tested load was 20 Virtual Users.
- All measured HTTP and response validation error rates were zero.
- All scenario-specific P95 latency thresholds passed.
- No read-snapshot inconsistencies were detected in the corrected retest.
- Lambda monitoring showed up to 18 concurrent executions.
- No Lambda invocation errors or throttling were observed.
- No clear RDS CPU or storage saturation was observed.
- Maximum API latency reached approximately 1.11 seconds at 20 VUs.
- The underlying system capacity limit was not established.

## 12. Limitations

- Only read operations were tested.
- Concurrent claim submission and workflow status transitions were excluded.
- Transactional write consistency was not verified.
- Virtual users shared test accounts.
- Dataset size and deployment commit were not verified.
- Empty review and search results were permitted if structurally valid and consistent with reference snapshots.
- Data consistency checks covered returned claim IDs, counts, and statuses rather than every database field.
- Monitoring windows were not isolated to the retest traffic.
- Only one short retest was performed at each concurrency level.
- Sustained load, endurance testing, and maximum capacity were not evaluated.
- SQL query execution time was not collected.

## 13. Acceptance Criteria Status

| Acceptance Criterion | Status |
|---|---|
| Repeatable concurrent test | Completed |
| No critical failure under tested load | Passed within tested read scope |
| Response time and error rate recorded | Completed |
| No data inconsistency from concurrent usage | Passed within read-snapshot scope |
| Actual tested concurrency documented | Completed |
| Limitations documented | Completed |
| Concurrent write workflow verification | Not tested |

## 14. Evidence

- tests/performance/concurrent.js
- docs/performance/scalability-evidence/concurrent-5vu.json
- docs/performance/scalability-evidence/concurrent-10vu.json
- docs/performance/scalability-evidence/concurrent-20vu.json
- docs/performance/scalability-evidence/concurrent-5vu-retest.json
- docs/performance/scalability-evidence/concurrent-10vu-retest.json
- docs/performance/scalability-evidence/concurrent-20vu-retest.json
- AWS Lambda and RDS monitoring screenshots

## 15. Conclusion

The system successfully completed short-duration concurrent read workloads at 5, 10, and 20 Virtual Users.

All 210 measured retest requests completed without HTTP errors, response validation errors, or read-snapshot consistency errors.

The available evidence supports operation at the tested concurrency levels under the documented conditions.

Maximum system capacity, concurrent write correctness, and long-duration scalability remain unverified.

Issue closure is subject to team acceptance of the documented test scope and remaining limitations.