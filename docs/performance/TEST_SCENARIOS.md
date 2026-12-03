# Performance Test Scenarios

## Project Information

- Project: CS361 Teaching Claim System
- Issue: #82 — Critical Path & Performance Baseline
- Working Branch: development
- Related Issues: #87, #93
- Testing Tool: k6
- Test Environment: Isolated AWS Test Environment
- Baseline Commit: Pending verification

## 1. Objectives

- Establish a measurable performance baseline.
- Identify performance bottlenecks using actual measurements.
- Create repeatable test scenarios.
- Support before/after performance comparison in Issue #87.
- Reuse scenarios for concurrent testing in Issue #93.

## 2. Test Configuration

| Configuration | Value |
|---|---|
| Virtual Users | 1 |
| Warm-up Requests | 10 per scenario per run |
| Measured Requests | 100 per scenario per run |
| Repetitions | 3 |
| Think Time | 1 second |
| Authentication | Cognito JWT |
| Dataset | Medium (proposed) |
| Environment | Test only |

Warm-up measurements must be separated from measured benchmark results.

## 3. Proposed Test Dataset

| Entity | Small | Medium |
|---|---:|---:|
| Users | 50 | 200 |
| Academic Terms | 4 | 4 |
| Courses | 20 | 50 |
| Sections | 40 | 100 |
| Claims | 500 | 5000 |
| Claim Dates | 1500 | 15000 |
| Audit Logs | 1500 | 15000 |

Actual dataset counts must be recorded before benchmark execution.

## 4. Test Scenarios

| ID | Scenario | Method | Endpoint | Role | Expected HTTP |
|---|---|---|---|---|---|
| TS-01 | My Claims | GET | /api/claims?scope=mine&page=1&page_size=20 | TEACHER/TA | 200 |
| TS-02 | Review Queue | GET | /api/claims?scope=review&status=1&page=1&page_size=20 | REVIEWER | 200 |
| TS-03 | Search & Filter | GET | /api/claims?scope=review&q=CS361&status=1&page=1&page_size=20 | REVIEWER | 200 |
| TS-04 | Report | GET | /api/claims?scope=report&page=1&page_size=100 | ADMIN | 200 |
| TS-05 | Claim Submission | POST | /api/claims | TEACHER/TA | 201 |
| TS-06 | Claim Review | POST | /api/claims/{id}/actions | REVIEWER | 200 |

## 5. Performance Metrics

### API Metrics

- Average Response Time
- P50 Response Time
- P95 Response Time
- P99 Response Time
- Throughput
- HTTP Error Rate
- Response Payload Size

### Database Metrics

- Query Planning Time
- Query Execution Time
- Rows Scanned
- CPU Utilization
- Database Connections

### Lambda Metrics

- Duration
- Init Duration
- Billed Duration
- Maximum Memory Used
- Invocations
- Errors
- Throttles

## 6. Proposed Performance Targets

| Scenario | P95 Target | Error Rate |
|---|---:|---:|
| TS-01 | 500 ms | < 1% |
| TS-02 | 800 ms | < 1% |
| TS-03 | 1000 ms | < 1% |
| TS-04 | 1500 ms | < 1% |
| TS-05 | 1500 ms | < 1% |
| TS-06 | 1000 ms | < 1% |

These targets are proposed engineering goals, not measured baseline values or official acceptance thresholds.

A baseline exceeding a target must still be recorded accurately.

## 7. Functional Verification

- TS-01 returns only authorized claim records.
- TS-02 returns claims matching the requested status.
- TS-03 returns records matching the search and filter criteria.
- TS-04 returns report data with correct pagination.
- TS-05 creates a valid claim and updates teaching-hour reservations.
- TS-06 performs a valid status transition and creates an audit log.

## 8. Test Safety

- Use an isolated test environment.
- Do not benchmark write operations against production data.
- Do not commit credentials or Cognito tokens.
- Use synthetic test data.
- Prepare independent claim fixtures for write operations.
- Restore equivalent database state between benchmark repetitions.
- Record unexpected HTTP errors separately from expected business validation responses.
- Do not execute mutating SQL using EXPLAIN ANALYZE against production data.

## 9. Repeatability Requirements

Before/after benchmarks should use equivalent:

- Test scenarios
- Request counts
- Virtual user counts
- Dataset size and distribution
- Authentication roles
- Request payloads
- AWS Region
- Infrastructure configuration
- Lambda memory configuration
- Cold/warm execution conditions
- Client network conditions

Any differences must be disclosed in the benchmark report.

## 10. Testing Status

Status: PLANNED

No performance measurements have been collected at this stage. Dataset counts and performance targets are proposed values.

The exact baseline commit and deployed AWS configuration must be verified before running the benchmark.