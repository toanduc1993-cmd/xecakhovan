const { DATATYPES, Model } = require('template-core').models;
const auth = require('../auth');

/**
 * vw_bt_collection_detail — 1 row / sale_liability.
 *
 * Base data cho dashboard "Báo cáo thu tiền" — tổng hợp công nợ phiếu xuất + phân bổ
 * doanh thu / tiền về theo 5 nhóm hàng BTNET (Combo / Bậc thang / OEM / Khác / Chưa phân loại).
 *
 * Phân loại line (CTE line_class) ưu tiên theo thứ tự:
 *   1. product trong bt_product_category.is_oem=true       → 'oem'
 *   2. product trong bt_product_category.is_other=true     → 'khac' (đánh dấu thủ công)
 *   3. line không có order_line_id                         → 'chua_phan_loai' (fee, chiết khấu order-level)
 *   4. sale_order_line.product là combo parent
 *      (EXISTS trong product_combo.product)                → 'combo'
 *   5. product có is_bac_thang=true                        → 'bac_thang'
 *   6. còn lại                                             → 'chua_phan_loai'
 *
 * thu_* phân bổ collected_amount theo tỷ lệ dt_* amount.
 *
 * Pattern: VIEW thường (không materialized). Nếu performance không đạt,
 * upgrade sang MV + refresh scheduled (copy pattern từ sale.gt.report.mv.js).
 */
class BtdCollectionDetail extends Model {
    constructor(db) {
        super('vw_bt_collection_detail', {
            liability_id:     { pk: true, datatype: DATATYPES.INTEGER, label: 'ID phiếu công nợ', relationship: { model: 'sale.liability' } },
            liability_code:   { datatype: DATATYPES.STRING, label: 'Mã phiếu công nợ' },
            effective_date:   { datatype: DATATYPES.TIMESTAMPTZ, label: 'Ngày chứng từ' },
            sale_order_id:    { datatype: DATATYPES.INTEGER, label: 'ID đơn bán', relationship: { model: 'sale.order' } },
            order_code:       { datatype: DATATYPES.STRING, label: 'Mã đơn hàng' },
            inventory_code:   { datatype: DATATYPES.STRING, label: 'Phiếu xuất' },
            customer:         { datatype: DATATYPES.INTEGER, label: 'Khách hàng', relationship: { model: 'wh.customer' } },
            customer_code:    { datatype: DATATYPES.STRING, label: 'Mã KH' },
            customer_name:    { datatype: DATATYPES.STRING, label: 'Tên KH' },
            support:          { datatype: DATATYPES.INTEGER, label: 'Sale', relationship: { model: 'res.party' } },
            sale_name:        { datatype: DATATYPES.STRING, label: 'Tên Sale' },
            owner:            { datatype: DATATYPES.INTEGER, label: 'Chủ hàng', relationship: { model: 'wh.storer' } },
            amount:           { datatype: DATATYPES.FLOAT, label: 'Giá trị PX (H)' },
            collected_amount: { datatype: DATATYPES.FLOAT, label: 'Thu tiền (M)' },
            debt:             { datatype: DATATYPES.FLOAT, label: 'Còn lại (N)' },
            dt_combo:           { datatype: DATATYPES.FLOAT, label: 'DT Combo' },
            dt_bac_thang:       { datatype: DATATYPES.FLOAT, label: 'DT Bậc thang' },
            dt_oem:             { datatype: DATATYPES.FLOAT, label: 'DT OEM' },
            dt_khac:            { datatype: DATATYPES.FLOAT, label: 'DT Khác' },
            dt_chua_phan_loai:  { datatype: DATATYPES.FLOAT, label: 'DT Chưa phân loại' },
            thu_combo:          { datatype: DATATYPES.FLOAT, label: 'Thu Combo' },
            thu_bac_thang:      { datatype: DATATYPES.FLOAT, label: 'Thu Bậc thang' },
            thu_oem:            { datatype: DATATYPES.FLOAT, label: 'Thu OEM' },
            thu_khac:           { datatype: DATATYPES.FLOAT, label: 'Thu Khác' },
            thu_chua_phan_loai: { datatype: DATATYPES.FLOAT, label: 'Thu Chưa phân loại' },
        }, db);
        this.name = 'btd.collection.detail';
        this._depends_on = ['bt.product.category', 'sale.liability', 'sale.liability.line', 'sale.order.line', 'product.combo'];
    }

    async _drop() {}

    async init() {
        const text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        WITH liab AS (
            SELECT l.*,
                   CASE WHEN l.amount::text = 'NaN' THEN 0 ELSE COALESCE(l.amount, 0) END AS amount_safe,
                   CASE WHEN l.collected_amount::text = 'NaN' THEN 0 ELSE COALESCE(l.collected_amount, 0) END AS collected_safe
            FROM sale_liability l
            WHERE l.effective_date IS NOT NULL
        ),
        line_class AS (
            SELECT ll.liability,
                   CASE
                       WHEN (ll.price - COALESCE(ll.discount, 0))::text = 'NaN' OR ll.quantity::text = 'NaN' THEN 0
                       ELSE (ll.price - COALESCE(ll.discount, 0)) * ll.quantity * (1 + COALESCE(ll.vat, 0) / 100)
                   END AS line_value,
                   CASE
                       WHEN map_self.is_oem THEN 'oem'
                       WHEN map_self.is_other THEN 'khac'
                       WHEN ll.order_line_id IS NULL THEN 'chua_phan_loai'
                       WHEN EXISTS (SELECT 1 FROM product_combo pc WHERE pc.product = sol.product) THEN 'combo'
                       WHEN map_self.is_bac_thang THEN 'bac_thang'
                       ELSE 'chua_phan_loai'
                   END AS group_code
            FROM sale_liability_line ll
            LEFT JOIN sale_order_line sol ON sol.id = ll.order_line_id
            LEFT JOIN product p_self ON p_self.code = ll.code
            LEFT JOIN bt_product_category map_self ON map_self.id = p_self.id
        ),
        breakdown AS (
            SELECT liability,
                   SUM(CASE WHEN group_code = 'combo'          THEN line_value ELSE 0 END) AS dt_combo,
                   SUM(CASE WHEN group_code = 'bac_thang'      THEN line_value ELSE 0 END) AS dt_bac_thang,
                   SUM(CASE WHEN group_code = 'oem'            THEN line_value ELSE 0 END) AS dt_oem,
                   SUM(CASE WHEN group_code = 'khac'           THEN line_value ELSE 0 END) AS dt_khac,
                   SUM(CASE WHEN group_code = 'chua_phan_loai' THEN line_value ELSE 0 END) AS dt_chua_phan_loai
            FROM line_class
            GROUP BY liability
        )
        SELECT
            l.id                            AS liability_id,
            l.code                          AS liability_code,
            l.effective_date                AS effective_date,
            l.sale_order                    AS sale_order_id,
            so.code                         AS order_code,
            inv.code                        AS inventory_code,
            so.customer                     AS customer,
            c.code                          AS customer_code,
            c.name                          AS customer_name,
            so.support                      AS support,
            sp.name                         AS sale_name,
            l.owner                         AS owner,
            l.amount_safe                   AS amount,
            l.collected_safe                AS collected_amount,
            (l.amount_safe - l.collected_safe) AS debt,
            COALESCE(b.dt_combo, 0)            AS dt_combo,
            COALESCE(b.dt_bac_thang, 0)        AS dt_bac_thang,
            COALESCE(b.dt_oem, 0)              AS dt_oem,
            COALESCE(b.dt_khac, 0)             AS dt_khac,
            COALESCE(b.dt_chua_phan_loai, 0)   AS dt_chua_phan_loai,
            CASE WHEN l.amount_safe > 0 THEN COALESCE(b.dt_combo, 0)          * l.collected_safe / l.amount_safe ELSE 0 END AS thu_combo,
            CASE WHEN l.amount_safe > 0 THEN COALESCE(b.dt_bac_thang, 0)      * l.collected_safe / l.amount_safe ELSE 0 END AS thu_bac_thang,
            CASE WHEN l.amount_safe > 0 THEN COALESCE(b.dt_oem, 0)            * l.collected_safe / l.amount_safe ELSE 0 END AS thu_oem,
            CASE WHEN l.amount_safe > 0 THEN COALESCE(b.dt_khac, 0)           * l.collected_safe / l.amount_safe ELSE 0 END AS thu_khac,
            CASE WHEN l.amount_safe > 0 THEN COALESCE(b.dt_chua_phan_loai, 0) * l.collected_safe / l.amount_safe ELSE 0 END AS thu_chua_phan_loai
        FROM liab l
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
