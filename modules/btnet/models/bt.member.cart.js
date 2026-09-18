const core = require('template-core');
const { Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');

/**
 * bt.member.cart — Facade giỏ hàng/tạm tính cho App Member. Giỏ giữ ở client (theo khu vực);
 * server chỉ tính preview (tiền hàng, KM, quà, tồn) real-time. Logic đơn/KM ở sale.order/sale.promo —
 * delegate qua bt.saleman.preview với ngữ cảnh member (customer/owner/sale_price ép từ member_context).
 * No own table.
 */
class BtMemberCart extends Model {
    constructor(db) { super('sale_order', {}, db); }
    async init() {}
    async sync() {}

    permissions() {
        return {
            preview: auth.MEMBER.id,
            reorder: auth.MEMBER.id,
        };
    }

    /**
     * ORD-07 — Tạm tính đơn (KHÔNG tạo đơn). body { lines: [{product, quantity, price, unit}] }
     * → payload preview (tiền hàng, chiết khấu, quà, tồn, tổng). customer/owner/sale_price ép theo
     * ngữ cảnh member — client KHÔNG được tự truyền (isolation + đúng bảng giá khu vực×nhóm).
     */
    async preview(data) {
        data = data || {};
        if (!Array.isArray(data.lines)) throw new Error('Thiếu lines');
        const ctx = await mctx.fullContext(this.db, this.user, this.context);
        const payload = {
            id: 0,
            customer: ctx.customer_id,
            owner: ctx.owner_id,
            sale_price: ctx.sale_price_id,
            lines: data.lines,
        };
        // Tái dùng logic preview đã kiểm chứng (MOQ/tồn/KM) — facade, không nhân bản.
        // member_sale_price qua CONTEXT (như bt.member.order) — bt.saleman.preview bỏ qua sale_price trong payload.
        const Saleman = this.db.getModel('bt.saleman', { ...(this.context || { user: this.user }), member_sale_price: ctx.sale_price_id });
        return Saleman.preview(payload);
    }

    /** ORD-03 — Lấy lại các dòng của đơn cũ để nạp vào giỏ (đặt lại). body { order_id } → { lines }. */
    async reorder(arg) {
        arg = arg || {};
        const order_id = Number(arg.order_id);
        if (!order_id) throw new Error('Thiếu order_id');
        const Order = this.db.getModel('bt.member.order', this.context || { user: this.user });
        const order = await Order.read_order(order_id); // đã enforce isolation (đơn của chính member)
        const lines = (order.lines || []).map((l) => ({
            product: l.product, quantity: l.quantity, price: l.price, unit: l.unit,
            code: l.product_code, name: l.product_name, unit_name: l.unit_display_name,
        }));
        return { lines };
    }
}

module.exports = BtMemberCart;
