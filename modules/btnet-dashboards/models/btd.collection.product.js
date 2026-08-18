const { DATATYPES, Model } = require('template-core').models;
const auth = require('../auth');

/**
 * vw_bt_collection_product — 1 row / (line thu × dòng hàng).
 *
 * Bản MỊN HƠN của vw_bt_collection_detail: cùng phạm vi chứng từ (PCN + thanh toán trả hàng),
 * cùng quy tắc ngày ghi nhận, nhưng tiền thu được bổ tiếp về TỪNG DÒNG HÀNG nên có
 * product / category — nhờ đó dashboard lọc được theo danh mục sản phẩm.
 *
 * btd.collection.detail GIỮ NGUYÊN, không bỏ: modules/kpi (auto_metrics.js) đang đọc các cột
 * dt_* và thu_* mức phiếu của view đó.
 *
 * ── PHÂN BỔ THEO TRỌNG SỐ DÒNG (w) ──────────────────────────────────────────
 * Mọi cột tiền = (giá trị mức phiếu) × w. Định nghĩa w bảo toàn tổng TUYỆT ĐỐI — SUM của view
 * này luôn bằng SUM của vw_bt_collection_detail, kể cả 3 ca biên có thật trong dữ liệu:
 *
 *   w = 1                              khi PCN KHÔNG có dòng hàng nào (LEFT JOIN ra 1 row rỗng).
 *                                      Bỏ qua thì mất tiền thu của những phiếu này khỏi báo cáo.
 *   w = line_value_net / line_total    trường hợp thường.
 *   w = 1 / line_count                 khi line_total = 0 (giá trị dòng bằng 0, hoặc đã trả lại
 *                                      sạch) — chia đều, vì chia cho 0 sẽ ra NULL và nuốt mất tiền.
 *
 * line_value_net = giá trị dòng TRỪ phần hàng đã trả lại (xem CTE liab_line). Chứng từ thu tiền
 * không nói tiền của mặt hàng nào, nên tiền phải rải theo tỉ trọng dòng; rải theo giá trị GỐC thì
 * mặt hàng khách đã trả lại vẫn được quy tiền về. Ví dụ thật (PCN.2608.0013): 2 dòng dầu 600k +
 * giấy 520k, khách trả lại TOÀN BỘ dầu rồi nộp 520k — chia theo gốc thì nhóm dầu ăn nhận
 * 278.571đ dù không giữ chai nào; chia theo net thì trọn 520k về nhóm giấy. Tổng KHÔNG đổi,
 * chỉ đổi cách quy tiền về sản phẩm/danh mục.
 *
 * Chia theo line_total (tổng giá trị các dòng) chứ KHÔNG theo liability.amount: hai số này lệch
 * nhau ở một số phiếu, chia theo line_total mới đảm bảo SUM(collected_amount) = số tiền thu thật.
 * Ngược lại H (amount) và N (debt) lấy gốc từ liability.amount rồi mới nhân w, nên tổng vẫn khớp
 * đúng giá trị phiếu.
 *
 * ── PHÂN LOẠI NHÓM ──────────────────────────────────────────────────────────
 * Mỗi dòng hàng thuộc đúng 1 nhóm trong mỗi cặp nên cột thu_c*_ chỉ là CASE trên cờ của dòng,
 * không cần SUM theo phiếu như view mức phiếu. Cờ boolean phải COALESCE về false: row rỗng của
 * PCN không có dòng hàng sẽ để NULL, mà `NOT NULL` = NULL → tiền rơi ra ngoài cả 3 nhóm và phá
 * phép đối soát. is_kpi GIỮ tri-state NULL = chưa phân loại.
 *
 * Cặp 2 vẫn KHÔNG áp ưu tiên ngầm giữa G20 và Phân phối — sản phẩm bật cả 2 cờ bị chặn tại khâu
 * cấu hình (bt.product.category._assert_group_exclusive); dữ liệu cũ sai thì để tổng cặp 2 lệch
 * cho nghiệp vụ sửa nguồn.
 */
class BtdCollectionProduct extends Model {
    constructor(db) {
        super('vw_bt_collection_product', {
            row_key:            { pk: true, datatype: DATATYPES.STRING, label: 'Khoá dòng' },
            doc_type:           { datatype: DATATYPES.STRING, label: 'Loại chứng từ' },
            payment_detail_id:  { datatype: DATATYPES.INTEGER, label: 'ID line thu' },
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
            product:            { datatype: DATATYPES.INTEGER, label: 'Sản phẩm', relationship: { model: 'product' } },
            product_code:       { datatype: DATATYPES.STRING, label: 'Mã sản phẩm' },
            product_name:       { datatype: DATATYPES.STRING, label: 'Tên sản phẩm' },
            //Hai cây danh mục KHÁC NHAU, giữ cả hai vì phục vụ 2 câu hỏi khác nhau:
            //  - category (bt_category)      : cây 3 cấp của BTNET, khai tay qua bt_product_category,
            //                                  chỉ phủ ~556 sản phẩm. Đi kèm 3 cặp nhóm đối soát.
            //  - product_category            : danh mục trên hồ sơ sản phẩm (product.category_id),
            //                                  phủ rộng hơn nhiều. Đây là cây người dùng quen tra.
            category:           { datatype: DATATYPES.INTEGER, label: 'Danh mục BTNET', relationship: { model: 'bt.category' } },
            category_level1:    { datatype: DATATYPES.STRING, label: 'Ngành hàng' },
            category_level2:    { datatype: DATATYPES.STRING, label: 'Nhóm hàng' },
            category_level3:    { datatype: DATATYPES.STRING, label: 'Nhóm sản phẩm' },
            product_category:      { datatype: DATATYPES.INTEGER, label: 'Danh mục sản phẩm', relationship: { model: 'product.category' } },
            product_category_name: { datatype: DATATYPES.STRING, label: 'Tên danh mục sản phẩm' },
            quantity:           { datatype: DATATYPES.FLOAT, label: 'Số lượng' },
            amount:             { datatype: DATATYPES.FLOAT, label: 'Giá trị PX (H, sum)' },
            amount_display:     { datatype: DATATYPES.FLOAT, label: 'Giá trị PX (H)' },
            collected_amount:   { datatype: DATATYPES.FLOAT, label: 'Thu tiền (M)' },
            debt:               { datatype: DATATYPES.FLOAT, label: 'Còn lại (N)' },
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
        this.name = 'btd.collection.product';
        this._depends_on = [
            'bt.category', 'bt.product.category', 'product.category',
            'sale.liability', 'sale.liability.line', 'sale.order.line',
            'product', 'product.combo',
            'sale.order.return', 'sale.order.return.line',
            'lia.customer.payment', 'lia.customer.payment_detail',
        ];
    }

    async _drop() {}

    /**
     * Trải cây danh mục sản phẩm: từ tập id được chọn lấy thêm TOÀN BỘ con cháu bên dưới.
     *
     * CTE đệ quy trên product_category.parent_id chứ không đọc bảng đóng product_category_tree:
     * bảng đó chỉ được bồi khi ghi qua product.category (new_category/parent_change), dữ liệu nhập
     * thẳng hoặc sửa lỗi cây sẽ làm nó lệch; parent_id mới là nguồn sự thật.
     *
     * Nhánh gốc dùng UNNEST (không phải SELECT ... WHERE id = ANY) để giữ nguyên cả id không tồn
     * tại — kết quả lọc khi đó giống hệt phép so sánh bằng cũ, không âm thầm đổi thành "không lọc".
     * UNION (không phải UNION ALL) tự khử trùng nên dữ liệu lỡ có vòng cha-con cũng dừng.
     */
    async _category_tree_ids(ids) {
        const r = await this.pool.query({
            text: `WITH RECURSIVE cat_tree(id) AS (
                       SELECT UNNEST($1::int[])
                       UNION
                       SELECT c.id FROM product_category c JOIN cat_tree t ON c.parent_id = t.id
                   )
                   SELECT id FROM cat_tree`,
            values: [ids],
        });
        return r.rows.map(row => row.id);
    }

    /**
     * Bộ lọc "Danh mục sản phẩm" của dashboard gửi xuống domain khớp tuyệt đối theo id. Danh mục là
     * CÂY, sản phẩm lại gắn ở danh mục LÁ, nên chọn một nhánh CHA trước đây ra 0 đồng. Đổi sang lọc
     * theo cả cây con để nghiệp vụ chọn "Rượu - Nước" là thấy hết hàng bên dưới.
     *
     * Viết lại ở tầng model để cả 4 report của dashboard (và cả export) dùng chung — filter của
     * rp.dashboard là global, domain được ghép thẳng vào SQL của mọi visual chạy trên view này.
     */
    async _expand_category_domains(domains) {
        const out = [];
        for (const d of domains) {
            if (!Array.isArray(d)) { out.push(d); continue; }
            const key = String(d[0]).replace(`${this.tableName}.`, '');
            if (key !== 'product_category') { out.push(d); continue; }
            const op = String(d[1]).toUpperCase();
            let ids = null;
            if (op === '=') {
                ids = [d[2]];
            } else if (op === 'IN' && Array.isArray(d[2])) {
                ids = d[2];
            }
            if (!ids) { out.push(d); continue; }
            //Bỏ qua giá trị không phải id (rỗng, 'NULL'): giữ nguyên domain cho engine xử lý như cũ.
            ids = ids.map(v => parseInt(v, 10)).filter(v => Number.isInteger(v));
            if (ids.length === 0) { out.push(d); continue; }
            out.push([d[0], 'IN', await this._category_tree_ids(ids)]);
        }
        return out;
    }

    /**
     * Chặn tại _search chứ không phải search(): count() và first() (dòng tổng của báo cáo) gọi
     * thẳng _search, chặn ở search() sẽ ra số tổng khác số dòng.
     */
    async _search(domains, options, extra) {
        return super._search(await this._expand_category_domains(domains || []), options, extra);
    }

    async init() {
        const text = `DROP VIEW IF EXISTS ${this.tableName};
        CREATE VIEW ${this.tableName} AS
        WITH liab AS (
            SELECT l.*,
                   CASE WHEN l.amount::text = 'NaN' THEN 0 ELSE COALESCE(l.amount, 0) END AS amount_safe
            FROM sale_liability l
            WHERE l.effective_date IS NOT NULL
        ),
        -- Giá trị hàng ĐÃ TRẢ LẠI, gộp theo (phiếu xuất × sản phẩm).
        -- Khoá là inventory vì đó là đường sale.order.return.write() dùng để tìm phiếu công nợ
        -- (SaleLia.first([['inventory','=',...]])) — đã kiểm: 1 phiếu xuất khớp đúng 1 phiếu công nợ.
        -- Gộp trước vì 1 phiếu trả có thể tách cùng 1 sản phẩm ra nhiều dòng.
        -- Phiếu HỦY (status = 2) không tính: hàng không thực sự trả về.
        ret_by_product AS (
            SELECT r.inventory   AS inventory,
                   rl.product    AS product_id,
                   SUM(CASE
                           WHEN (rl.price - COALESCE(rl.discount, 0))::text = 'NaN' OR rl.quantity_return::text = 'NaN' THEN 0
                           ELSE (rl.price - COALESCE(rl.discount, 0)) * rl.quantity_return * (1 + COALESCE(rl.vat, 0) / 100)
                       END) AS returned_value
            FROM sale_order_return r
            JOIN sale_order_return_line rl ON rl.order_return_id = r.id
            WHERE r.status <> 2
              AND r.inventory IS NOT NULL
              AND r.inventory > 0
            GROUP BY 1, 2
        ),
        liab_line_gross AS (
            SELECT ll.id                              AS line_id,
                   ll.liability                       AS liability,
                   l.inventory                        AS inventory,
                   ll.code                            AS product_code,
                   ll.name                            AS product_name,
                   ll.quantity                        AS quantity,
                   p_self.id                          AS product_id,
                   CASE
                       WHEN (ll.price - COALESCE(ll.discount, 0))::text = 'NaN' OR ll.quantity::text = 'NaN' THEN 0
                       ELSE (ll.price - COALESCE(ll.discount, 0)) * ll.quantity * (1 + COALESCE(ll.vat, 0) / 100)
                   END AS line_value,
                   (ll.order_line_id IS NOT NULL
                    AND EXISTS (SELECT 1 FROM product_combo pc WHERE pc.product = sol.product)) AS is_combo,
                   COALESCE(map_self.is_oem, false)       AS is_oem,
                   COALESCE(map_self.is_other, false)     AS is_khac,
                   COALESCE(map_self.is_bac_thang, false) AS is_bac_thang,
                   map_self.is_kpi                        AS is_kpi,
                   map_self.category                      AS category,
                   p_self.category_id                     AS product_category
            FROM sale_liability_line ll
            JOIN sale_liability l ON l.id = ll.liability
            LEFT JOIN sale_order_line sol ON sol.id = ll.order_line_id
            LEFT JOIN product p_self ON p_self.code = ll.code
            LEFT JOIN bt_product_category map_self ON map_self.id = p_self.id
        ),
        -- ── TRỪ HÀNG ĐÃ TRẢ RA KHỎI TRỌNG SỐ ────────────────────────────────
        -- Tiền thu vào cả phiếu công nợ, chứng từ thu KHÔNG nói tiền của mặt hàng nào, nên phải
        -- phân bổ theo tỉ trọng dòng. Nếu chia theo giá trị GỐC thì mặt hàng khách đã trả lại vẫn
        -- được quy tiền về — có ca trả lại 100% một mặt hàng mà nhóm đó vẫn nhận hơn nửa số tiền.
        -- Chia theo giá trị CÒN GIỮ LẠI mới ra đúng "tiền này là tiền của hàng nào".
        --
        -- Cùng 1 sản phẩm có thể nằm trên NHIỀU dòng của một phiếu công nợ (85 phiếu trong dữ liệu)
        -- -> không trừ nguyên phần đã trả vào từng dòng (sẽ trừ thừa), mà rải theo tỉ trọng của dòng
        -- trong tổng giá trị sản phẩm đó trên phiếu.
        -- GREATEST(..., 0): có phiếu trả ghi vượt giá trị dòng công nợ (2 ca), để âm thì trọng số âm.
        liab_line AS (
            SELECT g.*,
                   GREATEST(
                       g.line_value - COALESCE(rp.returned_value, 0) * CASE
                           WHEN SUM(g.line_value) OVER (PARTITION BY g.liability, g.product_id) <> 0
                           THEN g.line_value / SUM(g.line_value) OVER (PARTITION BY g.liability, g.product_id)
                           ELSE 0
                       END,
                   0) AS line_value_net
            FROM liab_line_gross g
            LEFT JOIN ret_by_product rp
                   ON rp.inventory = g.inventory AND rp.product_id = g.product_id
        ),
        liab_weight AS (
            SELECT liability, SUM(line_value_net) AS line_total, COUNT(*) AS line_count
            FROM liab_line GROUP BY liability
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
        pcn AS (
            SELECT pd.detail_id, pd.payment_id, pd.payment_code, pd.detail_amount, pd.rn_desc,
                   pd.cum_collected, pd.is_prepaid, pd.payment_date,
                   l.id AS liability_id, l.code AS liability_code, l.amount_safe,
                   l.effective_date AS liability_date, l.sale_order, l.inventory, l.owner,
                   ln.line_id, ln.product_id, ln.product_code, ln.product_name, ln.quantity,
                   ln.category, ln.product_category,
                   -- COALESCE về false: row rỗng (PCN không có dòng hàng) để NULL thì NOT NULL = NULL
                   -- và tiền rơi ra ngoài cả 3 nhóm của cặp -> vỡ phép đối soát.
                   COALESCE(ln.is_combo, false)     AS is_combo,
                   COALESCE(ln.is_oem, false)       AS is_oem,
                   COALESCE(ln.is_khac, false)      AS is_khac,
                   COALESCE(ln.is_bac_thang, false) AS is_bac_thang,
                   ln.is_kpi                        AS is_kpi,
                   -- line_total = 0 khi MỌI dòng đã bị trả lại hết -> chia đều. Tiền vẫn phải nằm
                   -- đâu đó trong báo cáo, không được biến mất; dòng nào cũng đã trả nên không có
                   -- dòng nào "đúng hơn" để nhận.
                   CASE
                       WHEN ln.line_id IS NULL THEN 1::double precision
                       WHEN COALESCE(lw.line_total, 0) <> 0 THEN ln.line_value_net / lw.line_total
                       ELSE 1::double precision / NULLIF(lw.line_count, 0)
                   END AS w
            FROM payments pd
            JOIN liab l ON l.id = pd.sale_liability
            LEFT JOIN liab_line ln ON ln.liability = l.id
            LEFT JOIN liab_weight lw ON lw.liability = l.id
        ),
        -- ── Nhánh TRẢ HÀNG ────────────────────────────────────────────────────
        ret_line AS (
            SELECT rl.id              AS line_id,
                   rl.order_return_id AS order_return_id,
                   rl.product         AS product_id,
                   pr.code            AS product_code,
                   pr.name            AS product_name,
                   rl.quantity_return AS quantity,
                   CASE
                       WHEN (rl.price - COALESCE(rl.discount, 0))::text = 'NaN' OR rl.quantity_return::text = 'NaN' THEN 0
                       ELSE (rl.price - COALESCE(rl.discount, 0)) * rl.quantity_return * (1 + COALESCE(rl.vat, 0) / 100)
                   END AS line_value,
                   EXISTS (SELECT 1 FROM product_combo pc WHERE pc.product = rl.product) AS is_combo,
                   COALESCE(rm.is_oem, false)       AS is_oem,
                   COALESCE(rm.is_other, false)     AS is_khac,
                   COALESCE(rm.is_bac_thang, false) AS is_bac_thang,
                   rm.is_kpi                        AS is_kpi,
                   rm.category                      AS category,
                   pr.category_id                   AS product_category
            FROM sale_order_return_line rl
            LEFT JOIN product pr ON pr.id = rl.product
            LEFT JOIN bt_product_category rm ON rm.id = rl.product
        ),
        ret_weight AS (
            SELECT order_return_id, SUM(line_value) AS line_total, COUNT(*) AS line_count
            FROM ret_line GROUP BY order_return_id
        ),
        return_payments AS (
            SELECT cd.id            AS detail_id,
                   cd.payment       AS payment_id,
                   p.code           AS payment_code,
                   p.effective_date AS payment_date,
                   -- Dấu của detail trong dữ liệu cũ không nhất quán -> chuẩn hoá về ÂM.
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
        ),
        ret AS (
            SELECT rp.detail_id, rp.payment_id, rp.payment_code, rp.payment_date, rp.refund_amount,
                   rp.return_code, rp.sale_order_id, rp.customer, rp.inventory, rp.return_amount,
                   rl.line_id, rl.product_id, rl.product_code, rl.product_name, rl.quantity,
                   rl.category, rl.product_category,
                   COALESCE(rl.is_combo, false)     AS is_combo,
                   COALESCE(rl.is_oem, false)       AS is_oem,
                   COALESCE(rl.is_khac, false)      AS is_khac,
                   COALESCE(rl.is_bac_thang, false) AS is_bac_thang,
                   rl.is_kpi                        AS is_kpi,
                   CASE
                       WHEN rl.line_id IS NULL THEN 1::double precision
                       WHEN COALESCE(rw.line_total, 0) <> 0 THEN rl.line_value / rw.line_total
                       ELSE 1::double precision / NULLIF(rw.line_count, 0)
                   END AS w
            FROM return_payments rp
            LEFT JOIN ret_line rl ON rl.order_return_id = rp.return_id
            LEFT JOIN ret_weight rw ON rw.order_return_id = rp.return_id
        )
        SELECT
            ('P' || pcn.detail_id::text || '-' || COALESCE(pcn.line_id, 0)::text) AS row_key,
            'PCN'::text                        AS doc_type,
            pcn.detail_id                      AS payment_detail_id,
            pcn.payment_id                     AS payment_id,
            pcn.payment_code                   AS payment_code,
            pcn.liability_id                   AS liability_id,
            pcn.liability_code                 AS liability_code,
            NULL::character varying            AS return_code,
            -- Trả trước: ghi nhận theo ngày chứng từ PCN (ngày xuất kho thực tế).
            CASE WHEN pcn.is_prepaid THEN pcn.liability_date ELSE pcn.payment_date END AS effective_date,
            pcn.sale_order                     AS sale_order_id,
            so.code                            AS order_code,
            inv.code                           AS inventory_code,
            so.customer                        AS customer,
            c.code                             AS customer_code,
            c.name                             AS customer_name,
            so.support                         AS support,
            sp.name                            AS sale_name,
            pcn.owner                          AS owner,
            pcn.product_id                     AS product,
            pcn.product_code                   AS product_code,
            pcn.product_name                   AS product_name,
            pcn.category                       AS category,
            cat.level1                         AS category_level1,
            cat.level2                         AS category_level2,
            cat.level3                         AS category_level3,
            pcn.product_category               AS product_category,
            pcat.name                          AS product_category_name,
            pcn.quantity                       AS quantity,
            CASE WHEN pcn.rn_desc = 1 THEN pcn.amount_safe * pcn.w ELSE 0 END AS amount,
            pcn.amount_safe * pcn.w            AS amount_display,
            pcn.detail_amount * pcn.w          AS collected_amount,
            GREATEST(pcn.amount_safe - pcn.cum_collected, 0) * pcn.w AS debt,
            CASE WHEN pcn.is_combo THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c1_combo,
            CASE WHEN pcn.is_bac_thang AND NOT pcn.is_combo THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c1_bac_thang,
            CASE WHEN NOT pcn.is_combo AND NOT pcn.is_bac_thang THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c1_chua_phan_loai,
            CASE WHEN pcn.is_oem  THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c2_g20,
            CASE WHEN pcn.is_khac THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c2_phan_phoi,
            CASE WHEN NOT pcn.is_oem AND NOT pcn.is_khac THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c2_chua_phan_loai,
            CASE WHEN pcn.is_kpi IS TRUE  THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c3_kpi,
            CASE WHEN pcn.is_kpi IS FALSE THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c3_khong_kpi,
            CASE WHEN pcn.is_kpi IS NULL  THEN pcn.detail_amount * pcn.w ELSE 0 END AS thu_c3_chua_phan_loai
        FROM pcn
        LEFT JOIN sale_order so ON so.id = pcn.sale_order
        LEFT JOIN wh_inventory inv ON inv.id = pcn.inventory
        LEFT JOIN wh_customer c ON c.id = so.customer
        LEFT JOIN res_party sp ON sp.id = so.support
        LEFT JOIN bt_category cat ON cat.id = pcn.category
        LEFT JOIN product_category pcat ON pcat.id = pcn.product_category

        UNION ALL

        SELECT
            ('R' || ret.detail_id::text || '-' || COALESCE(ret.line_id, 0)::text) AS row_key,
            'TRA_HANG'::text                   AS doc_type,
            ret.detail_id                      AS payment_detail_id,
            ret.payment_id                     AS payment_id,
            ret.payment_code                   AS payment_code,
            NULL::integer                      AS liability_id,
            NULL::character varying            AS liability_code,
            ret.return_code                    AS return_code,
            ret.payment_date                   AS effective_date,
            ret.sale_order_id                  AS sale_order_id,
            rso.code                           AS order_code,
            rinv.code                          AS inventory_code,
            ret.customer                       AS customer,
            rc.code                            AS customer_code,
            rc.name                            AS customer_name,
            rso.support                        AS support,
            rsp.name                           AS sale_name,
            rso.owner                          AS owner,
            ret.product_id                     AS product,
            ret.product_code                   AS product_code,
            ret.product_name                   AS product_name,
            ret.category                       AS category,
            rcat.level1                        AS category_level1,
            rcat.level2                        AS category_level2,
            rcat.level3                        AS category_level3,
            ret.product_category               AS product_category,
            rpcat.name                         AS product_category_name,
            ret.quantity                       AS quantity,
            -- H (Tổng phiếu xuất) chỉ gồm phiếu công nợ: trả hàng không phải phiếu xuất -> 0.
            0::double precision                AS amount,
            -COALESCE(ret.return_amount, 0) * ret.w AS amount_display,
            ret.refund_amount * ret.w          AS collected_amount,
            0::double precision                AS debt,
            CASE WHEN ret.is_combo THEN ret.refund_amount * ret.w ELSE 0 END AS thu_c1_combo,
            CASE WHEN ret.is_bac_thang AND NOT ret.is_combo THEN ret.refund_amount * ret.w ELSE 0 END AS thu_c1_bac_thang,
            CASE WHEN NOT ret.is_combo AND NOT ret.is_bac_thang THEN ret.refund_amount * ret.w ELSE 0 END AS thu_c1_chua_phan_loai,
            CASE WHEN ret.is_oem  THEN ret.refund_amount * ret.w ELSE 0 END AS thu_c2_g20,
            CASE WHEN ret.is_khac THEN ret.refund_amount * ret.w ELSE 0 END AS thu_c2_phan_phoi,
            CASE WHEN NOT ret.is_oem AND NOT ret.is_khac THEN ret.refund_amount * ret.w ELSE 0 END AS thu_c2_chua_phan_loai,
            CASE WHEN ret.is_kpi IS TRUE  THEN ret.refund_amount * ret.w ELSE 0 END AS thu_c3_kpi,
            CASE WHEN ret.is_kpi IS FALSE THEN ret.refund_amount * ret.w ELSE 0 END AS thu_c3_khong_kpi,
            CASE WHEN ret.is_kpi IS NULL  THEN ret.refund_amount * ret.w ELSE 0 END AS thu_c3_chua_phan_loai
        FROM ret
        LEFT JOIN sale_order rso ON rso.id = ret.sale_order_id
        LEFT JOIN wh_inventory rinv ON rinv.id = ret.inventory
        LEFT JOIN wh_customer rc ON rc.id = ret.customer
        LEFT JOIN res_party rsp ON rsp.id = rso.support
        LEFT JOIN bt_category rcat ON rcat.id = ret.category
        LEFT JOIN product_category rpcat ON rpcat.id = ret.product_category`;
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

module.exports = BtdCollectionProduct;
