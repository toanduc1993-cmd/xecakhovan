const core = require('template-core');
const { DATATYPES, Model } = core.models;

const auth = require('../auth');
const required = true;
const moment = require('moment');
const { round } = require('template-core/lib/utils');

/**
 * kpi.channel.target — Chỉ tiêu cho một kênh (chủ hàng).
 *
 * Clone bt.target (module btnet) — giữ nguyên format chi tiết phân bổ tỉ trọng %
 * theo 3 chiều (nhóm KH / ngành hàng / sản phẩm, mỗi nhóm tổng = 100%) — nhưng
 * gắn thêm `owner` (kênh = wh.storer): MỘT chỉ tiêu thuộc MỘT kênh.
 *
 * write() đồng bộ record con kpi.channel.target.detail theo khuôn bt.target.write().
 * Phần báo cáo/tiến độ thực đạt làm sau (chỉ quản lý cấu hình ở bước này).
 */
const DETAIL_GROUPS = ['category', 'customer_group', 'product'];

class KpiChannelTarget extends Model {
    constructor(db) {
        super('kpi_channel_target', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            owner: { datatype: DATATYPES.INTEGER, required, label: 'Kênh (chủ hàng)', relationship: { model: 'wh.storer' } },
            name: { datatype: DATATYPES.STRING_LONG, required, label: 'Tên' },
            from_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Từ ngày' },
            to_date: { datatype: DATATYPES.TIMESTAMPTZ, required, label: 'Đến ngày' },
            amount: { datatype: DATATYPES.MONEY_VND, required, label: 'Giá trị' },
            meta: { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            progress: auth.VIEW.id,
        };
    }

    /**
     * Tiến độ thực đạt của MỘT chỉ tiêu kênh.
     *
     * Nguồn doanh số: mv_sale_gt_report (đã có cột `owner` = chủ hàng) — lọc theo
     * `owner = target.owner` + `[from_date, to_date]`. Doanh thu mỗi dòng =
     * price_discounted * quantity * (1 + vat/100) (giống btd.target.monthly).
     *
     * KHÁC bản btnet (điểm yếu của btnet đã sửa ở đây): cả TỬ SỐ (thực đạt) lẫn
     * MẪU SỐ (chỉ tiêu) đều scope theo cùng `owner` → % đạt không bị lệch.
     *
     * Bóc tách 3 chiều để map vào từng dòng detail:
     *  - category        ← product.category_id (KHÔNG dùng mv.product_category vì cột đó
     *                       trỏ bt_category của btnet; module kpi tách khỏi btnet).
     *  - product         ← mv.product.
     *  - customer_group  ← sale_customer_group_member (MV không có cột nhóm KH).
     *
     * Trả về bản ghi target (kèm owner_name) với mỗi dòng detail gắn thêm
     * `actual` (thực đạt) + `percent` (= actual*100/amount), và `total` + `total_percent`.
     */
    async progress(arg) {
        const id = parseInt(arg && (arg.id != null ? arg.id : arg), 10);
        if (!id) throw new Error('Thiếu mã chỉ tiêu');
        const records = await this.read([['id', '=', id]]);
        const target = records[0];
        if (!target) throw new Error('Không tìm thấy chỉ tiêu');

        const maps = { category: {}, customer_group: {}, product: {} };
        let total = 0;
        if (target.owner && target.from_date && target.to_date) {
            const sql = `
                WITH sales AS (
                    SELECT gt.customer,
                           gt.product,
                           p.category_id AS product_category,
                           (gt.price_discounted * gt.quantity * (1 + COALESCE(gt.vat, 0) / 100))::numeric AS amount
                    FROM mv_sale_gt_report gt
                    LEFT JOIN product p ON p.id = gt.product
                    WHERE gt.owner = $1
                      AND gt.order_date >= $2
                      AND gt.order_date <= $3
                )
                SELECT 'category' AS dim, product_category::text AS key, COALESCE(SUM(amount), 0)::numeric AS amount
                  FROM sales WHERE product_category IS NOT NULL GROUP BY product_category
                UNION ALL
                SELECT 'product' AS dim, product::text AS key, COALESCE(SUM(amount), 0)::numeric AS amount
                  FROM sales WHERE product IS NOT NULL GROUP BY product
                UNION ALL
                SELECT 'customer_group' AS dim, scm.customer_group::text AS key, COALESCE(SUM(s.amount), 0)::numeric AS amount
                  FROM sales s JOIN sale_customer_group_member scm ON scm.customer = s.customer
                  GROUP BY scm.customer_group
                UNION ALL
                SELECT 'total' AS dim, NULL AS key, COALESCE(SUM(amount), 0)::numeric AS amount FROM sales
            `;
            const rs = await this.pool.query({ text: sql, values: [target.owner, target.from_date, target.to_date] });
            for (const row of rs.rows) {
                const amt = Number(row.amount) || 0;
                if (row.dim === 'total') total = amt;
                else if (row.key != null) maps[row.dim][row.key] = amt;
            }
        }

        // Gắn thực đạt + % vào từng dòng detail theo đúng chiều của nhóm.
        const keyField = { category: 'product_category', customer_group: 'customer_group', product: 'product' };
        for (const g of DETAIL_GROUPS) {
            for (const item of (target.detail[g] || [])) {
                const k = item[keyField[g]];
                item.actual = (k != null && maps[g][String(k)]) || 0;
                item.percent = item.amount > 0 ? round(item.actual * 100 / item.amount, 2) : 0;
            }
        }
        target.total = total;
        target.total_percent = target.amount > 0 ? round(total * 100 / target.amount, 2) : 0;
        return target;
    }

    async write(args, opts) {
        if (args.from_date && args.to_date) {
            if (moment(args.to_date).isBefore(moment(args.from_date))) {
                throw new Error('Khoảng thời gian không hợp lệ (đến ngày trước từ ngày)');
            }
            args.to_date = moment(args.to_date).endOf('date').toDate();
        }
        const t = await this._write(args, opts);
        if (args.detail) {
            const Detail = this.db.getModel('kpi.channel.target.detail');
            const current = await Detail.search([['target', '=', t.id]]);
            for (const g of DETAIL_GROUPS) {
                if (!args.detail[g] || args.detail[g].length === 0) {
                    // Nhóm rỗng → xoá hết dòng cũ của nhóm đó (nếu có).
                    for (const item of current.filter((c) => c.detail_group === g)) {
                        await Detail.remove([['id', '=', item.id]]);
                    }
                    continue;
                }
                let total = 0;
                for (const item of args.detail[g]) {
                    total += item.percentage;
                }
                if (round(total, 4) !== 100) {
                    throw new Error('Tổng chi tiết phải là 100%');
                }
                // Xoá dòng bị bỏ khỏi danh sách gửi lên
                for (const item of current.filter((c) => c.detail_group === g)) {
                    if (!args.detail[g].find((i) => i.id === item.id)) {
                        await Detail.remove([['id', '=', item.id]]);
                    }
                }
                // Upsert phần còn lại
                for (const item of args.detail[g]) {
                    item.target = t.id;
                    item.detail_group = g;
                    await Detail.write(item);
                }
            }
        }
        return t;
    }

    async read(domains, opts) {
        const records = await this.search(domains, Object.assign({}, opts, {
            includes: ['owner'],
            fields: ['*', 'owner.name', 'owner.code'],
        }));
        for (const r of records) {
            const Detail = this.db.getModel('kpi.channel.target.detail');
            const detail = await Detail.search([['target', '=', r.id]], {
                includes: ['product_category', 'customer_group', 'product'],
                fields: ['*', 'product_category.name', 'customer_group.name', 'product.name', 'product.code'],
            });
            r.detail = {};
            for (const g of DETAIL_GROUPS) {
                r.detail[g] = [];
            }
            for (const d of detail) {
                r.detail[d.detail_group].push(d);
            }
        }
        return records;
    }
}

module.exports = KpiChannelTarget;
