-- =============================================================================
--  RESET LỊCH SỬ TÍCH / TIÊU ĐIỂM — module Loyalty
-- =============================================================================
--  Mục đích : xóa sạch sổ cái điểm (tích + tiêu) và mọi trạng thái phái sinh từ
--             nó, đưa số dư mọi thành viên về 0 mà KHÔNG đụng tới cấu hình.
--
--  XÓA:
--    - loyalty_point_transaction     — sổ cái điểm (tích, tiêu, hết hạn, hoàn)
--    - loyalty_redemption            — lượt đổi quà + lượt trừ điểm vào đơn hàng
--    - loyalty_member_tier_history   — lịch sử thăng/giáng hạng (phái sinh từ sổ cái)
--    - loyalty_member_tier           — hạng hiện tại theo (thành viên × loại điểm)
--    - loyalty_member.tier           — cột hạng denormalize (set NULL)
--
--  GIỮ NGUYÊN (cấu hình, không phải lịch sử):
--    loyalty_member, loyalty_point_type, loyalty_tier, loyalty_program*,
--    loyalty_spend_policy*, loyalty_reward_item*
--
--  KHÔNG CẦN LÀM GÌ THÊM:
--    vw_loyalty_member_points, vw_loyalty_kpi, vw_loyalty_point_monthly,
--    vw_loyalty_point_balance_monthly, vw_loyalty_tier_history_monthly,
--    vw_loyalty_tier_snapshot — đều là VIEW thường (không phải materialized),
--    tự về 0 ngay sau khi xóa. Không có bảng cache số dư nào khác.
--
--  ⚠ CẢNH BÁO NGHIỆP VỤ — đọc trước khi chạy:
--    Redemption `mode = 'order_payment'` (trừ điểm để thanh toán đơn) có ghi kèm
--    1 dòng `sale_receivable` (category = 'LYTTT001', amount âm) và đã trừ vào
--    `sale_order.total_receivable` / `cod_amount`. Xóa lịch sử điểm KHÔNG tự hoàn
--    các dòng đó — đơn hàng vẫn giữ nguyên số tiền đã giảm nhưng mất dấu vết điểm.
--    → STEP 0.C đếm số dòng bị ảnh hưởng. STEP 5 là block TÙY CHỌN xử lý chúng.
--
--  QUY TRÌNH CHẠY:
--    1. Dừng worker loyalty + BullMQ scheduler (job hết hạn điểm / clear inactive
--       vẫn ghi transaction mới nếu đang chạy).
--    2. Chạy STEP 0 (chỉ đọc) → xem số liệu, quyết định phạm vi.
--    3. Chạy STEP 1 (backup) → STEP 2 (xóa) → STEP 3 (verify).
--    4. Bật lại worker.
--
--    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f reset_point_history.sql
-- =============================================================================


-- ─────────────────────────────────────────────────────────────────────────────
-- PHẠM VI XÓA
--   Để trống bảng dưới đây = xóa TOÀN BỘ chủ hàng.
--   Thêm id chủ hàng vào INSERT = chỉ xóa trong phạm vi các chủ hàng đó.
-- ─────────────────────────────────────────────────────────────────────────────
CREATE TEMP TABLE _scope_owner (owner INTEGER PRIMARY KEY) ON COMMIT PRESERVE ROWS;

-- INSERT INTO _scope_owner (owner) VALUES (1), (2);   -- ← bỏ comment nếu muốn giới hạn

-- Thành viên nằm trong phạm vi (dùng cho các bảng không có cột owner).
CREATE TEMP VIEW _scope_member AS
    SELECT m.id
      FROM loyalty_member m
     WHERE NOT EXISTS (SELECT 1 FROM _scope_owner)
        OR m.owner IN (SELECT owner FROM _scope_owner);


-- =============================================================================
-- STEP 0 — KIỂM TRA (chỉ đọc, không thay đổi gì)
-- =============================================================================

-- 0.A  Còn bảng nào khác tham chiếu tới sổ cái điểm ngoài loyalty_redemption?
--      Nếu kết quả có dòng lạ → dừng lại, rà soát trước khi xóa.
SELECT c.conrelid::regclass AS referencing_table,
       c.conname            AS constraint_name,
       pg_get_constraintdef(c.oid) AS definition
  FROM pg_constraint c
 WHERE c.contype = 'f'
   AND c.confrelid IN (
        'loyalty_point_transaction'::regclass,
        'loyalty_redemption'::regclass,
        'loyalty_member_tier'::regclass,
        'loyalty_member_tier_history'::regclass)
 ORDER BY 1, 2;

-- 0.B  Khối lượng dữ liệu sẽ bị xóa.
SELECT 'loyalty_point_transaction' AS table_name,
       COUNT(*)                    AS rows,
       MIN(created_at)             AS from_date,
       MAX(created_at)             AS to_date
  FROM loyalty_point_transaction
 WHERE member IN (SELECT id FROM _scope_member)
UNION ALL
SELECT 'loyalty_redemption', COUNT(*), MIN(created_at), MAX(created_at)
  FROM loyalty_redemption
 WHERE member IN (SELECT id FROM _scope_member)
UNION ALL
SELECT 'loyalty_member_tier_history', COUNT(*), MIN(changed_at), MAX(changed_at)
  FROM loyalty_member_tier_history
 WHERE member IN (SELECT id FROM _scope_member)
UNION ALL
SELECT 'loyalty_member_tier', COUNT(*), NULL, NULL
  FROM loyalty_member_tier
 WHERE member IN (SELECT id FROM _scope_member);

-- 0.C  ⚠ Các lượt TRỪ ĐIỂM VÀO ĐƠN HÀNG có dính tiền trên sale_order.
--      Nếu COUNT > 0: quyết định STEP 5 trước khi chạy STEP 2.
SELECT COUNT(*)                       AS order_payment_redemptions,
       COUNT(DISTINCT r.sale_order)   AS affected_orders,
       COALESCE(SUM(r.gift_value), 0) AS total_money_discounted
  FROM loyalty_redemption r
 WHERE r.mode = 'order_payment'
   AND r.status = 'done'
   AND r.member IN (SELECT id FROM _scope_member);

-- 0.D  Số dư điểm hiện tại (để đối chiếu sau khi xóa — mọi số phải về 0).
SELECT COUNT(*) AS members_with_points,
       COALESCE(SUM(balance), 0)   AS total_balance,
       COALESCE(SUM(available), 0) AS total_available
  FROM vw_loyalty_member_points
 WHERE member IN (SELECT id FROM _scope_member);


-- =============================================================================
-- STEP 1 — BACKUP (bắt buộc; đây là đường lùi duy nhất)
-- =============================================================================
--  Đổi hậu tố ngày trong tên schema cho mỗi lần chạy.
--  Backup nằm cùng database → phục hồi được bằng INSERT ... SELECT (STEP 4).
--  Muốn chắc hơn nữa: pg_dump -t 'loyalty_*' trước khi chạy file này.
-- -----------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS loyalty_archive_20260817;

CREATE TABLE loyalty_archive_20260817.loyalty_point_transaction AS
    SELECT * FROM loyalty_point_transaction
     WHERE member IN (SELECT id FROM _scope_member);

CREATE TABLE loyalty_archive_20260817.loyalty_redemption AS
    SELECT * FROM loyalty_redemption
     WHERE member IN (SELECT id FROM _scope_member);

CREATE TABLE loyalty_archive_20260817.loyalty_member_tier_history AS
    SELECT * FROM loyalty_member_tier_history
     WHERE member IN (SELECT id FROM _scope_member);

CREATE TABLE loyalty_archive_20260817.loyalty_member_tier AS
    SELECT * FROM loyalty_member_tier
     WHERE member IN (SELECT id FROM _scope_member);

-- Ảnh chụp hạng hiện tại trên loyalty_member (cột denormalize sẽ bị set NULL).
CREATE TABLE loyalty_archive_20260817.loyalty_member_tier_column AS
    SELECT id, tier FROM loyalty_member
     WHERE id IN (SELECT id FROM _scope_member) AND tier IS NOT NULL;

-- Ảnh chụp dòng thu-khác sinh ra bởi trừ điểm vào đơn (phục vụ đối soát STEP 5).
CREATE TABLE loyalty_archive_20260817.sale_receivable_loyalty AS
    SELECT sr.*
      FROM sale_receivable sr
     WHERE sr.category = 'LYTTT001'
       AND sr.id IN (
            SELECT (r.meta->>'receivable_id')::INTEGER
              FROM loyalty_redemption r
             WHERE r.mode = 'order_payment'
               AND r.meta ? 'receivable_id'
               AND r.member IN (SELECT id FROM _scope_member));

-- Đối chiếu số dòng backup với STEP 0.B trước khi sang STEP 2.
SELECT 'loyalty_point_transaction'   AS table_name, COUNT(*) FROM loyalty_archive_20260817.loyalty_point_transaction
UNION ALL SELECT 'loyalty_redemption',            COUNT(*) FROM loyalty_archive_20260817.loyalty_redemption
UNION ALL SELECT 'loyalty_member_tier_history',   COUNT(*) FROM loyalty_archive_20260817.loyalty_member_tier_history
UNION ALL SELECT 'loyalty_member_tier',           COUNT(*) FROM loyalty_archive_20260817.loyalty_member_tier
UNION ALL SELECT 'loyalty_member.tier (column)',  COUNT(*) FROM loyalty_archive_20260817.loyalty_member_tier_column
UNION ALL SELECT 'sale_receivable (LYTTT001)',    COUNT(*) FROM loyalty_archive_20260817.sale_receivable_loyalty;


-- =============================================================================
-- STEP 2 — XÓA (1 transaction duy nhất, all-or-nothing)
-- =============================================================================
BEGIN;

-- Khóa bảng để không có worker/đơn hàng nào chen ngang ghi transaction mới.
LOCK TABLE loyalty_point_transaction, loyalty_redemption,
           loyalty_member_tier, loyalty_member_tier_history
      IN SHARE ROW EXCLUSIVE MODE;

-- 2.1  Lượt đổi quà / trừ điểm vào đơn.
--      Xóa TRƯỚC sổ cái: loyalty_redemption.point_tx là FK → point_transaction
--      (ON DELETE SET NULL, nhưng xóa theo thứ tự này thì không phát sinh update thừa).
DELETE FROM loyalty_redemption
 WHERE member IN (SELECT id FROM _scope_member);

-- 2.2  Sổ cái điểm — nguồn sự thật của toàn bộ số dư.
DELETE FROM loyalty_point_transaction
 WHERE member IN (SELECT id FROM _scope_member);

-- 2.3  Lịch sử thăng/giáng hạng (phái sinh từ 2.2).
DELETE FROM loyalty_member_tier_history
 WHERE member IN (SELECT id FROM _scope_member);

-- 2.4  Hạng hiện tại theo (thành viên × loại điểm).
--      ledger.recompute_tier() sẽ tự INSERT lại khi có giao dịch điểm mới.
DELETE FROM loyalty_member_tier
 WHERE member IN (SELECT id FROM _scope_member);

-- 2.5  Cột hạng denormalize trên loyalty_member.
UPDATE loyalty_member
   SET tier = NULL
 WHERE id IN (SELECT id FROM _scope_member)
   AND tier IS NOT NULL;

-- 2.6  Kiểm tra ngay trong transaction — sai là ROLLBACK, không COMMIT nửa vời.
DO $$
DECLARE
    n_tx    BIGINT;
    n_red   BIGINT;
    n_tier  BIGINT;
    n_hist  BIGINT;
    n_bal   NUMERIC;
BEGIN
    SELECT COUNT(*) INTO n_tx   FROM loyalty_point_transaction   WHERE member IN (SELECT id FROM _scope_member);
    SELECT COUNT(*) INTO n_red  FROM loyalty_redemption          WHERE member IN (SELECT id FROM _scope_member);
    SELECT COUNT(*) INTO n_tier FROM loyalty_member_tier         WHERE member IN (SELECT id FROM _scope_member);
    SELECT COUNT(*) INTO n_hist FROM loyalty_member_tier_history WHERE member IN (SELECT id FROM _scope_member);
    SELECT COALESCE(SUM(balance), 0) INTO n_bal FROM vw_loyalty_member_points
     WHERE member IN (SELECT id FROM _scope_member);

    IF n_tx <> 0 OR n_red <> 0 OR n_tier <> 0 OR n_hist <> 0 OR n_bal <> 0 THEN
        RAISE EXCEPTION
            'Xóa chưa sạch — tx=% redemption=% member_tier=% tier_history=% balance=%',
            n_tx, n_red, n_tier, n_hist, n_bal;
    END IF;

    RAISE NOTICE 'OK: lịch sử tích/tiêu điểm đã xóa sạch trong phạm vi đã chọn.';
END $$;

COMMIT;
-- ROLLBACK;   -- ← dùng thay COMMIT nếu chỉ muốn chạy thử (dry-run)


-- =============================================================================
-- STEP 3 — VERIFY sau COMMIT
-- =============================================================================
SELECT COUNT(*) AS remaining_transactions FROM loyalty_point_transaction;
SELECT COUNT(*) AS remaining_redemptions  FROM loyalty_redemption;

-- Mọi số dư phải = 0 (view tự tính lại, không cần refresh).
SELECT COUNT(*)                   AS rows,
       COALESCE(SUM(balance), 0)  AS total_balance,
       COALESCE(SUM(available), 0)AS total_available
  FROM vw_loyalty_member_points;

-- Dashboard KPI phải rỗng/0.
SELECT * FROM vw_loyalty_kpi;

-- Thu hồi dung lượng + cập nhật thống kê (chạy NGOÀI transaction).
VACUUM (ANALYZE) loyalty_point_transaction;
VACUUM (ANALYZE) loyalty_redemption;
VACUUM (ANALYZE) loyalty_member_tier;
VACUUM (ANALYZE) loyalty_member_tier_history;

-- (Tùy chọn) Đưa sequence id về đầu. CHỈ làm khi xóa TOÀN BỘ, không giới hạn
-- phạm vi — nếu không sẽ đụng id đang tồn tại.
-- SELECT setval(pg_get_serial_sequence('loyalty_point_transaction', 'id'), 1, false);
-- SELECT setval(pg_get_serial_sequence('loyalty_redemption', 'id'), 1, false);
-- SELECT setval(pg_get_serial_sequence('loyalty_member_tier', 'id'), 1, false);
-- SELECT setval(pg_get_serial_sequence('loyalty_member_tier_history', 'id'), 1, false);


-- =============================================================================
-- STEP 4 — PHỤC HỒI từ backup (chỉ chạy khi cần lùi lại)
-- =============================================================================
-- BEGIN;
-- INSERT INTO loyalty_point_transaction   SELECT * FROM loyalty_archive_20260817.loyalty_point_transaction;
-- INSERT INTO loyalty_redemption          SELECT * FROM loyalty_archive_20260817.loyalty_redemption;
-- INSERT INTO loyalty_member_tier         SELECT * FROM loyalty_archive_20260817.loyalty_member_tier;
-- INSERT INTO loyalty_member_tier_history SELECT * FROM loyalty_archive_20260817.loyalty_member_tier_history;
-- UPDATE loyalty_member m SET tier = b.tier
--   FROM loyalty_archive_20260817.loyalty_member_tier_column b WHERE b.id = m.id;
-- -- Kéo sequence vượt qua id lớn nhất vừa phục hồi.
-- SELECT setval(pg_get_serial_sequence('loyalty_point_transaction', 'id'),   COALESCE((SELECT MAX(id) FROM loyalty_point_transaction), 1));
-- SELECT setval(pg_get_serial_sequence('loyalty_redemption', 'id'),          COALESCE((SELECT MAX(id) FROM loyalty_redemption), 1));
-- SELECT setval(pg_get_serial_sequence('loyalty_member_tier', 'id'),         COALESCE((SELECT MAX(id) FROM loyalty_member_tier), 1));
-- SELECT setval(pg_get_serial_sequence('loyalty_member_tier_history', 'id'), COALESCE((SELECT MAX(id) FROM loyalty_member_tier_history), 1));
-- COMMIT;

-- Chỉ xóa backup khi đã nghiệm thu xong:
-- DROP SCHEMA loyalty_archive_20260817 CASCADE;


-- =============================================================================
-- STEP 5 — TÙY CHỌN: dọn dấu vết TRỪ ĐIỂM VÀO ĐƠN HÀNG bên sale
-- =============================================================================
--  ⚠ Block này ĐỘNG VÀO SỐ TIỀN CỦA ĐƠN HÀNG — dữ liệu tài chính.
--    Chỉ chạy khi đã thống nhất với nghiệp vụ kế toán. Mặc định: KHÔNG chạy,
--    để nguyên đơn hàng đúng như số tiền khách đã thanh toán trên thực tế.
--
--    Chạy block này = hoàn nguyên đơn về giá trước khi trừ điểm: xóa dòng
--    thu-khác 'LYTTT001' rồi tính lại total_receivable theo đúng công thức của
--    lib/order_payment.js (total_cost + SUM(receivable) − discount).
--    Cột cod_amount KHÔNG tự tính lại được từ SQL — kiểm tra tay các đơn COD.
-- -----------------------------------------------------------------------------
-- BEGIN;
--
-- CREATE TEMP TABLE _rev_orders AS
--     SELECT DISTINCT order_id FROM loyalty_archive_20260817.sale_receivable_loyalty;
--
-- DELETE FROM sale_receivable
--  WHERE id IN (SELECT id FROM loyalty_archive_20260817.sale_receivable_loyalty);
--
-- UPDATE sale_order o
--    SET total_receivable = ROUND(
--            COALESCE(o.total_cost, 0)
--          + COALESCE((SELECT SUM(sr.amount) FROM sale_receivable sr WHERE sr.order_id = o.id), 0)
--          - COALESCE(o.discount, 0), 2)
--  WHERE o.id IN (SELECT order_id FROM _rev_orders);
--
-- -- Đơn COD cần đối chiếu tay: cod_amount đã bị trừ theo số tiền quy đổi từ điểm.
-- SELECT o.id, o.code, o.payment_method, o.cod_amount, o.total_receivable
--   FROM sale_order o
--  WHERE o.id IN (SELECT order_id FROM _rev_orders)
--    AND o.payment_method = 1;   -- PAYMENT_COD (modules/loyalty/lib/order_payment.js:11)
--
-- COMMIT;
