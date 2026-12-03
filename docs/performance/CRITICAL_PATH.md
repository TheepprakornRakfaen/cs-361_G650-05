# Critical Path & Architecture Analysis

## Project Information

- Project: CS361 Teaching Claim System
- Issue: #82 — V6-01 Critical Path & Performance Baseline
- Working Branch: development
- Analysis Method: Static Source Code Review
- Baseline Commit: Pending verification

## 1. System Architecture

| Component | Technology |
|---|---|
| Frontend | React, Vite, AWS Amplify |
| Authentication | Amazon Cognito |
| API Gateway | Amazon API Gateway REST API |
| Compute | AWS Lambda, Node.js 22 |
| Database | Amazon RDS PostgreSQL |
| File Storage | Amazon S3 |
| Database Driver | node-postgres (pg) |
| Networking | Amazon VPC |

## 2. Critical Paths

| ID | Critical Path | API | Lambda | Operation |
|---|---|---|---|---|
| CP-01 | My Claims | GET /api/claims?scope=mine | ClaimUserRequest | Read |
| CP-02 | Review Queue | GET /api/claims?scope=review | ClaimUserRequest | Read |
| CP-03 | Search & Filter | GET /api/claims with filters | ClaimUserRequest | Read |
| CP-04 | Report | GET /api/claims?scope=report | ClaimUserRequest | Read |
| CP-05 | Claim Submission | POST /api/claims | ClaimUserRequest | Write |
| CP-06 | Claim Review Workflow | POST /api/claims/{id}/actions | ClaimWorkflowAPI | Write |

## 3. Relevant Backend Functions

### ClaimUserRequest

- queryClaims()
- attachAnomalyDetection()
- validateClaim()
- createClaim()
- reserveHours()
- writeAuditLog()

### ClaimWorkflowAPI

- handleClaimAction()
- writeAuditLog()

## 4. Potential Performance Bottlenecks

| ID | Potential Bottleneck |
|---|---|
| PB-01 | Multi-column text search using STRPOS and LOWER |
| PB-02 | Multiple relational table joins |
| PB-03 | Anomaly detection and correlated subqueries |
| PB-04 | Additional COUNT queries for pagination |
| PB-05 | Unpaginated responses |
| PB-06 | Database transactions and row-level locking |
| PB-07 | Lambda cold starts and database connection overhead |

These are potential bottlenecks identified through static source code review. Their actual performance impact must be verified through benchmarking and database execution plans.

## 5. Planned Performance Metrics

- API Response Time
- Average Response Time
- P50, P95 and P99 Response Time
- Database Query Execution Time
- Lambda Duration
- Lambda Errors
- HTTP Error Rate
- Response Payload Size

## 6. Baseline Version Control

The development branch already contains some performance-related changes. The baseline must therefore identify the exact deployed Git commit and disclose any optimizations already present.

The same dataset, configuration and test scenarios should be used for before/after comparison wherever possible.

## 7. Source References

- README.md
- infra/backend.yaml
- infra/network.yaml
- backend/lambda/functions/ClaimUserRequest/index.mjs
- backend/lambda/functions/ClaimWorkflowAPI/index.mjs
- docs/database/migrations/001_schema.sql

## 8. Current Status

Architecture and critical path analysis completed.

Performance measurement, actual bottleneck verification and baseline data collection have not yet been performed.

The selected critical paths will be reused in Issue #87 and Issue #93.