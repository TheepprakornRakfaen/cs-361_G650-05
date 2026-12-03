# V6-01: Critical Path & Performance Baseline

## 1. Overview

- Project: Teaching Claim System
- Issue: #82
- Branch: development
- Test date: 2026-12-03
- Region: us-east-1
- Benchmark tool: k6
- Deployment commit: UNVERIFIED
- Dataset size and distribution: UNVERIFIED
- Status: Partial baseline collected with documented limitations

## 2. Critical Path

Client -> API Gateway -> Cognito Authorizer
-> ClaimUserRequest Lambda -> PostgreSQL RDS

Selected critical API:

GET /api/claims

The selected API supports claim listing, review queues,
search/filter, and reporting.

## 3. Test Scope

| Scenario | Description | Scope |
|---|---|---|
| TS-01 | My Claims | Executed |
| TS-02 | Review Queue | Executed |
| TS-03 | Search and Filter | Executed |
| TS-04 | Report | Executed |
| TS-05 | Claim Submission | Skipped |
| TS-06 | Claim Review | Skipped |

Write operations were excluded to reduce fixture
preparation and avoid unintended database changes.

## 4. Benchmark Configuration

| Parameter | TS-01 | TS-02 to TS-04 |
|---|---:|---:|
| Virtual Users | 1 | 1 |
| Planned Warm-up Requests | 10 | 5 |
| Planned Measured Requests per Run | 100 | 30 |
| Attempted Runs per Scenario | 3 | 1 |
| Think Time (seconds) | 1 | 1 |

Warm-up requests are excluded from custom latency metrics.
The configuration follows the reduced benchmark scope.

## 5. API Benchmark Results

All latency values are in milliseconds.
Incomplete runs are retained as evidence.
No-measurement results are reported as N/A.

| Run | Requests | Average | P50 | P95 | P99 | HTTP Error | Validation Error | Result |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| baseline-TS-01-run-01 | 100/100 | 328.51 | 330.72 | 345.10 | 399.10 | 0.00% | 0.00% | PASS |
| baseline-TS-01-run-02 | 100/100 | 335.10 | 324.61 | 369.44 | 542.30 | 0.00% | 13.00% | FAIL |
| baseline-TS-01-run-03 | 0/100 | N/A | N/A | N/A | N/A | N/A | N/A | INCOMPLETE |
| baseline-TS-02-run-01 | 30/30 | 331.02 | 337.86 | 350.55 | 359.15 | 0.00% | 0.00% | PASS |
| baseline-TS-03-run-01 | 30/30 | 290.52 | 280.18 | 307.71 | 383.86 | 0.00% | 0.00% | PASS |
| baseline-TS-04-run-01 | 30/30 | 308.29 | 306.13 | 350.25 | 422.28 | 0.00% | 0.00% | PASS |

## 6. Lambda Metrics

Source: AWS Lambda Monitoring screenshot.

| Metric | Observed Value |
|---|---:|
| Invocations | 482 |
| Minimum Duration | 1.69 ms |
| Dashboard Average Duration | 492 ms |
| Maximum Duration | 3109 ms |
| Invocation Errors | 0 |
| Success Rate | 100% |
| Throttles | 0 |
| Maximum Concurrent Executions | 2 |

These metrics cover a wider monitoring window
and may include unrelated requests.

Lambda invocation success does not guarantee
HTTP or application-level correctness.

## 7. RDS Metrics

Database: cs361-claims-db

Source: AWS RDS and CloudWatch monitoring screenshots.

| Metric | Approximate Observed Value |
|---|---|
| CPU Utilization | 4-14% |
| Database Connections | 0-8 |
| Freeable Memory | 174-235 MB |
| Disk Queue Depth | Up to 0.04 |
| EBS Byte Balance | 99-100% |
| EBS IO Balance | Approximately 99% |
| Peak Read Latency | Approximately 10 ms |
| Peak Write Latency | Approximately 4.6 ms |
| Peak Write IOPS | Approximately 10.6 |
| Peak Write Throughput | Approximately 1.13 MB/s |
| SQL Query Execution Time | Not collected |

RDS values are estimates from monitoring graphs,
not exported raw metric samples.

## 8. Observed Performance Issues

TS-01 Run 01 completed 100 measured requests
with zero HTTP and validation errors.

TS-01 Run 02 completed 100 measured requests
with a 13% validation error rate despite
a 0% HTTP error rate.

Maximum API latency increased from 439.59 ms
in Run 01 to 1476.78 ms in Run 02.

TS-01 Run 03 recorded zero measured requests
and did not complete.

The Lambda dashboard recorded a maximum
execution duration of 3109 ms.

No clear CPU or storage saturation was observed
under the tested workload.

The measured issues are intermittent latency
and inconsistent response validation.

The underlying performance bottleneck and root
cause have not been conclusively identified.

## 9. Limitations

- SQL query execution time was not collected.
- Slow SQL Queries requires Database Insights Advanced.
- DB Load Analysis did not return usable information.
- TS-05 and TS-06 were not executed.
- Deployment commit and dataset remain unverified.
- The development branch already contains some
  performance optimizations.
- This is not a verified pre-optimization baseline.
- Monitoring windows may include other traffic.
- Only single-user workloads were tested.
- TS-01 showed intermittent validation failures.
- Response validation does not cover all functional rules.
- The reduced repetition count limits reproducibility.

## 10. Follow-up for Issue #87

- Repeat TS-01 through TS-04 with comparable settings.
- Use equivalent datasets and verified deployment versions.
- Compare average latency, P50, P95, P99 and error rates.
- Retain failed and incomplete test results.
- Investigate TS-01 validation failures.
- Collect SQL query execution time if tooling permits.
- Avoid claiming optimization gains without comparable data.

## 11. Acceptance Criteria Status

| Requirement | Status |
|---|---|
| Critical paths identified | Completed |
| Repeatable test scenarios | Completed |
| API response time baseline | Collected |
| Lambda execution metrics | Collected |
| Database query execution time | Not completed |
| Confirmed performance bottleneck | Not completed |
| Baseline documented for Issue #87 | Completed |

## 12. Conclusion

A partial read-operation performance baseline
has been collected and documented.

The report identifies measured performance symptoms,
but does not establish a confirmed root cause.

Closing Issue #82 requires team acceptance
of the documented outstanding requirements.
