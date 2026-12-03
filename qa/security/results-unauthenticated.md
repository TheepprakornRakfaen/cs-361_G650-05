# ผลทดสอบ API Security (V7-04)

- เวลา: 2026-12-02T18:26:09.379Z
- API: `https://l355hrjxp9.execute-api.us-east-1.amazonaws.com/deploy`
- ผ่าน 40/40 · ข้ามบทบาท: TEACHER, TA, REVIEWER, APPROVER, ADMIN

| ส่วน | เคส | Request | คาด | ได้ | ผล | ms |
|---|---|---|---|---|---|---|
| A | ไม่มี token | `GET /api/auth/me` | 401/403 | 401 | ✅ | 980 |
| A | token ปลอม | `GET /api/auth/me` | 401/403 | 401 | ✅ | 768 |
| A | ไม่มี token | `GET /api/claims?scope=mine` | 401/403 | 401 | ✅ | 259 |
| A | token ปลอม | `GET /api/claims?scope=mine` | 401/403 | 401 | ✅ | 255 |
| A | ไม่มี token | `GET /api/claims?scope=review` | 401/403 | 401 | ✅ | 255 |
| A | token ปลอม | `GET /api/claims?scope=review` | 401/403 | 401 | ✅ | 257 |
| A | ไม่มี token | `GET /api/claims?scope=report` | 401/403 | 401 | ✅ | 256 |
| A | token ปลอม | `GET /api/claims?scope=report` | 401/403 | 401 | ✅ | 259 |
| A | ไม่มี token | `POST /api/claims` | 401/403 | 401 | ✅ | 268 |
| A | token ปลอม | `POST /api/claims` | 401/403 | 401 | ✅ | 262 |
| A | ไม่มี token | `DELETE /api/claims` | 401/403 | 401 | ✅ | 271 |
| A | token ปลอม | `DELETE /api/claims` | 401/403 | 401 | ✅ | 258 |
| A | ไม่มี token | `GET /api/claims/{random-id}/history` | 401/403 | 401 | ✅ | 761 |
| A | token ปลอม | `GET /api/claims/{random-id}/history` | 401/403 | 401 | ✅ | 1046 |
| A | ไม่มี token | `GET /api/claims/{random-id}/evidence` | 401/403 | 401 | ✅ | 789 |
| A | token ปลอม | `GET /api/claims/{random-id}/evidence` | 401/403 | 401 | ✅ | 774 |
| A | ไม่มี token | `POST /api/claims/{random-id}/actions` | 401/403 | 401 | ✅ | 784 |
| A | token ปลอม | `POST /api/claims/{random-id}/actions` | 401/403 | 401 | ✅ | 777 |
| A | ไม่มี token | `POST /api/claims/batch-actions` | 401/403 | 401 | ✅ | 1052 |
| A | token ปลอม | `POST /api/claims/batch-actions` | 401/403 | 401 | ✅ | 789 |
| A | ไม่มี token | `POST /api/claims/{random-id}/resend` | 401/403 | 401 | ✅ | 775 |
| A | token ปลอม | `POST /api/claims/{random-id}/resend` | 401/403 | 401 | ✅ | 1577 |
| A | ไม่มี token | `GET /api/audit-logs` | 401/403 | 401 | ✅ | 782 |
| A | token ปลอม | `GET /api/audit-logs` | 401/403 | 401 | ✅ | 776 |
| A | ไม่มี token | `GET /api/term` | 401/403 | 401 | ✅ | 785 |
| A | token ปลอม | `GET /api/term` | 401/403 | 401 | ✅ | 1309 |
| A | ไม่มี token | `GET /api/period` | 401/403 | 401 | ✅ | 786 |
| A | token ปลอม | `GET /api/period` | 401/403 | 401 | ✅ | 779 |
| A | ไม่มี token | `GET /api/courses` | 401/403 | 401 | ✅ | 1564 |
| A | token ปลอม | `GET /api/courses` | 401/403 | 401 | ✅ | 782 |
| A | ไม่มี token | `GET /api/compensation-types` | 401/403 | 401 | ✅ | 1044 |
| A | token ปลอม | `GET /api/compensation-types` | 401/403 | 401 | ✅ | 773 |
| A | ไม่มี token | `GET /api/admin/users` | 401/403 | 401 | ✅ | 775 |
| A | token ปลอม | `GET /api/admin/users` | 401/403 | 401 | ✅ | 779 |
| A | ไม่มี token | `POST /api/admin/users` | 401/403 | 401 | ✅ | 793 |
| A | token ปลอม | `POST /api/admin/users` | 401/403 | 401 | ✅ | 776 |
| A | ไม่มี token | `GET /api/admin/section-staff` | 401/403 | 401 | ✅ | 766 |
| A | token ปลอม | `GET /api/admin/section-staff` | 401/403 | 401 | ✅ | 764 |
| A | ไม่มี token | `POST /api/admin/sections` | 401/403 | 401 | ✅ | 1046 |
| A | token ปลอม | `POST /api/admin/sections` | 401/403 | 401 | ✅ | 1043 |
