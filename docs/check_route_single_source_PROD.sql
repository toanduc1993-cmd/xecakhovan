-- ============================================================================
-- CHẨN ĐOÁN nguồn tuyến trên PROD — phục vụ refactor "single source rt.*"
-- (branch route/single-source: today_route/routes đọc thẳng rt.*).
-- Chạy trên DB PROD (psql/pgAdmin). Đổi :SM = id user cần kiểm (vd 589).
-- TẤT CẢ chỉ SELECT — KHÔNG ghi/sửa gì.
-- ============================================================================

\set SM 589   -- ← đổi id user cần kiểm ở đây (psql). pgAdmin: thay 589 bên dưới.

-- 1) PROD đã có migration 003 (rt_route.unlimited/visit_weekdays/region) chưa?
--    Mong đợi: trả 3 dòng. Nếu rỗng → prod CHƯA chạy 1779000000003_rt-route-fields
--    → code single-source sẽ lỗi thiếu cột, cần migrate trước.
SELECT 'cot_rt_route' AS check, column_name
FROM information_schema.columns
WHERE table_name = 'rt_route' AND column_name IN ('unlimited','visit_weekdays','region')
ORDER BY column_name;

-- 2) User có tồn tại không
SELECT 'account' AS check, id, username, name FROM account WHERE id = :SM;

-- 3) Phân công tuyến của user trong rt_route_assignment (kèm hiệu lực hôm nay)
SELECT 'rt_assignment' AS check, a.id, a.route, a.from_date, a.to_date,
       ((a.from_date IS NULL OR a.from_date <= CURRENT_DATE)
        AND (a.to_date IS NULL OR a.to_date >= CURRENT_DATE)) AS effective_today
FROM rt_route_assignment a WHERE a.saleman = :SM;

-- 4) Cấu hình tuyến của user (active/unlimited/visit_weekdays)
SELECT 'rt_route_cfg' AS check, r.id, r.code, r.name, r.active, r.unlimited, r.visit_weekdays
FROM rt_route r
WHERE r.id IN (SELECT route FROM rt_route_assignment WHERE saleman = :SM);

-- 5) Số line ACTIVE thuộc các tuyến của user (đây là nguồn KH cho read-through)
SELECT 'rt_lines_active' AS check, count(*) AS active_lines
FROM rt_route_line l
WHERE l.active = true
  AND l.route IN (SELECT route FROM rt_route_assignment WHERE saleman = :SM);

-- 6) Nguồn CŨ bt_saleman_route của user: số KH theo từng ngày (2..8)
SELECT 'bt_saleman_route_byday' AS check, day_of_week, count(DISTINCT customer_id) AS kh
FROM bt_saleman_route WHERE saleman_id = :SM
GROUP BY day_of_week ORDER BY day_of_week;

-- 7) ĐỐI CHIẾU read-through (rt.*) — số KH suy theo ngày, mô phỏng logic effectiveLineDays:
--    unlimited → mọi ngày; line có weekdays → weekdays đó (giao visit_weekdays nếu tuyến có);
--    line trống → visit_weekdays cấp tuyến nếu có, ngược lại mọi ngày.
--    So cột kh_rt với mục (6). KHỚP = read-through cho ra đúng như nguồn cũ.
WITH eff AS (
  SELECT l.id AS line_id, l.customer, l.weekdays AS line_wd, r.unlimited, r.visit_weekdays AS route_wd
  FROM rt_route_line l
  JOIN rt_route r ON r.id = l.route AND r.active = true
  JOIN rt_route_assignment a ON a.route = l.route AND a.saleman = :SM
  WHERE l.active = true
    AND (a.from_date IS NULL OR a.from_date <= CURRENT_DATE)
    AND (a.to_date IS NULL OR a.to_date >= CURRENT_DATE)
),
days AS (
  SELECT customer, d::int AS dow
  FROM eff,
  LATERAL jsonb_array_elements_text(
    CASE
      WHEN unlimited THEN '[2,3,4,5,6,7,8]'::jsonb
      WHEN line_wd IS NULL OR line_wd = '[]'::jsonb OR line_wd @> '0' THEN
        CASE WHEN route_wd IS NOT NULL AND route_wd <> '[]'::jsonb AND NOT (route_wd @> '0')
             THEN route_wd ELSE '[2,3,4,5,6,7,8]'::jsonb END
      ELSE line_wd
    END
  ) d
  -- nếu line có weekdays riêng VÀ tuyến có visit_weekdays → chỉ giữ ngày giao nhau
  WHERE NOT (
    line_wd IS NOT NULL AND line_wd <> '[]'::jsonb AND NOT (line_wd @> '0')
    AND route_wd IS NOT NULL AND route_wd <> '[]'::jsonb AND NOT (route_wd @> '0')
    AND NOT (route_wd @> to_jsonb(d::int))
  )
)
SELECT 'read_through_byday' AS check, dow AS day_of_week, count(DISTINCT customer) AS kh_rt
FROM days GROUP BY dow ORDER BY dow;

-- ============================================================================
-- 8) PHẠM VI B4 (di trú) TOÀN PROD: salesmen có bt_saleman_route NHƯNG CHƯA có
--    rt_route_assignment → đây là data MỒ CÔI cần di trú sang rt.* (B4).
--    Nếu rỗng → rt.* đã đủ, B4 không cần. Nếu có → liệt kê + số dòng.
-- ============================================================================
SELECT 'B4_orphan_salesmen' AS check, b.saleman_id, count(*) AS bt_rows
FROM bt_saleman_route b
WHERE NOT EXISTS (SELECT 1 FROM rt_route_assignment a WHERE a.saleman = b.saleman_id)
GROUP BY b.saleman_id ORDER BY bt_rows DESC;

-- 9) Tổng quan đối chiếu toàn hệ thống (số bản ghi mỗi nguồn)
SELECT 'tong_quan' AS check, 'rt_route' AS bang, count(*) AS n FROM rt_route
UNION ALL SELECT 'tong_quan','rt_route_assignment', count(*) FROM rt_route_assignment
UNION ALL SELECT 'tong_quan','rt_route_line_active', count(*) FROM rt_route_line WHERE active = true
UNION ALL SELECT 'tong_quan','bt_saleman_route', count(*) FROM bt_saleman_route
UNION ALL SELECT 'tong_quan','salesmen_rt_assignment', count(DISTINCT saleman) FROM rt_route_assignment
UNION ALL SELECT 'tong_quan','salesmen_bt_route', count(DISTINCT saleman_id) FROM bt_saleman_route;
