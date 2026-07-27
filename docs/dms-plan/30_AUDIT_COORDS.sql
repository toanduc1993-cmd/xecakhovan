-- =====================================================================
-- RÀ SOÁT LỖI TOẠ ĐỘ ĐIỂM BÁN (chạy trên DB Lilog — CHỈ ĐỌC, an toàn)
-- Bối cảnh: toạ độ đang lưu ở res_address.lat/lng, mà res_address được
-- find_or_create theo (ward_id, line1) → NHIỀU KH DÙNG CHUNG 1 địa chỉ.
-- → Ghi toạ độ cho 1 KH sẽ đè lên mọi KH dùng chung địa chỉ đó.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) TỔNG QUAN: bao nhiêu KH thiếu toạ độ / có toạ độ
-- ---------------------------------------------------------------------
SELECT
    COUNT(*)                                                        AS tong_kh,
    COUNT(*) FILTER (WHERE c.address IS NULL)                       AS chua_gan_dia_chi,
    COUNT(*) FILTER (WHERE a.lat IS NULL OR a.lng IS NULL)          AS thieu_toa_do,
    COUNT(*) FILTER (WHERE a.lat IS NOT NULL AND a.lng IS NOT NULL) AS co_toa_do
FROM wh_customer c
LEFT JOIN res_address a ON a.id = c.address;


-- ---------------------------------------------------------------------
-- 2) ⚠ MẤU CHỐT: các bản ghi ĐỊA CHỈ bị NHIỀU KH DÙNG CHUNG
--    Nếu địa chỉ dùng chung mà CÓ toạ độ → mọi KH trong nhóm đang
--    mang CHUNG một toạ độ (nhiều khả năng SAI cho tất cả trừ 1).
-- ---------------------------------------------------------------------
SELECT
    a.id                                        AS address_id,
    a.ward_id,
    COALESCE(NULLIF(a.line1, ''), '(rỗng)')     AS line1,
    a.lat, a.lng,
    COUNT(c.id)                                 AS so_kh_dung_chung,
    (a.lat IS NOT NULL AND a.lng IS NOT NULL)   AS co_toa_do
FROM res_address a
JOIN wh_customer c ON c.address = a.id
GROUP BY a.id, a.ward_id, a.line1, a.lat, a.lng
HAVING COUNT(c.id) > 1
ORDER BY co_toa_do DESC, so_kh_dung_chung DESC
LIMIT 100;


-- ---------------------------------------------------------------------
-- 3) SỐ LIỆU TÓM TẮT MỨC ĐỘ HỎNG (con số để báo cáo)
--    "kh_toa_do_nghi_sai" = KH đang dùng chung địa chỉ CÓ toạ độ
--    → toạ độ của họ gần như chắc chắn là toạ độ của KH khác.
-- ---------------------------------------------------------------------
WITH shared AS (
    SELECT a.id, a.lat, a.lng, COUNT(c.id) AS n
    FROM res_address a
    JOIN wh_customer c ON c.address = a.id
    GROUP BY a.id, a.lat, a.lng
    HAVING COUNT(c.id) > 1
)
SELECT
    COUNT(*)                                                        AS so_dia_chi_dung_chung,
    SUM(n)                                                          AS so_kh_nam_trong_nhom_dung_chung,
    COUNT(*) FILTER (WHERE lat IS NOT NULL)                         AS dia_chi_dung_chung_CO_toa_do,
    COALESCE(SUM(n) FILTER (WHERE lat IS NOT NULL), 0)              AS kh_toa_do_NGHI_SAI
FROM shared;


-- ---------------------------------------------------------------------
-- 4) TOP nhóm nghiêm trọng nhất: 1 toạ độ bị gán cho nhiều KH nhất
--    (đây là các KH sẽ bị "kéo" về sai vị trí trên bản đồ/geofence)
-- ---------------------------------------------------------------------
SELECT
    a.id AS address_id, a.lat, a.lng,
    COUNT(c.id) AS so_kh,
    STRING_AGG(c.code || ' — ' || COALESCE(c.name, ''), ' | ' ORDER BY c.code) AS danh_sach_kh
FROM res_address a
JOIN wh_customer c ON c.address = a.id
WHERE a.lat IS NOT NULL AND a.lng IS NOT NULL
GROUP BY a.id, a.lat, a.lng
HAVING COUNT(c.id) > 1
ORDER BY COUNT(c.id) DESC
LIMIT 20;


-- ---------------------------------------------------------------------
-- 5) KH THIẾU TOẠ ĐỘ — danh sách để sale đi lấy lại (ưu tiên KH trong tuyến)
-- ---------------------------------------------------------------------
SELECT DISTINCT
    c.id, c.code, c.name, c.contact_number, c.address_raw
FROM wh_customer c
LEFT JOIN res_address a ON a.id = c.address
JOIN rt_route_line l ON l.customer = c.id AND l.active = true
WHERE a.lat IS NULL OR a.lng IS NULL
ORDER BY c.code
LIMIT 200;


-- ---------------------------------------------------------------------
-- 6) ĐẾM: trong số KH ĐANG THUỘC TUYẾN, bao nhiêu KH lỗi toạ độ
--    (đây mới là con số ảnh hưởng trực tiếp tới sale đi tuyến)
-- ---------------------------------------------------------------------
WITH in_route AS (
    SELECT DISTINCT l.customer AS id FROM rt_route_line l WHERE l.active = true
),
shared_addr AS (
    SELECT a.id FROM res_address a
    JOIN wh_customer c ON c.address = a.id
    GROUP BY a.id HAVING COUNT(c.id) > 1
)
SELECT
    COUNT(*)                                                         AS kh_trong_tuyen,
    COUNT(*) FILTER (WHERE a.lat IS NULL OR a.lng IS NULL)           AS thieu_toa_do,
    COUNT(*) FILTER (WHERE a.id IN (SELECT id FROM shared_addr)
                       AND a.lat IS NOT NULL)                        AS toa_do_nghi_sai_dung_chung,
    COUNT(*) FILTER (WHERE a.lat IS NOT NULL
                       AND a.id NOT IN (SELECT id FROM shared_addr)) AS toa_do_co_ve_OK
FROM in_route r
JOIN wh_customer c ON c.id = r.id
LEFT JOIN res_address a ON a.id = c.address;
