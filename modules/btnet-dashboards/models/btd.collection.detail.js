const { DATATYPES, Model } = require('template-core').models;
const auth = require('../auth');

/**
 * vw_bt_collection_detail — 1 row / lia_customer_payment_detail (line phân bổ tiền thu vào PCN).
 *
 * Base data cho dashboard "Báo cáo thu tiền". Lọc/hiển thị theo NGÀY THU THỰC
 * (lia_customer_payment.effective_date), không phải ngày ghi nhận công nợ.
 *
 * Phân loại line PCN (CTE line_class) — 5 nhóm BTNET, KHÔNG loại trừ lẫn nhau:
 * 1 line có thể cộng doanh số vào NHIỀU nhóm cùng lúc (chấp nhận double tổng).
 *   - is_combo     : line thuộc combo (order line gốc product là combo parent)
 *   - is_oem       : product có bt_product_category.is_oem=true
 *   - is_khac      : product có bt_product_category.is_other=true
 *   - is_bac_thang : product có bt_product_category.is_bac_thang=true
 *        NGOẠI LỆ: bậc thang KHÔNG đa-nhãn — chỉ cộng dt_bac_thang khi line
 *        KHÔNG phải combo (is_bac_thang AND NOT is_combo). Line vừa bậc thang
 *        vừa combo → chỉ tính combo.
 * Ví dụ:
 *   - Sữa Milo (is_other) nằm trong combo → cộng CẢ dt_combo LẪN dt_khac.
 *   - product vừa is_oem vừa is_other      → cộng CẢ dt_oem LẪN dt_khac.
 * 'chua_phan_loai' = line KHÔNG thuộc nhóm nào ở trên (fee/chiết khấu
 *   order-level order_line_id IS NULL, hoặc product chưa gắn phân loại).
 *
 * Cách phân bổ row-based (đã thống nhất với business):
 *   - amount (H), dt_*: chỉ ghi vào row của LẦN THU MỚI NHẤT của mỗi PCN (rn_desc=1).
 *     Các lần thu trước đó: 0. Mục đích: SUM aggregate trong range KHÔNG double-count PCN.
 *   - amount_display, dt_*_display: lặp lại nguyên giá trị trên MỌI row → dùng cho bảng
 *     chi tiết (mỗi dòng thu hiển thị đầy đủ giá trị PCN/DT, không bị 0).
 *   - collected_amount (M), thu_*: per row, theo từng lần thu.
 *     thu_X = dt_X_full * detail.amount / liability.amount.
 *   - debt (N): số dư PCN lũy kế SAU khi cộng dồn lần thu của row.
 *
 * Filter: chỉ payment_detail.sale_liability > 0 (bỏ đặt cọc, hoàn tiền, kết chuyển tài khoản).
 * Phiếu thu deleted=true không xuất hiện.
 *
 * Pattern: VIEW thường (không materialized). Nếu performance không đạt,
 * upgrade sang MV + refresh scheduled.
 */
class BtdCollectionDetail extends Model {
    constructor(db) {
        super('vw_bt_collection_detail', {
            payment_detail_id:  { pk: true, datatype: DATATYPES.INTEGER, label: 'ID line thu' },
            payment_id:         { datatype: DATATYPES.INTEGER, label: 'ID phiếu thu', relationship: { model: 'lia.customer.payment' } },
            payment_code:       { datatype: DATATYPES.STRING, label: 'Mã phiếu thu' },
            liability_id:       { datatype: DATATYPES.INTEGER, label: 'ID phiếu công nợ', relationship: { model: 'sale.liability' } },
            liability_code:     { datatype: DATATYPES.STRING, label: 'Mã phiếu công nợ' },
            effective_date:     { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày thu' },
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
        }, db);
        this.name = 'btd.collection.detail';
        this._depends_on = [
            'bt.product.category',
            'sale.liability', 'sale.liability.line', 'sale.order.line',
            'product.combo',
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
                   COALESCE(map_self.is_bac_thang, false) AS is_bac_thang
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
                            THEN line_value ELSE 0 END)                   AS dt_chua_phan_loai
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
        )
        SELECT
            pd.detail_id                       AS payment_detail_id,
            pd.payment_id                      AS payment_id,
            pd.payment_code                    AS payment_code,
            l.id                               AS liability_id,
            l.code                             AS liability_code,
            pd.payment_date                    AS effective_date,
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
            COALESCE(b.dt_chua_phan_loai, 0) * pd.detail_amount / NULLIF(l.amount_safe, 0) AS thu_chua_phan_loai
        FROM payments pd
        JOIN liab l ON l.id = pd.sale_liability
        LEFT JOIN sale_order so ON so.id = l.sale_order
        LEFT JOIN wh_inventory inv ON inv.id = l.inventory
        LEFT JOIN wh_customer c ON c.id = so.customer
        LEFT JOIN res_party sp ON sp.id = so.support
        LEFT JOIN breakdown b ON b.liability = l.id`;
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
