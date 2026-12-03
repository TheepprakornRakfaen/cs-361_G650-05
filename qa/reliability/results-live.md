# ผลทดสอบ API Reliability (V7-05)

- เวลา: 2026-12-03T04:53:02.613Z
- API: `https://l355hrjxp9.execute-api.us-east-1.amazonaws.com/v2`
- ผ่าน 11/11 · ข้ามส่วน B (ไม่มี token): TEACHER, REVIEWER, APPROVER, ADMIN

| ส่วน | เคส | Request | คาด | ได้ | CORS | ผล | ms | หมายเหตุ |
|---|---|---|---|---|---|---|---|---|
| A | CORS Preflight | `OPTIONS /api/claims` | 200/204 | 200 | * | ✅ | 955 |  |
| A | CORS Preflight | `OPTIONS /api/term` | 200/204 | 200 | * | ✅ | 805 |  |
| A | CORS Preflight | `OPTIONS /api/audit-logs` | 200/204 | 200 | * | ✅ | 278 |  |
| A | CORS Preflight | `OPTIONS /api/admin/users` | 200/204 | 200 | * | ✅ | 269 |  |
| A | 401 พร้อม CORS header | `GET /api/claims?scope=mine` | 401 | 401 | * | ✅ | 280 | Unauthorized |
| A | 401 พร้อม CORS header | `POST /api/claims` | 401 | 401 | * | ✅ | 269 | Unauthorized |
| A | 401 พร้อม CORS header | `POST /api/claims/{random-id}/actions` | 401 | 401 | * | ✅ | 277 | Unauthorized |
| A | 401 พร้อม CORS header | `GET /api/claims/{random-id}/evidence` | 401 | 401 | * | ✅ | 289 | Unauthorized |
| A | 401 พร้อม CORS header | `GET /api/term` | 401 | 401 | * | ✅ | 278 | Unauthorized |
| A | Route ที่ไม่มีอยู่จริงไม่ 500 | `GET /api/non-existent-reliability-probe` | 401/403/404 | 403 | * | ✅ | 352 | Missing Authentication Token |
| A | Concurrent burst x10 | `GET /api/claims?scope=mine` | 10x401 | 10/10 | * | ✅ | 864 | avg=766ms |
