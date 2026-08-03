const { DATATYPES, Model } = require('template-core').models;
const auth = require('../auth');

/**
 * vw_bt_collection_detail — 1 row / line phân bổ tiền thu.
 *
 * Base data cho dashboard "Báo cáo đối soát KPI BTNet". Hai loại chứng từ (doc_type):
 *   - 'PCN'      : line lia_customer_payment_detail phân bổ vào 1 phiếu công nợ (sale_liability).
 *   - 'TRA_HANG' : line thanh toán TRẢ HÀNG — trỏ về sale_order_return qua detail.reference.
 *                  Tiền thu ghi số ÂM để trừ vào tiền thu trong kỳ.
 *
 * ── NGÀY GHI NHẬN (effective_date) ──────────────────────────────────────────
 *   - PTT thường     : ngày chứng từ của chính phiếu thu (lia_customer_payment.effective_date).
 *   - PTT trả trước  : ngày chứng từ của PHIẾU CÔNG NỢ (sale_liability.effective_date — tức
 *                      ngày xuất kho thực tế). Tiền đã nhận trước khi có hàng không được tính
 *                      vào kỳ nhận tiền, mà vào kỳ phát sinh công nợ.
 *                      Nhận diện trả trước = mã phiếu có hậu tố '-TT' (sinh bởi
 *                      lia.customer.payment.pay_order — "Thanh toán trước / đặt cọc").
 *                      Phần trả trước CHƯA gán PCN có sale_liability = 0 → bị filter loại,
 *                      đúng yêu cầu "chưa thanh toán cho PCN thì không vào báo cáo".
 *   - Thanh toán trả hàng : ngày chứng từ của phiếu thu trả hàng.
 *
 * ── 3 CẶP NHÓM ĐỐI SOÁT (thu_c1_* / thu_c2_* / thu_c3_*) ────────────────────
 * Mỗi cặp phủ hết 100% tiền thu nên TỔNG 3 CẶP PHẢI BẰNG NHAU — đó là phép đối soát:
 *   Cặp 1: Combo / Bậc thang / Chưa phân loại
 *          Combo suy từ product_combo. Line vừa combo vừa bậc thang → tính Combo
 *          (bậc thang chỉ nhận line NOT combo) nên cặp 1 luôn khớp tuyệt đối.
 *   Cặp 2: G20 (is_oem) / Phân phối (is_other) / Chưa phân loại
 *          KHÔNG áp ưu tiên ngầm ở đây: sản phẩm bật cả 2 cờ được chặn tại khâu cấu hình
 *          (bt.product.category._assert_group_exclusive). Nếu dữ liệu cũ còn bật cả 2 thì
 *          tổng cặp 2 sẽ LỚN HƠN 2 cặp kia — cố tình để lệch lộ ra cho nghiệp vụ sửa nguồn,
 *          không che bằng ưu tiên.
 *   Cặp 3: Tính KPI / Không tính KPI / Chưa phân loại
 *          bt_product_category.is_kpi tri-state: true / false / NULL(chưa khai báo).
 *
 * ── TƯƠNG THÍCH KPI ─────────────────────────────────────────────────────────
 * Nhóm cũ (dt_combo/dt_bac_thang/dt_oem/dt_khac/dt_chua_phan_loai + thu_* tương ứng) GIỮ
 * NGUYÊN ngữ nghĩa: đa-nhãn, chỉ tính chứng từ PCN, KHÔNG cộng phiếu trả hàng. modules/kpi
 * (auto_metrics.js) đang đọc các cột này để tính KPI doanh số — đổi nghĩa sẽ lệch KPI.
 * Row 'TRA_HANG' để 0 cho toàn bộ nhóm cũ; chỉ 9 cột thu_c*_ mới có số trả hàng.
 *
 * ── PHÂN BỔ ROW-BASED (giữ như trước) ───────────────────────────────────────
 *   - amount (H), dt_*: chỉ ghi vào row của LẦN THU MỚI NHẤT của mỗi PCN (rn_desc=1),
 *     các lần thu trước = 0 → SUM trong kỳ KHÔNG double-count PCN.
 *   - amount_display, dt_*_display: lặp giá trị trên MỌI row → dùng cho bảng chi tiết.
 *   - collected_amount (M), thu_*: per row, theo từng lần thu.
 *     thu_X = dt_X_full * detail.amount / liability.amount.
 *   - debt (N): số dư PCN lũy kế SAU khi cộng dồn lần thu của row.
 *
 * Filter: chỉ payment_detail.sale_liability > 0 (bỏ đặt cọc chưa gán, hoàn tiền, kết chuyển
 * tài khoản) cho nhánh PCN; nhánh trả hàng lấy đúng line khớp mã sale_order_return.
 * Phiếu thu deleted=true không xuất hiện.
 *
 * Pattern: VIEW thường (không materialized). Nếu performance không đạt,
 * upgrade sang MV + refresh scheduled.
 */
class BtdCollectionDetail extends Model {
    constructor(db) {
        super('vw_bt_collection_detail', {
            payment_detail_id:  { pk: true, datatype: DATATYPES.INTEGER, label: 'ID line thu' },
            doc_type:           { datatype: DATATYPES.STRING, label: 'Loại chứng từ' },
            payment_id:         { datatype: DATATYPES.INTEGER, label: 'ID phiếu thu', relationship: { model: 'lia.customer.payment' } },
            payment_code:       { datatype: DATATYPES.STRING, label: 'Mã phiếu thu' },
            liability_id:       { datatype: DATATYPES.INTEGER, label: 'ID phiếu công nợ', relationship: { model: 'sale.liability' } },
            liability_code:     { datatype: DATATYPES.STRING, label: 'Mã phiếu công nợ' },
            return_code:        { datatype: DATATYPES.STRING, label: 'Mã phiếu trả hàng' },
            effective_date:     { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày ghi nhận' },
            sale_order_id:      { datatype: DATATYPES.INTEGER, label: 'ID đơn bán', relationship: { model: 'sale.order' } },
            order_code:         { datatype: DATATYPES.STRING, label: 'Mã đơn hàng' },
            inventory_code:     { datatype: DATATYPES.STRING, label: 'Phiếu xuất' },
            customer:           { datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: { model: 'wh.customer' } },
            customer_code:      { datatype: DATATYPES.STRING, label: 'Mã KH' },
            customer_name:      { datatype: DATATYPES.STRING, label: 'Tên KH' },
            support:            { datatype: DATATYPES.INTEGER, label: 'Sale', relationship: { model: 'res.party' } },
            sale_name:          { datatype: DATATYPES.STRING, label: 'Tên Sale' },
            owner:              { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            amount:             { datatype: DATATYPES.FLOAT, label: 'Giá trị PX (H, sum)' },
            amount_display:     { datatype: DATATYPES.FLOAT, label: 'Giá trị PX (H)' },
            collected_amount:   { datatype: DATATYPES.FLOAT, label: 'Thu tiền (M)' },
            debt:               { datatype: DATATYPES.FLOAT, label: 'Còn lại (N)' },
            dt_combo:           { datatype: DATATYPES.FLOAT, label: 'DT Combo (sum)' },
            dt_bac_thang:       { datatype: DATATYPES.FLOAT, label: 'DT Bậc thang (sum)' },
            dt_oem:             { datatype: DATATYPES.FLOAT, label: 'DT OEM (sum)' },
            dt_khac:            { datatype: DATATYPES.FLOAT, label: 'DT Khác (sum)' },
            dt_chua_phan_loai:  { datatype: DATATYPES.FLOAT, label: 'DT Chưa phân loại (sum)' },
            dt_combo_display:           { datatype: DATATYPES.FLOAT, label: 'DT Combo' },
            dt_bac_thang_display:       { datatype: DATATYPES.FLOAT, label: 'DT Bậc thang' },
            dt_oem_display:             { datatype: DATATYPES.FLOAT, label: 'DT OEM' },
            dt_khac_display:            { datatype: DATATYPES.FLOAT, label: 'DT Khác' },
            dt_chua_phan_loai_display:  { datatype: DATATYPES.FLOAT, label: 'DT Chưa phân loại' },
            thu_combo:          { datatype: DATATYPES.FLOAT, label: 'Thu Combo' },
            thu_bac_thang:      { datatype: DATATYPES.FLOAT, label: 'Thu Bậc thang' },
            thu_oem:            { datatype: DATATYPES.FLOAT, label: 'Thu OEM' },
            thu_khac:           { datatype: DATATYPES.FLOAT, label: 'Thu Khác' },
            thu_chua_phan_loai: { datatype: DATATYPES.FLOAT, label: 'Thu Chưa phân loại' },
            //Cặp 1 — Combo / Bậc thang / Chưa phân loại
            thu_c1_combo:            { datatype: DATATYPES.FLOAT, label: 'Thu Combo' },
            thu_c1_bac_thang:        { datatype: DATATYPES.FLOAT, label: 'Thu Bậc thang' },
            thu_c1_chua_phan_loai:   { datatype: DATATYPES.FLOAT, label: 'Thu Chưa phân loại (Combo/Bậc thang)' },
            //Cặp 2 — G20 / Phân phối / Chưa phân loại
            thu_c2_g20:              { datatype: DATATYPES.FLOAT, label: 'Thu G20' },
            thu_c2_phan_phoi:        { datatype: DATATYPES.FLOAT, label: 'Thu Phân phối' },
            thu_c2_chua_phan_loai:   { datatype: DATATYPES.FLOAT, label: 'Thu Chưa phân loại (G20/Phân phối)' },
            //Cặp 3 — Tính KPI / Không tính KPI / Chưa phân loại
            thu_c3_kpi:              { datatype: DATATYPES.FLOAT, label: 'Thu Tính KPI' },
            thu_c3_khong_kpi:        { datatype: DATATYPES.FLOAT, label: 'Thu Không tính KPI' },
            thu_c3_chua_phan_loai:   { datatype: DATATYPES.FLOAT, label: 'Thu Chưa phân loại (KPI)' },
        }, db);
        this.name = 'btd.collection.detail';
        this._depends_on = [
            'bt.product.category',
            'sale.liability', 'sale.liability.line', 'sale.order.line',
            'product.combo',
            'sale.order.return', 'sale.order.return.line',
            'lia.customer.payment', 'lia.customer.payment_detail',
        ];
    }

    async _drop() {}

    async init() {
        const text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        WITH liab AS (
            SELECT l.*,
                   CASE WHEN l.amount::text = 'NaN' THEN 0 ELSE COALESCE(l.amount, 0) END AS amount_safe
            FROM sale_liability l
            WHERE l.effective_date IS NOT NULL
        ),
        line_class AS (
            SELECT ll.liability,
                   CASE
                       WHEN (ll.price - COALESCE(ll.discount, 0))::text = 'NaN' OR ll.quantity::text = 'NaN' THEN 0
                       ELSE (ll.price - COALESCE(ll.discount, 0)) * ll.quantity * (1 + COALESCE(ll.vat, 0) / 100)
                   END AS line_value,
                   (ll.order_line_id IS NOT NULL
                    AND EXISTS (SELECT 1 FROM product_combo pc WHERE pc.product = sol.product)) AS is_combo,
                   COALESCE(map_self.is_oem, false)       AS is_oem,
                   COALESCE(map_self.is_other, false)     AS is_khac,
                   COALESCE(map_self.is_bac_thang, false) AS is_bac_thang,
                   map_self.is_kpi                        AS is_kpi
            FROM sale_liability_line ll
            LEFT JOIN sale_order_line sol ON sol.id = ll.order_line_id
            LEFT JOIN product p_self ON p_self.code = ll.code
            LEFT JOIN bt_product_category map_self ON map_self.id = p_self.id
        ),
        breakdown AS (
            SELECT liability,
                   SUM(CASE WHEN is_combo     THEN line_value ELSE 0 END) AS dt_combo,
                   SUM(CASE WHEN is_bac_thang AND NOT is_combo THEN line_value ELSE 0 END) AS dt_bac_thang,
                   SUM(CASE WHEN is_oem       THEN line_value ELSE 0 END) AS dt_oem,
                   SUM(CASE WHEN is_khac      THEN line_value ELSE 0 END) AS dt_khac,
                   SUM(CASE WHEN NOT (is_combo OR is_oem OR is_khac OR is_bac_thang)
                            THEN line_value ELSE 0 END)                   AS dt_chua_phan_loai,
                   -- Cặp 1: Combo thắng Bậc thang -> 3 nhóm phủ kín, không chồng.
                   SUM(CASE WHEN is_combo THEN line_value ELSE 0 END)                        AS c1_combo,
                   SUM(CASE WHEN is_bac_thang AND NOT is_combo THEN line_value ELSE 0 END)   AS c1_bac_thang,
                   SUM(CASE WHEN NOT is_combo AND NOT is_bac_thang THEN line_value ELSE 0 END) AS c1_chua_phan_loai,
                   -- Cặp 2: không áp ưu tiên; loại trừ được đảm bảo tại khâu cấu hình.
                   SUM(CASE WHEN is_oem  THEN line_value ELSE 0 END)                         AS c2_g20,
                   SUM(CASE WHEN is_khac THEN line_value ELSE 0 END)                         AS c2_phan_phoi,
                   SUM(CASE WHEN NOT is_oem AND NOT is_khac THEN line_value ELSE 0 END)      AS c2_chua_phan_loai,
                   -- Cặp 3: tri-state is_kpi -> phủ kín tuyệt đối.
                   SUM(CASE WHEN is_kpi IS TRUE  THEN line_value ELSE 0 END)                 AS c3_kpi,
                   SUM(CASE WHEN is_kpi IS FALSE THEN line_value ELSE 0 END)                 AS c3_khong_kpi,
                   SUM(CASE WHEN is_kpi IS NULL  THEN line_value ELSE 0 END)                 AS c3_chua_phan_loai
            FROM line_class
            GROUP BY liability
        ),
        payments AS (
            SELECT
                cd.id            AS detail_id,
                cd.payment       AS payment_id,
                cd.sale_liability,
                cd.amount        AS detail_amount,
                p.effective_date AS payment_date,
                p.code           AS payment_code,
                -- Hậu tố '-TT' = phiếu thanh toán TRẢ TRƯỚC (lia.customer.payment.pay_order).
                (p.code LIKE '%-TT') AS is_prepaid,
                ROW_NUMBER() OVER (
                    PARTITION BY cd.sale_liability
                    ORDER BY p.effective_date DESC, p.id DESC, cd.id DESC
                ) AS rn_desc,
                SUM(cd.amount) OVER (
                    PARTITION BY cd.sale_liability
                    ORDER BY p.effective_date, p.id, cd.id
                    ROWS UNBOUNDED PRECEDING
                ) AS cum_collected
            FROM lia_customer_payment_detail cd
            JOIN lia_customer_payment p ON p.id = cd.payment
            WHERE cd.sale_liability > 0
              AND p.deleted = false
              AND p.effective_date IS NOT NULL
        ),
        -- ── Nhánh TRẢ HÀNG ────────────────────────────────────────────────────
        -- Nhận diện theo cấu trúc (detail.reference khớp mã sale_order_return) chứ không
        -- theo tiền tố mã phiếu: phiếu thu âm còn dùng cho 'Chi từ tài khoản' (WITHDRAW),
        -- hoàn tiền theo đơn (DH.*) và kết chuyển tài khoản — những line đó KHÔNG phải trả hàng.
        return_line_class AS (
            SELECT rl.order_return_id,
                   CASE
                       WHEN (rl.price - COALESCE(rl.discount, 0))::text = 'NaN' OR rl.quantity_return::text = 'NaN' THEN 0
                       ELSE (rl.price - COALESCE(rl.discount, 0)) * rl.quantity_return * (1 + COALESCE(rl.vat, 0) / 100)
                   END AS line_value,
                   EXISTS (SELECT 1 FROM product_combo pc WHERE pc.product = rl.product) AS is_combo,
                   COALESCE(rm.is_oem, false)       AS is_oem,
                   COALESCE(rm.is_other, false)     AS is_khac,
                   COALESCE(rm.is_bac_thang, false) AS is_bac_thang,
                   rm.is_kpi                        AS is_kpi
            FROM sale_order_return_line rl
            LEFT JOIN bt_product_category rm ON rm.id = rl.product
        ),
        return_breakdown AS (
            SELECT order_return_id,
                   SUM(line_value) AS dt_total,
                   SUM(CASE WHEN is_combo THEN line_value ELSE 0 END)                        AS c1_combo,
                   SUM(CASE WHEN is_bac_thang AND NOT is_combo THEN line_value ELSE 0 END)   AS c1_bac_thang,
                   SUM(CASE WHEN NOT is_combo AND NOT is_bac_thang THEN line_value ELSE 0 END) AS c1_chua_phan_loai,
                   SUM(CASE WHEN is_oem  THEN line_value ELSE 0 END)                         AS c2_g20,
                   SUM(CASE WHEN is_khac THEN line_value ELSE 0 END)                         AS c2_phan_phoi,
                   SUM(CASE WHEN NOT is_oem AND NOT is_khac THEN line_value ELSE 0 END)      AS c2_chua_phan_loai,
                   SUM(CASE WHEN is_kpi IS TRUE  THEN line_value ELSE 0 END)                 AS c3_kpi,
                   SUM(CASE WHEN is_kpi IS FALSE THEN line_value ELSE 0 END)                 AS c3_khong_kpi,
                   SUM(CASE WHEN is_kpi IS NULL  THEN line_value ELSE 0 END)                 AS c3_chua_phan_loai
            FROM return_line_class
            GROUP BY order_return_id
        ),
        return_payments AS (
            SELECT cd.id            AS detail_id,
                   cd.payment       AS payment_id,
                   p.code           AS payment_code,
                   p.effective_date AS payment_date,
                   -- Dấu của detail trong dữ liệu cũ không nhất quán (có row dương, có row âm)
                   -- trong khi phiếu luôn là phiếu CHI (payment.amount < 0) -> chuẩn hoá về ÂM.
                   -ABS(cd.amount)  AS refund_amount,
                   r.id             AS return_id,
                   r.code           AS return_code,
                   r.order_id       AS sale_order_id,
                   r.order_code     AS order_code,
                   r.customer       AS customer,
                   r.inventory      AS inventory,
                   r.amount         AS return_amount
            FROM lia_customer_payment_detail cd
            JOIN lia_customer_payment p ON p.id = cd.payment
            JOIN sale_order_return r ON r.code = cd.reference
            WHERE cd.sale_liability = 0
              AND p.amount < 0
              AND p.deleted = false
              AND p.effective_date IS NOT NULL
        )
        SELECT
            pd.detail_id                       AS payment_detail_id,
            'PCN'::text                        AS doc_type,
            pd.payment_id                      AS payment_id,
            pd.payment_code                    AS payment_code,
            l.id                               AS liability_id,
            l.code                             AS liability_code,
            NULL::character varying            AS return_code,
            -- Trả trước: ghi nhận theo ngày chứng từ PCN (ngày xuất kho thực tế).
            CASE WHEN pd.is_prepaid THEN l.effective_date ELSE pd.payment_date END AS effective_date,
            l.sale_order                       AS sale_order_id,
            so.code                            AS order_code,
            inv.code                           AS inventory_code,
            so.customer                        AS customer,
            c.code                             AS customer_code,
            c.name                             AS customer_name,
            so.support                         AS support,
            sp.name                            AS sale_name,
            l.owner                            AS owner,
            CASE WHEN pd.rn_desc = 1 THEN l.amount_safe ELSE 0 END AS amount,
            l.amount_safe                      AS amount_display,
            pd.detail_amount                   AS collected_amount,
            GREATEST(l.amount_safe - pd.cum_collected, 0) AS debt,
            CASE WHEN pd.rn_desc = 1 THEN COALESCE(b.dt_combo, 0)          ELSE 0 END AS dt_combo,
            CASE WHEN pd.rn_desc = 1 THEN COALESCE(b.dt_bac_thang, 0)      ELSE 0 END AS dt_bac_thang,
            CASE WHEN pd.rn_desc = 1 THEN COALESCE(b.dt_oem, 0)            ELSE 0 END AS dt_oem,
            CASE WHEN pd.rn_desc = 1 THEN COALESCE(b.dt_khac, 0)           ELSE 0 END AS dt_khac,
            CASE WHEN pd.rn_desc = 1 THEN COALESCE(b.dt_chua_phan_loai, 0) ELSE 0 END AS dt_chua_phan_loai,
            COALESCE(b.dt_combo, 0)            AS dt_combo_display,
            COALESCE(b.dt_bac_thang, 0)        AS dt_bac_thang_display,
            COALESCE(b.dt_oem, 0)              AS dt_oem_display,
            COALESCE(b.dt_khac, 0)             AS dt_khac_display,
            COALESCE(b.dt_chua_phan_loai, 0)   AS dt_chua_phan_loai_display,
            COALESCE(b.dt_combo, 0)          * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_combo,
            COALESCE(b.dt_bac_thang, 0)      * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_bac_thang,
            COALESCE(b.dt_oem, 0)            * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_oem,
            COALESCE(b.dt_khac, 0)           * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_khac,
            COALESCE(b.dt_chua_phan_loai, 0) * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_chua_phan_loai,
            COALESCE(b.c1_combo, 0)          * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_c1_combo,
            COALESCE(b.c1_bac_thang, 0)      * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_c1_bac_thang,
            COALESCE(b.c1_chua_phan_loai, 0) * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_c1_chua_phan_loai,
            COALESCE(b.c2_g20, 0)            * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_c2_g20,
            COALESCE(b.c2_phan_phoi, 0)      * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_c2_phan_phoi,
            COALESCE(b.c2_chua_phan_loai, 0) * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_c2_chua_phan_loai,
            COALESCE(b.c3_kpi, 0)            * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_c3_kpi,
            COALESCE(b.c3_khong_kpi, 0)      * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_c3_khong_kpi,
            COALESCE(b.c3_chua_phan_loai, 0) * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_c3_chua_phan_loai
        FROM payments pd
        JOIN liab l ON l.id = pd.sale_liability
        LEFT JOIN sale_order so ON so.id = l.sale_order
        LEFT JOIN wh_inventory inv ON inv.id = l.inventory
        LEFT JOIN wh_customer c ON c.id = so.customer
        LEFT JOIN res_party sp ON sp.id = so.support
        LEFT JOIN breakdown b ON b.liability = l.id

        UNION ALL

        SELECT
            rp.detail_id                       AS payment_detail_id,
            'TRA_HANG'::text                   AS doc_type,
            rp.payment_id                      AS payment_id,
            rp.payment_code                    AS payment_code,
            NULL::integer                      AS liability_id,
            NULL::character varying            AS liability_code,
            rp.return_code                     AS return_code,
            rp.payment_date                    AS effective_date,
            rp.sale_order_id                   AS sale_order_id,
            rp.order_code                      AS order_code,
            rinv.code                          AS inventory_code,
            rp.customer                        AS customer,
            rc.code                            AS customer_code,
            rc.name                            AS customer_name,
            rso.support                        AS support,
            rsp.name                           AS sale_name,
            rso.owner                          AS owner,
            -- H (Tổng phiếu xuất) chỉ gồm phiếu công nợ: trả hàng không phải phiếu xuất -> 0.
            -- amount_display giữ giá trị phiếu trả (âm) để bảng chi tiết đọc được.
            0::double precision                AS amount,
            -COALESCE(rp.return_amount, 0)     AS amount_display,
            rp.refund_amount                   AS collected_amount,
            0::double precision                AS debt,
            -- Nhóm cũ = 0: modules/kpi đang đọc các cột này, không đổi nghĩa (xem doc class).
            0::double precision AS dt_combo,
            0::double precision AS dt_bac_thang,
            0::double precision AS dt_oem,
            0::double precision AS dt_khac,
            0::double precision AS dt_chua_phan_loai,
            0::double precision AS dt_combo_display,
            0::double precision AS dt_bac_thang_display,
            0::double precision AS dt_oem_display,
            0::double precision AS dt_khac_display,
            0::double precision AS dt_chua_phan_loai_display,
            0::double precision AS thu_combo,
            0::double precision AS thu_bac_thang,
            0::double precision AS thu_oem,
            0::double precision AS thu_khac,
            0::double precision AS thu_chua_phan_loai,
            -- Chia tiền hoàn (âm) theo tỉ trọng nhóm trên chính phiếu trả hàng.
            COALESCE(rb.c1_combo, 0)          * rp.refund_amount / NULLIF(rb.dt_total, 0) AS thu_c1_combo,
            COALESCE(rb.c1_bac_thang, 0)      * rp.refund_amount / NULLIF(rb.dt_total, 0) AS thu_c1_bac_thang,
            COALESCE(rb.c1_chua_phan_loai, 0) * rp.refund_amount / NULLIF(rb.dt_total, 0) AS thu_c1_chua_phan_loai,
            COALESCE(rb.c2_g20, 0)            * rp.refund_amount / NULLIF(rb.dt_total, 0) AS thu_c2_g20,
            COALESCE(rb.c2_phan_phoi, 0)      * rp.refund_amount / NULLIF(rb.dt_total, 0) AS thu_c2_phan_phoi,
            COALESCE(rb.c2_chua_phan_loai, 0) * rp.refund_amount / NULLIF(rb.dt_total, 0) AS thu_c2_chua_phan_loai,
            COALESCE(rb.c3_kpi, 0)            * rp.refund_amount / NULLIF(rb.dt_total, 0) AS thu_c3_kpi,
            COALESCE(rb.c3_khong_kpi, 0)      * rp.refund_amount / NULLIF(rb.dt_total, 0) AS thu_c3_khong_kpi,
            COALESCE(rb.c3_chua_phan_loai, 0) * rp.refund_amount / NULLIF(rb.dt_total, 0) AS thu_c3_chua_phan_loai
        FROM return_payments rp
        LEFT JOIN return_breakdown rb ON rb.order_return_id = rp.return_id
        LEFT JOIN sale_order rso ON rso.id = rp.sale_order_id
        LEFT JOIN wh_inventory rinv ON rinv.id = rp.inventory
        LEFT JOIN wh_customer rc ON rc.id = rp.customer
        LEFT JOIN res_party rsp ON rsp.id = rso.support`;
        return this.pool.query(text);
    }

    async sync() {
        return this.init();
    }

    async write() {}

    permissions() {
        return {
            read: auth.VIEW.id,
        };
    }
}

module.exports = BtdCollectionDetail;
