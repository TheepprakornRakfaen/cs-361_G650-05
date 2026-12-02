-- =====================================================================
-- V6-01 / V6-02: Baseline แบบเก็บสถิติ (รัน query ซ้ำหลายรอบ แล้วสรุปเป็นตาราง GET / POST / Flow)
--
-- ต่างจากเวอร์ชันเดิม (รัน EXPLAIN ครั้งเดียวต่อ query) ตรงที่:
--   * รันแต่ละ query ซ้ำ :runs รอบ (ค่าเริ่มต้น 30) ผ่าน DO block เดียว
--     จึงไม่มีค่า network round trip ของแต่ละคำสั่งปนเข้ามา
--   * ทิ้งรอบ warm-up :warmup รอบแรก (ค่าเริ่มต้น 3) ก่อนนับสถิติ
--   * เก็บ Execution Time / Planning Time / Buffers จาก EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
--   * ส่วนเขียนข้อมูล (INSERT/UPDATE) ทำใน sub-transaction แล้ว rollback ทุกรอบ ข้อมูลจริงไม่เปลี่ยน
--   * สรุปผลออกมาเป็นตาราง Markdown พร้อมแปะลง issue
--
-- ต้องมีข้อมูลจาก v6_seed.sql ก่อน (ผู้ใช้/วิชา PERF)
--
-- วิธีรัน (PowerShell) พิมพ์ chcp 65001 ก่อน เพื่อให้ภาษาไทยไม่เพี้ยน:
--   psql "host=<endpoint> port=5432 dbname=claims user=<user> sslmode=require" `
--        -v runs=30 -v warmup=3 -f v6_baseline.sql -o v6_stats_result.txt
--
-- วัตถุชั่วคราวทั้งหมด (temp table/function) หายเองเมื่อจบ session
-- ไม่สร้าง index และไม่เพิ่มข้อมูลถาวร ใช้รันซ้ำเพื่อเทียบ Before/After ได้
-- =====================================================================
\set ON_ERROR_STOP on
\timing off
\pset pager off
\if :{?runs}   \else \set runs 30   \endif
\if :{?warmup} \else \set warmup 3  \endif

-- ---------- พารามิเตอร์ (ตรรกะเดียวกับ v6_baseline.sql) ----------
SELECT id AS term FROM academic_term ORDER BY year DESC, semester DESC LIMIT 1 \gset

SELECT ss.user_id AS sub, ss.section_id AS sec
FROM section_staff ss
JOIN section s ON s.id = ss.section_id
JOIN course c  ON c.id = s.course_id
WHERE c.code LIKE 'PERF%' AND s.term_id = :term
ORDER BY ss.section_id
LIMIT 1 \gset

SELECT id AS per FROM claim_period WHERE term_id = :term ORDER BY id LIMIT 1 \gset

SELECT set_config('perf.sub',    :'sub',    false),
       set_config('perf.sec',    :'sec',    false),
       set_config('perf.per',    :'per',    false),
       set_config('perf.term',   :'term',   false),
       set_config('perf.runs',   :'runs',   false),
       set_config('perf.warmup', :'warmup', false) \gset ignore_

-- ---------- รายการ query ที่จะวัด ----------
-- พารามิเตอร์: $1=user(uuid) $2=section $3=period $4=term $5=claim id (uuid สำหรับ POST)
-- in_flow = true  -> นับรวมในเวลา Flow
-- is_write = true -> รันใน sub-transaction แล้ว rollback
CREATE TEMP TABLE perf_q (
  ord int PRIMARY KEY, flow text, qid text, api text,
  in_flow boolean, is_write boolean, sql text
);

INSERT INTO perf_q VALUES
(1, 'GET', 'Q1', 'GET /api/term', true, false, $q$
SELECT id, year, semester, start_date, end_date
FROM academic_term
ORDER BY year DESC, semester DESC
$q$),
(2, 'GET', 'Q2', 'GET /api/period (open now)', true, false, $q$
SELECT p.id, p.term_id, t.semester || '/' || t.year AS term_label, p.month,
       p.open_at, p.close_at, p.status,
       (p.status = 1 AND now() BETWEEN p.open_at AND p.close_at) AS is_open_now,
       count(*) OVER () AS total_count
FROM claim_period p
JOIN academic_term t ON t.id = p.term_id
WHERE ($4::int IS NULL OR p.term_id = $4)
  AND (false OR (p.status = 1 AND now() BETWEEN p.open_at AND p.close_at))
ORDER BY p.open_at DESC, p.id DESC
$q$),
(3, 'GET', 'Q2b', 'GET /api/period (all=true)', false, false, $q$
SELECT p.id, p.term_id, t.semester || '/' || t.year AS term_label, p.month,
       p.open_at, p.close_at, p.status,
       (p.status = 1 AND now() BETWEEN p.open_at AND p.close_at) AS is_open_now,
       count(*) OVER () AS total_count
FROM claim_period p
JOIN academic_term t ON t.id = p.term_id
WHERE ($4::int IS NULL OR p.term_id = $4)
  AND (true OR (p.status = 1 AND now() BETWEEN p.open_at AND p.close_at))
ORDER BY p.open_at DESC, p.id DESC
$q$),
(4, 'GET', 'Q3', 'GET /api/courses (my sections)', true, false, $q$
SELECT s.id AS section_id, co.code AS course_code, co.name_th AS course_name_th,
       co.name_en AS course_name_en, s.section_no, s.term_id,
       t.semester || '/' || t.year AS term_label,
       ss.role,
       COALESCE(ss.hour, 0)::float AS hour,
       COALESCE(ss.max_hour, 0)::float AS max_hour,
       (COALESCE(ss.max_hour, 0) - COALESCE(ss.hour, 0))::float AS remaining_hour,
       agg.staff_count, agg.section_max_hour, agg.section_used_hour,
       count(*) OVER () AS total_count
FROM section s
JOIN course co ON co.id = s.course_id
JOIN academic_term t ON t.id = s.term_id
LEFT JOIN section_staff ss ON ss.section_id = s.id AND ss.user_id = $1::uuid
LEFT JOIN LATERAL (
  SELECT count(*)::int AS staff_count,
         COALESCE(sum(a.max_hour), 0)::float AS section_max_hour,
         COALESCE(sum(a.hour), 0)::float AS section_used_hour
  FROM section_staff a WHERE a.section_id = s.id) agg ON true
WHERE ($4::int IS NULL OR s.term_id = $4)
  AND (false OR ss.user_id IS NOT NULL)
ORDER BY t.year DESC, t.semester DESC, co.code, s.section_no, s.id
$q$),
(5, 'GET', 'Q3b', 'GET /api/courses (all=true, LIMIT 20)', false, false, $q$
SELECT s.id AS section_id, co.code, co.name_th, s.section_no,
       agg.staff_count, agg.section_max_hour, agg.section_used_hour,
       count(*) OVER () AS total_count
FROM section s
JOIN course co ON co.id = s.course_id
JOIN academic_term t ON t.id = s.term_id
LEFT JOIN section_staff ss ON ss.section_id = s.id AND ss.user_id = $1::uuid
LEFT JOIN LATERAL (
  SELECT count(*)::int AS staff_count,
         COALESCE(sum(a.max_hour), 0)::float AS section_max_hour,
         COALESCE(sum(a.hour), 0)::float AS section_used_hour
  FROM section_staff a WHERE a.section_id = s.id) agg ON true
WHERE ($4::int IS NULL OR s.term_id = $4)
  AND (true OR ss.user_id IS NOT NULL)
ORDER BY t.year DESC, t.semester DESC, co.code, s.section_no, s.id
LIMIT 20 OFFSET 0
$q$),
(6, 'GET', 'Q4', 'GET /api/compensation-types', true, false, $q$
SELECT id, code, name, hourly_rate FROM compensation_type ORDER BY id
$q$),
(7, 'POST', 'Q5a', 'POST /api/claims: validate', true, false, $q$
SELECT s.term_id AS section_term,
       p.term_id AS period_term,
       (p.status = 1 AND now() BETWEEN p.open_at AND p.close_at) AS period_open,
       ss.role AS staff_role,
       (ss.max_hour - ss.hour)::float AS remaining_hour,
       (SELECT bool_and(d BETWEEN t.start_date AND t.end_date)
          FROM unnest(ARRAY[current_date - 2, current_date - 1]::date[]) AS d) AS date_in_term,
       ct.id AS type_id
FROM (SELECT 1) AS x
LEFT JOIN section s        ON s.id = $2::int
LEFT JOIN academic_term t  ON t.id = s.term_id
LEFT JOIN claim_period p   ON p.id = $3::int
LEFT JOIN section_staff ss ON ss.section_id = s.id AND ss.user_id = $1::uuid
LEFT JOIN compensation_type ct
       ON ct.id = COALESCE(NULL::int, (SELECT id FROM compensation_type WHERE code = 'TEACHING' LIMIT 1))
$q$),
(8, 'POST', 'Q5b', 'POST /api/claims: duplicate-date check', true, false, $q$
SELECT to_char(cd.teach_date, 'YYYY-MM-DD') AS d
FROM claim_date cd
JOIN claim c ON c.id = cd.claim_id
WHERE c.claimant_id = $1::uuid
  AND c.section_id  = $2::int
  AND c.status IN (1, 2, 3)
  AND (NULL::uuid IS NULL OR c.id <> NULL::uuid)
  AND cd.teach_date = ANY(ARRAY[current_date - 2, current_date - 1]::date[])
ORDER BY cd.teach_date
$q$),
(9, 'POST', 'Q5c', 'POST /api/claims: INSERT claim', true, true, $q$
INSERT INTO claim (id, claimant_id, period_id, type_id, section_id, status, hour, note, submitted_at)
VALUES ($5::uuid, $1::uuid, $3::int,
        (SELECT id FROM compensation_type WHERE code = 'TEACHING' LIMIT 1),
        $2::int, 1, 2, 'bench', now())
$q$),
(10, 'POST', 'Q5d', 'POST /api/claims: INSERT claim_date', true, true, $q$
INSERT INTO claim_date (claim_id, teach_date)
SELECT $5::uuid, d FROM unnest(ARRAY[current_date - 2, current_date - 1]::date[]) AS t(d)
$q$),
(11, 'POST', 'Q5e', 'POST /api/claims: UPDATE section_staff', true, true, $q$
UPDATE section_staff SET hour = hour + 2
WHERE section_id = $2::int AND user_id = $1::uuid AND hour + 2 <= max_hour
$q$),
(12, 'POST', 'Q5f', 'POST /api/claims: INSERT audit_log', true, true, $q$
INSERT INTO audit_log (claim_id, action, actor_sub, actor_name, actor_role, from_status, to_status)
VALUES ($5::uuid, 'SUBMIT', $1::uuid, 'bench', 'TEACHER', NULL, '1')
$q$);

CREATE TEMP TABLE perf_run (
  iter int, qid text, exec_ms numeric, plan_ms numeric, buf bigint
);

-- ---------- ตัวช่วยรัน EXPLAIN ANALYZE แล้วดึงตัวเลขออกมา ----------
CREATE FUNCTION pg_temp.perf_x(q text, p_sub uuid, p_sec int, p_per int, p_term int, p_cid uuid,
                               OUT exec_ms numeric, OUT plan_ms numeric, OUT buf bigint)
LANGUAGE plpgsql AS $f$
DECLARE j json;
BEGIN
  EXECUTE 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' || q INTO j
    USING p_sub, p_sec, p_per, p_term, p_cid;
  exec_ms := (j->0->>'Execution Time')::numeric;
  plan_ms := (j->0->>'Planning Time')::numeric;
  buf     := COALESCE((j->0->'Plan'->>'Shared Hit Blocks')::bigint, 0)
           + COALESCE((j->0->'Plan'->>'Shared Read Blocks')::bigint, 0);
END $f$;

-- ---------- รัน ----------
DO $do$
DECLARE
  v_sub  uuid := current_setting('perf.sub')::uuid;
  v_sec  int  := current_setting('perf.sec')::int;
  v_per  int  := current_setting('perf.per')::int;
  v_term int  := current_setting('perf.term')::int;
  v_runs int  := current_setting('perf.runs')::int;
  v_warm int  := current_setting('perf.warmup')::int;
  v_cid  uuid;
  r      record;
  m      record;
  v_res  jsonb;
  e      jsonb;
BEGIN
  FOR i IN 1 .. (v_warm + v_runs) LOOP
    v_cid := gen_random_uuid();

    -- query อ่านอย่างเดียว (GET ทั้งหมด + Q5a, Q5b)
    FOR r IN SELECT qid, sql FROM perf_q WHERE NOT is_write ORDER BY ord LOOP
      SELECT * INTO m FROM pg_temp.perf_x(r.sql, v_sub, v_sec, v_per, v_term, v_cid);
      INSERT INTO perf_run VALUES (i, r.qid, m.exec_ms, m.plan_ms, m.buf);
    END LOOP;

    -- query เขียน: รันใน sub-transaction แล้ว rollback ให้ครบทุกรอบ
    v_res := '[]'::jsonb;
    BEGIN
      FOR r IN SELECT qid, sql FROM perf_q WHERE is_write ORDER BY ord LOOP
        SELECT * INTO m FROM pg_temp.perf_x(r.sql, v_sub, v_sec, v_per, v_term, v_cid);
        v_res := v_res || jsonb_build_array(jsonb_build_object(
                   'qid', r.qid, 'e', m.exec_ms, 'p', m.plan_ms, 'b', m.buf));
      END LOOP;
      RAISE EXCEPTION 'perf_rollback' USING ERRCODE = 'P0001';
    EXCEPTION WHEN SQLSTATE 'P0001' THEN
      NULL;  -- ตั้งใจให้ rollback (ตัวแปร v_res ไม่ถูก rollback)
    END;

    FOR e IN SELECT * FROM jsonb_array_elements(v_res) LOOP
      INSERT INTO perf_run VALUES (i, e->>'qid', (e->>'e')::numeric, (e->>'p')::numeric, (e->>'b')::bigint);
    END LOOP;
  END LOOP;
END $do$;

-- ---------- สรุปสถิติ ----------
CREATE TEMP TABLE perf_stats AS
SELECT q.ord, q.flow, q.qid, q.api, q.in_flow,
       count(*) FILTER (WHERE r.iter > :warmup)                                   AS n,
       avg(r.exec_ms)    FILTER (WHERE r.iter > :warmup)                          AS avg_ms,
       percentile_cont(0.5)  WITHIN GROUP (ORDER BY r.exec_ms) FILTER (WHERE r.iter > :warmup) AS p50_ms,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY r.exec_ms) FILTER (WHERE r.iter > :warmup) AS p95_ms,
       max(r.exec_ms)    FILTER (WHERE r.iter > :warmup)                          AS max_ms,
       stddev_samp(r.exec_ms) FILTER (WHERE r.iter > :warmup)                     AS sd_ms,
       avg(r.plan_ms)    FILTER (WHERE r.iter > :warmup)                          AS plan_avg_ms,
       avg(r.buf)        FILTER (WHERE r.iter > :warmup)                          AS buf_avg,
       max(r.exec_ms)    FILTER (WHERE r.iter = 1)                                AS first_ms
FROM perf_q q JOIN perf_run r USING (qid)
GROUP BY q.ord, q.flow, q.qid, q.api, q.in_flow;

CREATE TEMP TABLE perf_iter AS
SELECT q.flow, r.iter, sum(r.exec_ms) AS exec_ms, sum(r.plan_ms) AS plan_ms
FROM perf_run r JOIN perf_q q USING (qid)
WHERE q.in_flow AND r.iter > :warmup
GROUP BY q.flow, r.iter;

-- ---------- แสดงผลเป็น Markdown ----------
\pset format unaligned
\pset tuples_only on
\pset fieldsep ' '

\qecho '### Baseline statistics'
\qecho
SELECT format('- Parameters: term = %s, section = %s, period = %s, user = %s', :'term', :'sec', :'per', :'sub');
SELECT format('- Runs: %s measured + %s warm-up (discarded) per query. Times are server-side Execution Time (ms), no network RTT.',
              :'runs', :'warmup');
\qecho

\qecho '#### GET (view flow)'
\qecho
\qecho '| Query | API | In flow | Avg (ms) | P50 | P95 | Max | StdDev | Planning avg | Buffers avg | Run 1 (cold) |'
\qecho '|---|---|---|---|---|---|---|---|---|---|---|'
SELECT format('| %s | %s | %s | %s | %s | %s | %s | %s | %s | %s | %s |',
       qid, api, CASE WHEN in_flow THEN 'yes' ELSE 'no (variant)' END,
       round(avg_ms::numeric, 3), round(p50_ms::numeric, 3), round(p95_ms::numeric, 3),
       round(max_ms::numeric, 3), round(sd_ms::numeric, 3),
       round(plan_avg_ms::numeric, 3), round(buf_avg::numeric, 0), round(first_ms::numeric, 3))
FROM perf_stats WHERE flow = 'GET' ORDER BY ord;
\qecho

\qecho '#### POST /api/claims (submit flow, write steps rolled back)'
\qecho
\qecho '| Query | API | In flow | Avg (ms) | P50 | P95 | Max | StdDev | Planning avg | Buffers avg | Run 1 (cold) |'
\qecho '|---|---|---|---|---|---|---|---|---|---|---|'
SELECT format('| %s | %s | %s | %s | %s | %s | %s | %s | %s | %s | %s |',
       qid, api, CASE WHEN in_flow THEN 'yes' ELSE 'no (variant)' END,
       round(avg_ms::numeric, 3), round(p50_ms::numeric, 3), round(p95_ms::numeric, 3),
       round(max_ms::numeric, 3), round(sd_ms::numeric, 3),
       round(plan_avg_ms::numeric, 3), round(buf_avg::numeric, 0), round(first_ms::numeric, 3))
FROM perf_stats WHERE flow = 'POST' ORDER BY ord;
\qecho

\qecho '#### Flow summary (sum of queries marked "In flow" within the same run)'
\qecho
\qecho '| Flow | Queries | Runs | Avg exec (ms) | P50 | P95 | Max | Avg planning (ms) | Avg exec+planning (ms) |'
\qecho '|---|---|---|---|---|---|---|---|---|'
SELECT format('| %s | %s | %s | %s | %s | %s | %s | %s | %s |',
       i.flow,
       (SELECT string_agg(qid, ' + ' ORDER BY ord) FROM perf_q WHERE flow = i.flow AND in_flow),
       count(*),
       round(avg(i.exec_ms), 3),
       round((percentile_cont(0.5)  WITHIN GROUP (ORDER BY i.exec_ms))::numeric, 3),
       round((percentile_cont(0.95) WITHIN GROUP (ORDER BY i.exec_ms))::numeric, 3),
       round(max(i.exec_ms), 3),
       round(avg(i.plan_ms), 3),
       round(avg(i.exec_ms + i.plan_ms), 3))
FROM perf_iter i GROUP BY i.flow ORDER BY i.flow;
\qecho
\qecho '_Note: DB time only. It excludes API Gateway, Lambda start-up, DB connection/TLS and network, so measure end-to-end with Locust / CloudWatch separately._'

-- ต้องการเก็บค่าดิบทุกรอบเป็น CSV (client-side) เอา -- ออกจากบรรทัดล่างนี้
-- \copy (SELECT * FROM perf_run ORDER BY iter, qid) TO 'v6_stats_raw.csv' CSV HEADER

\pset format aligned
\pset tuples_only off
