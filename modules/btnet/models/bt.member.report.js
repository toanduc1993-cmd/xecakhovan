const core = require('template-core');
const { Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');

/**
 * bt.member.report — Báo cáo cơ bản cho thành viên trên App (§4.12).
 *
 * ISOLATION: mọi truy vấn ép customer = customer_id của member đăng nhập; client KHÔNG gửi customer.
 * Chỉ tính trên đơn ĐÃ XÁC NHẬN trở lên (bỏ nháp/hủy) để số liệu khớp với cái member nhìn thấy
 * ở màn Đơn hàng.
 * No own table (đọc sale_order/sale_order_line + delegate finance/loyalty).
 */

// Đơn được tính vào báo cáo doanh số: từ Đã xác nhận đến Hoàn thành (bỏ 1 nháp, 90 hủy,
// 62 bị trả lại, 64 giao không thành công).
const COUNTED_STATUSES = [20, 30, 31, 32, 40, 50, 60, 61, 63, 80];

class BtMemberReport extends Model {
    constructor(db) { super('sale_order', {}, db); }
    async init() {}
    async sync() {}

    permissions() {
        return {
            top_products: auth.MEMBER.id,
            finance: auth.MEMBER.id,
            loyalty: auth.MEMBER.id,
        };
    }

    /** Khoảng thời gian báo cáo: months tháng gần nhất (mặc định 6, tối đa 24). */
    _range(arg) {
        const months = Math.min(Math.max(Number((arg && arg.months) || 6), 1), 24);
        const from = new Date();
        from.setMonth(from.getMonth() - months);
        from.setHours(0, 0, 0, 0);
        return { months, from };
    }

    /**
     * RPT-01 — Top sản phẩm đã mua. body { months?, limit? }
     * → { months, from, total_value, items: [{code, name, quantity, value, unit_name}] }
     */
    async top_products(arg) {
        arg = arg || {};
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const { months, from } = this._range(arg);
        const limit = Math.min(Math.max(Number(arg.limit) || 10, 1), 50);
        const rs = await this.pool.query({
            text: `SELECT p.id AS product_id, p.code, p.name,
                          u.display_name AS unit_name,
                          SUM(l.quantity)::float AS quantity,
                          SUM(l.quantity * l.price)::float AS value
                   FROM sale_order_line l
                   JOIN sale_order o ON o.id = l.order_id
                   JOIN product p ON p.id = l.product
                   LEFT JOIN res_unit u ON u.id = l.unit
                   WHERE o.customer = $1 AND o.status = ANY($2) AND o.created_at >= $3
                   GROUP BY p.id, p.code, p.name, u.display_name
                   ORDER BY value DESC
                   LIMIT $4`,
            values: [acc.customer_id, COUNTED_STATUSES, from, limit],
        });
        const items = rs.rows.map((r) => ({
            product_id: r.product_id,
            code: r.code,
            name: r.name,
            unit_name: r.unit_name || '',
            quantity: r.quantity || 0,
            value: r.value || 0,
        }));
        return {
            months,
            from,
            total_value: items.reduce((s, i) => s + i.value, 0),
            items,
        };
    }

    /**
     * RPT-02 — Công nợ & thanh toán. body {}
     * → { liabilities, balance, order_count, total_value, paid, outstanding, unpaid_orders: [...] }
     */
    async finance() {
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const { region } = await mctx.resolveActiveRegion(this.db, acc, this.context);
        const owner = region
            ? (await this.db.getModel('bt.region', this.context).findById(region.id)).storer_id
            : null;
        // Công nợ kế toán (nguồn đúng) — cùng nguồn với màn Công nợ.
        const Lia = this.db.getModel('lia.customer', this.context);
        const raw = await Lia.liabilities(acc.customer_id, owner);

        // Tổng quan đơn + số đơn còn phải thu (theo dữ liệu đơn hàng).
        const sum = await this.pool.query({
            text: `SELECT COUNT(*)::int AS order_count,
                          COALESCE(SUM(total_receivable),0)::float AS total_value,
                          COALESCE(SUM(received),0)::float AS paid
                   FROM sale_order WHERE customer = $1 AND status = ANY($2)`,
            values: [acc.customer_id, COUNTED_STATUSES],
        });
        const unpaid = await this.pool.query({
            text: `SELECT id, code, created_at,
                          total_receivable::float AS total_receivable,
                          received::float AS received,
                          (total_receivable - received)::float AS outstanding
                   FROM sale_order
                   WHERE customer = $1 AND status = ANY($2) AND (total_receivable - received) > 0
                   ORDER BY created_at DESC LIMIT 50`,
            values: [acc.customer_id, COUNTED_STATUSES],
        });
        const s = sum.rows[0] || {};
        return {
            liabilities: (raw && raw.liabilities) || 0, // công nợ kế toán
            amount: (raw && raw.liabilities) || 0,      // alias cho client (giống bt.member.finance)
            balance: (raw && raw.balance) || 0,         // tiền trả trước chưa dùng
            order_count: s.order_count || 0,
            total_value: s.total_value || 0,
            paid: s.paid || 0,
            outstanding: (s.total_value || 0) - (s.paid || 0),
            unpaid_orders: unpaid.rows,
        };
    }

    /**
     * RPT-03 — Điểm thưởng & hạng. body { months? }
     * → { balance, tier, earned, spent, history: [...] }
     */
    async loyalty(arg) {
        const { months, from } = this._range(arg);
        const Loyalty = this.db.getModel('bt.member.loyalty', this.context);
        // Số dư + hạng lấy qua facade loyalty (đã xử lý ngữ cảnh/owner đúng).
        const wallet = await Loyalty.wallet().catch(() => ({ balance: 0 }));
        const tier = await Loyalty.tier().catch(() => ({ tier: null }));
        const history = await Loyalty.history([], { limit: 50 }).catch(() => []);
        // Tích/tiêu trong kỳ: points > 0 = tích, < 0 = tiêu.
        let earned = 0, spent = 0;
        for (const h of history || []) {
            if (h.created_at && new Date(h.created_at) < from) continue;
            const p = Number(h.points) || 0;
            if (p >= 0) earned += p; else spent += -p;
        }
        return {
            months,
            from,
            balance: (wallet && wallet.balance) || 0,
            tier: (tier && tier.tier) || null,
            earned,
            spent,
            history: (history || []).slice(0, 20),
        };
    }
}

module.exports = BtMemberReport;
