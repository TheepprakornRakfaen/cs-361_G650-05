## 1. Query & index ที่เกี่ยวข้องใน Critical Path
### Query
| API | Query หลัก | JOIN | Filter / Sort / Pagination |
|---|---|---|---|
| `POST /api/auth/me` | `UPDATE app_user` (หา username เดิม) แล้ว `INSERT ... ON CONFLICT` | - | Filter: `lower(username)` |
| `GET /api/term` | `SELECT` จาก `academic_term` | - | Sort: `year DESC, semester DESC` |
| `GET /api/period` | `SELECT` จาก `claim_period p` | `JOIN academic_term t` | Filter: `term_id`, `status = 1 AND now() BETWEEN open_at AND close_at`, Sort: `open_at DESC`, มี `LIMIT/OFFSET` และ `count(*)` เมื่อแบ่งหน้า |
| `GET /api/courses` | `SELECT` จาก `section s` | `JOIN course`, `JOIN academic_term`, `LEFT JOIN section_staff` (ของผู้ใช้), `LEFT JOIN LATERAL` (รวมชั่วโมงของทั้ง section) | Filter: `term_id`, `ss.user_id IS NOT NULL`, ค้นหา `ILIKE '%คำค้น%'` ที่รหัส/ชื่อวิชา, Sort: ปี/ภาค/รหัสวิชา/section, มี `LIMIT/OFFSET` และ `count(*)` |
| `POST /api/claims` (ตรวจเงื่อนไข) | `SELECT` ตรวจ section, รอบ, สิทธิ์, ชั่วโมงคงเหลือ, ประเภทค่าตอบแทน | `LEFT JOIN` `section`, `academic_term`, `claim_period`, `section_staff`, `compensation_type` | Filter ด้วย PK ทั้งหมด |
| `POST /api/claims` (ตรวจวันสอนซ้ำ) | `SELECT` จาก `claim_date cd` | `JOIN claim c` | Filter: `claimant_id`, `section_id`, `status IN (1,2,3)`, `teach_date = ANY(...)` |
| `POST /api/claims` (บันทึก) | `INSERT claim`, `INSERT claim_date`, `UPDATE section_staff` (จองชั่วโมง), `SELECT app_user` (ชื่อผู้ใช้), `INSERT audit_log` | - | อยู่ใน transaction เดียว (`BEGIN ... COMMIT`) |

### Index
| ตาราง | Index | คอลัมน์ | ใช้ใน Query |
|---|---|---|---|
| `academic_term` | `academic_term_pkey` | `id` | Q2, Q2b, Q3, Q5a |
| `academic_term` | `academic_term_year_semester_key` | `year, semester` | Q1, Q3b |
| `claim_period` | `claim_period_pkey` | `id` | Q5a |
| `claim_period` | `claim_period_term_id_month_key` | `term_id, month` | Q2, Q2b |
| `course` | `course_pkey` | `id` | Q3, Q3b |
| `section` | `section_pkey` | `id` | Q5a |
| `section_staff` | `section_staff_pkey` | `section_id, user_id` | Q3, Q3b, Q5a, Q5e |
| `section_staff` | `idx_section_staff_user` | `user_id` | Q3 |
| `compensation_type` | `compensation_type_pkey` | `id` | Q5a |
| `compensation_type` | `compensation_type_code_key` | `code` | Q5a, Q5c |
| `app_user` | `app_user_pkey` | `cognito_sub` | Q5c (FK check) |
| `claim` | `idx_claim_claimant` | `claimant_id` | Q5b |
| `claim_date` | `claim_date_claim_id_teach_date_key` | `claim_id, teach_date` | Q5b |
| `claim` / `audit_log` | `claim_pkey`, `audit_log_pkey`, `idx_audit_log_claim_created`, `idx_audit_log_created`, `idx_audit_log_action` | - | ถูกอัปเดตตอน INSERT (Q5c, Q5f) |


## 2. วิธีการทดสอบ
ในการทดสอบ Performance การใช้งาน CRUD ใน Database server ใน Critical path มีการสร้างไฟล์ทดสอบการรัน 3 ไฟล์ดังนี้
| ไฟล| หน้าที่หลัก |
|---|---|
|v6_baseline.sql|ไฟล์สำหรับการเริ่มการทดสอบ Query โดยทดสอบด้วย `EXPLAIN ANALYZE` ใช้ดูว่า PostgreSQL รัน query จริงอย่างไร และแต่ละขั้นใช้เวลาเท่าไร เอาไว้หาว่า query ช้าเพราะอะไร |
|v6_seed.sql|ไฟล์สำหรับการสร้างข้อมูลทดสอบขนาดใหญ่ เพื่อนำไปใช้ทดสอบการ Query|
|v6_clean|ไฟล์สำหรับการลบข้อมูลทดสอบออกจาก Database|


## 3. ผลการวัด Baseline (ฝั่ง Database)

### 3.1 GET: ดูข้อมูลก่อนยื่นคำร้อง

ตารางนี้วัด query ที่หน้าฟอร์มยื่นคำร้องเรียกเพื่อโหลดข้อมูล ได้แก่ ภาคการศึกษา รอบการยื่นที่เปิดอยู่ รายวิชาและ section ที่ผู้สอนรับผิดชอบ และประเภทค่าตอบแทน ส่วน Q2b และ Q3b เป็นกรณีแสดงข้อมูลทั้งหมด (all=true) ที่วัดไว้เทียบ

| Query | API | Avg (ms) | P50 | P95 | Max | SD | Planning avg (ms) | Buffers | Run 1 (cold) |
|---|---|---|---|---|---|---|---|---|---|
| Q1 | GET /api/term | 0.024 | 0.024 | 0.027 | 0.032 | 0.002 | 0.044 | 1 | 0.050 |
| Q2 | GET /api/period (รอบที่เปิดอยู่) | 0.056 | 0.054 | 0.070 | 0.114 | 0.009 | 0.158 | 3 | 0.121 |
| Q3 | GET /api/courses (section ของผู้สอน) | 0.480 | 0.472 | 0.522 | 0.578 | 0.025 | 0.487 | 51 | 0.575 |
| Q4 | GET /api/compensation-types | 0.019 | 0.018 | 0.025 | 0.032 | 0.003 | 0.058 | 1 | 0.022 |
| Q2b* | GET /api/period?all=true | 0.073 | 0.070 | 0.095 | 0.119 | 0.009 | 0.113 | 4 | 0.073 |
| Q3b* | GET /api/courses?all=true (LIMIT 20) | **6.659** | 6.574 | 7.132 | 7.626 | 0.242 | 0.319 | **3,429** | 6.539 |

\* กรณีแสดงทั้งหมด (all=true) ไม่นับรวมใน flow ของ Teacher

### 3.2 POST /api/claims: ส่งคำร้อง

ตารางนี้วัด query ทุกขั้นที่เกิดขึ้นเมื่อกดส่งคำร้อง 1 ครั้ง เริ่มจากตรวจความถูกต้องและตรวจวันสอนซ้ำ แล้วบันทึกคำร้อง วันที่สอน จองชั่วโมงสอน และเขียน audit log ทุกขั้นที่เขียนข้อมูลถูก rollback หลังวัด จึงไม่มีข้อมูลค้างใน DB

| Query | ขั้นตอน | Avg (ms) | P50 | P95 | Max | SD | Planning avg (ms) | Buffers | Run 1 (cold) |
|---|---|---|---|---|---|---|---|---|---|
| Q5a | ตรวจความถูกต้อง (validate) | 0.156 | 0.150 | 0.185 | 0.231 | 0.016 | 0.330 | 14 | 0.170 |
| Q5b | ตรวจวันสอนซ้ำ | 0.136 | 0.132 | 0.161 | 0.170 | 0.010 | 0.258 | 41 | 0.153 |
| Q5c | INSERT `claim` | 0.750 | 0.977 | 1.256 | 1.753 | 0.407 | 0.061 | 8 | 1.750 |
| Q5d | INSERT `claim_date` | 0.953 | 1.015 | 1.195 | 2.889 | 0.391 | 0.038 | 18 | 1.315 |
| Q5e | UPDATE `section_staff` (จองชั่วโมง) | 0.087 | 0.083 | 0.100 | 0.168 | 0.012 | 0.075 | 15 | 0.417 |
| Q5f | INSERT `audit_log` | 0.618 | 0.831 | 1.053 | 1.801 | 0.406 | 0.012 | 11 | 1.835 |

### 3.3 เวลารวมต่อ Flow (Baseline สำหรับ V6-06)

ตารางนี้รวมเวลาของทุก query ใน flow เดียวกันภายในรอบเดียวกัน แล้วหาค่าสถิติจาก 100 รอบ จึงเป็นเวลาฝั่ง DB ที่ผู้ใช้ 1 คนใช้ต่อการดูข้อมูลหรือส่งคำร้อง 1 ครั้ง และเป็นตัวเลขที่จะใช้เทียบหลังปรับปรุงใน V6-06

| Flow | Query ที่รวม | Avg exec (ms) | P50 | P95 | Max | Avg planning (ms) | **Avg exec + planning (ms)** |
|---|---|---|---|---|---|---|---|
| GET (ดูข้อมูล) | Q1 + Q2 + Q3 + Q4 | 0.580 | 0.570 | 0.638 | 0.709 | 0.746 | **1.326** |
| POST (ส่งคำร้อง) | Q5a ถึง Q5f | 2.700 | 3.012 | 3.720 | 4.467 | 0.774 | **3.474** |
| **รวมทั้ง Critical Path** | | **3.280** | | | | **1.520** | **4.800** |

### 3.4 สัดส่วนเวลาภายในแต่ละ Flow (เทียบจาก Avg exec)

ตารางนี้แสดงว่าเวลาของแต่ละ flow ไปหมดที่ query ไหนบ้าง เพื่อชี้ว่าควรปรับ query ใดก่อนจึงจะได้ผลมากที่สุด

| Flow | Query | Avg (ms) | สัดส่วน |
|---|---|---|---|
| GET | Q3 courses | 0.480 | **82.8%** |
| GET | Q2 period | 0.056 | 9.7% |
| GET | Q1 term | 0.024 | 4.1% |
| GET | Q4 compensation-types | 0.019 | 3.3% |
| POST | Q5d INSERT claim_date | 0.953 | **35.3%** |
| POST | Q5c INSERT claim | 0.750 | 27.8% |
| POST | Q5f INSERT audit_log | 0.618 | 22.9% |
| POST | Q5a validate | 0.156 | 5.8% |
| POST | Q5b duplicate check | 0.136 | 5.0% |
| POST | Q5e UPDATE section_staff | 0.087 | 3.2% |

### 3.5 ข้อสังเกตและจุดที่เป็นคอขวด

ตารางนี้สรุปสิ่งที่พบจากผลการวัดข้างต้น พร้อมหลักฐาน และสิ่งที่จะนำไปทดลองต่อใน V6-02

| ข้อสังเกต | หลักฐาน | ผลต่อ V6-02 |
|---|---|---|
| ฝั่ง DB ของ critical path เร็วมาก | ทั้ง flow ใช้ exec + planning รวม 4.8 ms | DB ไม่น่าใช่คอขวดหลักของ response time ต้องยืนยันด้วยผลจาก Locust และ CloudWatch |
| Q3b หนักที่สุดในระบบ | 6.659 ms และ 3,429 buffers ช้ากว่าทั้ง GET flow 11.5 เท่า เพราะ aggregate `section_staff` ของทุก section ในภาคก่อนตัด LIMIT 20 | ปรับ query ใน Lambda ให้แบ่งหน้าก่อนแล้วค่อย aggregate |
| Q3 เป็น 82.8% ของ GET flow | Seq Scan `section` แล้วกรอง `term_id` เพราะไม่มี index ที่คอลัมน์นี้ | เพิ่ม index `section(term_id)` แล้ววัดซ้ำ |
| Planning Time สูงกว่า Execution ใน GET flow | Planning 0.746 ms เทียบกับ exec 0.580 ms | ถ้า Lambda ใช้ prepared statement จะลดส่วนนี้ได้ |
| ส่วนเขียนข้อมูลกินเวลาส่วนใหญ่ของ POST flow | Q5c + Q5d + Q5f = 86.0% ของ POST | ลด index ที่ซ้ำซ้อนของ `claim_date` (`idx_claim_date_claim_id`) เพื่อลดงานตอน INSERT |
| INSERT มีความแปรปรวนสูง | SD ของ Q5c, Q5d, Q5f ราว 0.4 ms และ P50 สูงกว่าค่าเฉลี่ย | ใช้จำนวน buffers ประกอบการเทียบ Before/After เพราะไม่แกว่งตามสภาพเครื่อง |

## 4. สิ่งที่แก้ไข

ส่วนนี้สรุปการปรับปรุงที่ทำจากผล Baseline ในหัวข้อ 3 แบ่งเป็นการแก้ฝั่ง Database (index) และการแก้ query ใน Lambda

### 4.1 รายการแก้ไข

| # | สิ่งที่แก้ | ไฟล์ | เหตุผล | Query ที่ได้รับผล |
|---|---|---|---|---|
| 1 | เพิ่ม index `idx_section_term` บน `section(term_id)` | `docs/database/migrations/007_v6_index_tuning.sql` | Q3 กรอง section ด้วย `term_id` แต่ไม่มี index ที่ใช้ได้ (unique `(course_id, term_id, section_no)` ขึ้นต้นด้วย `course_id`) จึง Seq Scan ทั้งตาราง | Q3 (GET) |
| 2 | ลบ index ซ้ำ `idx_claim_date_claim_id` | `docs/database/migrations/007_v6_index_tuning.sql` | unique `(claim_id, teach_date)` ขึ้นต้นด้วย `claim_id` อยู่แล้ว ค้นด้วย `claim_id` ได้เหมือนกัน การ INSERT จึงไม่ต้องอัปเดต index ซ้ำ | Q5d (POST) |
| 3 | `ANALYZE section` และ `ANALYZE claim_date` | `docs/database/migrations/007_v6_index_tuning.sql` | อัปเดตสถิติให้ planner รู้จัก index ใหม่ทันที | Q3, Q5d |
| 4 | `GET /api/courses` ที่ไม่กรอง `staff` แบ่งหน้าก่อนแล้วค่อย aggregate ผู้สอน | `backend/lambda/functions/ClaimsPeriodTermCourses/index.mjs` (`getCoursesPagedFirst`) | เดิม aggregate `section_staff` ของทุก section ในภาคก่อนตัด LIMIT 20 | Q3b (หน้าจัดการระบบ) |

### 4.2 ขอบเขตผลกระทบ

| การแก้ | ต้องแก้โค้ด Lambda | ต้อง migration | ผลลัพธ์ของ API เปลี่ยนไหม | ย้อนกลับ |
|---|---|---|---|---|
| index (ข้อ 1–3) | ไม่ต้อง | ต้อง (007) | ไม่เปลี่ยน | `docs/database/perf/v6_007_rollback.sql` |
| query ใน Lambda (ข้อ 4) | แก้เฉพาะ `ClaimsPeriodTermCourses` | ไม่ต้อง | ไม่เปลี่ยน (ทดสอบเทียบ response 29 กรณี ตรงกันทุกตัวอักษร) | deploy โค้ดเดิม |

## 5. ผลลัพธ์หลังแก้ไข

**วิธีวัด:** วัดแบบ A/B ติดกันในช่วงเวลาเดียวกัน คือ ย้อน 007 แล้ววัด (Before) จากนั้นรัน 007 แล้ววัด (After) ด้วย `v6_baseline.sql` 100 รอบ หลังทิ้ง warm-up 3 รอบ พารามิเตอร์เดียวกับหัวข้อ 3

### 5.1 GET: ดูข้อมูลก่อนยื่นคำร้อง

ตารางนี้เทียบเวลาและจำนวน buffers ของ query ฝั่งดูข้อมูลก่อนและหลังเพิ่ม `idx_section_term`

| Query | API | Before avg (ms) | After avg (ms) | เปลี่ยน | Buffers Before → After |
|---|---|---|---|---|---|
| Q1 | GET /api/term | 0.024 | 0.024 | 0% | 1 → 1 |
| Q2 | GET /api/period | 0.056 | 0.054 | −3.6% | 3 → 3 |
| **Q3** | **GET /api/courses (section ของผู้สอน)** | **0.480** | **0.399** | **−16.9%** | **51 → 44** |
| Q4 | GET /api/compensation-types | 0.019 | 0.019 | 0% | 1 → 1 |
| Q2b* | GET /api/period?all=true | 0.073 | 0.069 | −5.5% | 4 → 4 |
| Q3b* | GET /api/courses?all=true (query เดิม) | 6.659 | 6.565 | −1.4% | 3,429 → 3,421 |

\* ไม่นับรวมใน flow ของ Teacher

### 5.2 POST /api/claims: ส่งคำร้อง

ตารางนี้เทียบ query ฝั่งส่งคำร้องก่อนและหลังลบ `idx_claim_date_claim_id`

| Query | ขั้นตอน | Before avg (ms) | After avg (ms) | เปลี่ยน | Buffers Before → After |
|---|---|---|---|---|---|
| Q5a | ตรวจความถูกต้อง | 0.156 | 0.148 | −5.1% | 14 → 14 |
| Q5b | ตรวจวันสอนซ้ำ | 0.136 | 0.138 | +1.5% | 41 → 43 |
| Q5c | INSERT `claim` | 0.750 | 0.606 | −19.2% | 8 → 8 |
| **Q5d** | **INSERT `claim_date`** | **0.953** | **0.752** | **−21.1%** | **18 → 12** |
| Q5e | UPDATE `section_staff` | 0.087 | 0.085 | −2.3% | 15 → 15 |
| Q5f | INSERT `audit_log` | 0.618 | 0.520 | −15.9% | 11 → 11 |

### 5.3 เวลารวมต่อ Flow

ตารางนี้เทียบเวลารวมฝั่ง DB ของแต่ละ flow ก่อนและหลังแก้ไข

| Flow | Before exec (ms) | After exec (ms) | เปลี่ยน | Before P95 | After P95 | Before exec + planning | After exec + planning | เปลี่ยน |
|---|---|---|---|---|---|---|---|---|
| GET (ดูข้อมูล) | 0.580 | 0.496 | **−14.5%** | 0.638 | 0.532 | 1.326 | 1.227 | −7.5% |
| POST (ส่งคำร้อง) | 2.700 | 2.248 | −16.7% | 3.720 | 3.319 | 3.474 | 2.989 | −14.0% |
| **รวม Critical Path** | **3.280** | **2.744** | **−16.3%** | | | **4.800** | **4.216** | **−12.2%** |

### 5.4 ผลการแก้ query ใน Lambda (Q3b)

ตารางนี้วัดเวลาต่อ request ของ handler `ClaimsPeriodTermCourses` เทียบโค้ดเดิมกับโค้ดใหม่ (เฉลี่ย 50 ครั้ง วัดบนเครื่องทดสอบ PostgreSQL 16 ด้วยข้อมูล seed ชุดเดียวกัน ยังไม่ได้วัดบน AWS) เพราะ `v6_baseline.sql` ยังวัด Q3b ด้วย query แบบเดิม

| กรณี | เดิม (ms) | ใหม่ (ms) | เปลี่ยน |
|---|---|---|---|
| Admin: all=true กรองภาค หน้าละ 20 | 5.36 | 2.51 | −53% |
| Admin: all=true ทุกภาค หน้าละ 20 | 16.12 | 5.30 | −67% |
| Teacher: section ของตัวเอง | 1.65 | 1.73 | เท่าเดิม |

### 5.5 สรุปผล

ตารางนี้สรุปว่าการแก้แต่ละข้อได้ผลตามที่คาดหรือไม่ โดยใช้จำนวน buffers ยืนยันร่วมกับเวลา

| การแก้ | ผล | หลักฐาน |
|---|---|---|
| index `section(term_id)` | ได้ผล | Q3 เร็วขึ้น 16.9% และ buffers ลด 51 → 44, GET flow เร็วขึ้น 14.5% |
| ลบ `idx_claim_date_claim_id` | ได้ผล | Q5d buffers ลด 18 → 12 (−33%) และเวลาลด 21.1% |
| query อื่นที่ไม่ได้แตะ | ไม่เปลี่ยน | Q1, Q2, Q4, Q5a, Q5b, Q5e และ buffers ของ Q5c, Q5f เท่าเดิม ส่วนเวลาของ Q5c, Q5f ที่ลดลงอยู่ในช่วงความแปรปรวน (SD ราว 0.4–0.5 ms) จึงไม่นับเป็นผลของการแก้ |
| แบ่งหน้าก่อน aggregate ใน Lambda | ได้ผลกับหน้าจัดการระบบ | Q3b ระดับ handler เร็วขึ้น 53–67% ส่วน flow ของ Teacher เท่าเดิม |
