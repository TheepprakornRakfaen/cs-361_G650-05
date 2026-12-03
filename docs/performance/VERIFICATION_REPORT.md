# V6-06: Performance Benchmark & Before/After Verification

## 1. Overview

- Project: Teaching Claim System
- Issue: #87
- Branch: development
- Test date: 2026-12-03
- AWS Region: us-east-1
- Benchmark tool: k6
- Reference: Issue #82 — BASELINE_REPORT.md
- Deployment commit: UNVERIFIED
- Status: Partial performance verification

## 2. Test Configuration

The existing k6 benchmark runner from V6-01 was reused to maintain comparable test conditions.

| Parameter | TS-04 Configuration |
|---|---|
| Virtual Users | 1 |
| Warm-up Requests | 5 |
| Measured Requests | 30 |
| Think Time | 1 second |
| Expected HTTP Status | 200 |
| Target P95 | 1500 ms |

## 3. Test Execution Results

| Scenario | Description | Result |
|---|---|---|
| TS-01 | My Claims | Incomplete |
| TS-02 | Review Queue | Incomplete |
| TS-03 | Search and Filter | Incomplete |
| TS-04 | Report | PASS |
| TS-05 | Claim Submission | Skipped |
| TS-06 | Claim Review | Skipped |

TS-01 through TS-03 returned HTTP 200 but failed response validation during the initial warm-up. Subsequent attempts were reported to encounter the same issue.

Insufficient test data was reported as a possible contributing factor. The exact cause was not independently confirmed.

TS-04 completed successfully with zero HTTP errors and zero validation errors.

## 4. API Performance Comparison

Scenario: TS-04 — Report

Endpoint:

`GET /api/claims?scope=report&page=1&page_size=100`

All latency values are in milliseconds.

| Metric | Baseline | Verification | Reduction |
|---|---:|---:|---:|
| Average | 308.29 | 302.78 | 1.78% |
| P50 | 306.13 | 294.63 | 3.76% |
| P95 | 350.25 | 330.49 | 5.64% |
| P99 | 422.28 | 338.43 | 19.86% |
| Maximum | 443.18 | 340.17 | 23.24% |
| HTTP Error Rate | 0% | 0% | Unchanged |
| Validation Error Rate | 0% | 0% | Unchanged |
| Average Response Characters | 667 | 668 | Comparable |
| Measured Requests | 30 | 30 | Unchanged |

Reduction is calculated as:

(Baseline - Verification) / Baseline × 100

The verification run showed lower observed latency, especially at P99 and maximum response time.

However, these differences cannot be attributed directly to optimization because the deployed backend versions and datasets were not verified.

## 5. Lambda Metrics Comparison

| Metric | Baseline | Verification |
|---|---:|---:|
| Invocations | 482 | 497 |
| Minimum Duration | 1.69 ms | 4.8 ms |
| Dashboard Average Duration | 492 ms | 641 ms |
| Maximum Duration | 3109 ms | 3109 ms |
| Invocation Errors | 0 | 0 |
| Success Rate | 100% | 100% |
| Throttles | 0 | 0 |
| Maximum Concurrent Executions | 2 | 2 |

The displayed average Lambda duration increased by approximately 30.28%.

The monitoring windows overlap and include potentially unrelated traffic. Therefore, these values are descriptive observations rather than controlled before/after measurements.

## 6. RDS Resource Comparison

| Metric | Baseline | Verification |
|---|---|---|
| CPU Utilization | Approx. 4–14% | Approx. 3.7–13.3% |
| Database Connections | 0–8 | Approx. 0–7.6 |
| Freeable Memory | Approx. 174–235 MB | Approx. 162–207 MB |
| Disk Queue Depth | Up to 0.04 | Up to 0.04 |
| EBS Byte Balance | 99–100% | 99–100% |
| EBS IO Balance | Approx. 99% | Approx. 99% |
| EBS Throughput Exceeded | N/A | 0 |
| SQL Query Execution Time | Not collected | Not collected |

RDS values are approximate readings from monitoring screenshots.

No clear CPU or storage saturation was observed under the tested workload. Database query performance could not be evaluated directly.

## 7. Functional Verification

TS-04 achieved:

- 30/30 measured requests completed.
- HTTP error rate: 0%.
- Response validation error rate: 0%.
- P95 response time below the configured target.

Functional correctness was verified only against the implemented TS-04 response checks.

Complete system correctness and write-operation consistency were not verified.

## 8. Performance Findings

- TS-04 showed a 5.64% reduction in observed P95 latency.
- TS-04 showed a 19.86% reduction in observed P99 latency.
- No Lambda invocation errors or throttling were observed.
- No clear RDS CPU or storage saturation was observed.
- TS-01 through TS-03 could not complete validation.
- The underlying performance bottleneck remains unconfirmed.
- Optimization effectiveness cannot be conclusively established.

## 9. Limitations

- Baseline and verification deployment commits remain unverified.
- V6-03 optimization commits were merged before the baseline benchmark runner was created.
- Dataset equivalence was not established.
- Only TS-04 produced a completed comparable verification run.
- TS-05 and TS-06 were excluded.
- SQL query execution time was unavailable in both phases.
- Monitoring windows overlap and are not isolated to benchmark traffic.
- Only single-user workloads were tested.
- A single run of 30 measured requests limits statistical confidence.

## 10. Acceptance Criteria Status

| Acceptance Criterion | Status |
|---|---|
| Comparable post-optimization test | Partial — deployment unverified |
| Before/after performance metrics | Partial — TS-04 |
| Improvement and bottleneck identification | Partial |
| Functional correctness after optimization | Partial — TS-04 checks only |
| Evidence for report and presentation | Collected |

## 11. Follow-up for V7-06 — Issue #93

- Evaluate concurrent API usage.
- Measure response times and error rates under concurrent workloads.
- Monitor Lambda concurrency and RDS resource utilization.
- Document the tested concurrency levels and system limitations.
- Verify data consistency where supported by the test scope.

## 12. Conclusion

A partial performance verification was completed using the existing benchmark runner.

TS-04 showed lower observed response times while maintaining zero HTTP and validation errors.

The available evidence does not establish a causal improvement from V6 optimization or full functional correctness across all critical paths.

Issue closure is subject to team acceptance of the reduced scope and outstanding requirements.