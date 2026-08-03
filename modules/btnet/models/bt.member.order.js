const core = require('template-core');
const { Model } = core.models;
const auth = require('../auth');
const mctx = require('../lib/member_context');

/**
 * bt.member.order — Facade đặt hàng & theo dõi đơn cho App Member.
 * ISOLATION: mọi truy vấn ép domain customer = customer_id của member đăng nhập (client không gửi
 * customer). Logic đơn/KM/tồn ở sale.order/sale.promo — facade chỉ orchestration + shaping.
 * No own table (thao tác trên sale_order).
 */
/**
 * Gom trạng thái nội bộ của sale_order về 4 NHÓM member nhìn thấy. Member không cần (và không nên)
 * thấy các mốc kho nội bộ như "Đã yêu cầu XK"/"Đã xuất kho"; gom nhóm cũng tránh việc đơn BIẾN MẤT
 * khỏi danh sách khi đang chạy qua các mốc trung gian.
 *   confirmed  20 Đã xác nhận, 30 Đã duyệt, 31 Đã tách, 32 Đã y/c XK, 40 Xuất một phần, 50 Đã xuất kho
 *   delivering 60 Đang giao, 63 Đã giao một phần
 *   delivered  61 Đã giao, 80 Hoàn thành
 *   canceled   90 Hủy, 62 Bị trả lại, 64 Giao không thành công (kết cục không thành công)
 * KHÔNG hiện: 1 Mới, 10 Cần gom hàng (đơn từ app luôn được tự xác nhận nên không rơi vào đây).
 */
const MEMBER_STATUS_GROUPS = [
    { code: 'confirmed', text: 'Đã xác nhận', statuses: [20, 30, 31, 32, 40, 50] },
    { code: 'delivering', text: 'Đang giao', statuses: [60, 63] },
    { code: 'delivered', text: 'Đã giao', statuses: [61, 80] },
    { code: 'canceled', text: 'Đã hủy', statuses: [90, 62, 64] },
];
const VISIBLE_STATUSES = MEMBER_STATUS_GROUPS.reduce((a, g) => a.concat(g.statuses), []);
const GROUP_BY_STATUS = MEMBER_STATUS_GROUPS.reduce((m, g) => {
    for (const s of g.statuses) m[s] = g;
    return m;
}, {});

class BtMemberOrder extends Model {
    constructor(db) { super('sale_order', {}, db); }
    async init() {}
    async sync() {}

    /** Gắn nhóm trạng thái member vào 1 bản ghi đơn (giữ nguyên status/status_text gốc). */
    _decorate_status(order) {
        if (!order) return order;
        const g = GROUP_BY_STATUS[Number(order.status)];
        order.member_status = g ? g.code : null;
        order.member_status_text = g ? g.text : (order.status_text || '');
        return order;
    }

    permissions() {
        return {
            create_order: auth.MEMBER.id,
            orders: auth.MEMBER.id,
            read_order: auth.MEMBER.id,
            cancel_order: auth.MEMBER.id,
            statuses: auth.MEMBER.id,
            status_groups: auth.MEMBER.id,
        };
    }

    /**
     * ORD-06 — Tạo đơn cho CHÍNH member. body { lines, address?, mobile?, notes?, expected_delivery? }.
     * customer/owner/sale_price ép theo ngữ cảnh member. Tái dùng logic tạo đơn đã kiểm chứng.
     */
    async create_order(order) {
        order = order || {};
        if (!Array.isArray(order.lines) || !order.lines.length) throw new Error('Đơn hàng trống');
        const ctx = await mctx.fullContext(this.db, this.user, this.context);
        // Địa chỉ giao BẮT BUỘC + PHẢI thuộc sổ địa chỉ của chính member — chống giao tới res_address bất kỳ.
        if (!order.address) throw new Error('Vui lòng chọn địa chỉ giao hàng');
        const Addr = this.db.getModel('bt.member.address', this.context);
        // Lấy luôn NGƯỜI NHẬN gắn theo địa chỉ (null ⇒ địa chỉ không thuộc member).
        const contact = await Addr.delivery_contact(ctx.customer_id, Number(order.address));
        if (!contact) throw new Error('Địa chỉ giao hàng không hợp lệ');
        const payload = Object.assign({}, order, {
            id: 0,
            customer: ctx.customer_id,   // ép — chống đặt hộ KH khác
            owner: ctx.owner_id,
            sale_price: ctx.sale_price_id,
            expected_delivery: order.expected_delivery || null, // ORD-06: ngày giao mong muốn
            notes: order.notes || '',
            // Người nhận lấy từ ĐỊA CHỈ đã chọn (mỗi điểm giao có người/số máy riêng).
            // Rỗng ⇒ bt.saleman fallback về tên/SĐT khách hàng như cũ.
            shipping_name: contact.contact_name || undefined,
            mobile: contact.contact_number || order.mobile || undefined,
            source_label: 'BTNET',       // nhãn ghi chú đơn (thay 'BTNET Saleman')
            channel: 'bt.member',        // tách kênh cho loyalty/báo cáo
        });
        // Facade: delegate sang logic tạo đơn của bt.saleman (customer/owner/sale_price đã ép).
        // Context user=admin để qua check quyền chủ hàng (owner do server quyết theo khu vực,
        // member không phải storer-user). created_by vẫn là username của member.
        // member_sale_price: bảng giá KHU VỰC × NHÓM (đã dùng cho catalog + preview) — bt.saleman
        // mặc định suy bảng giá từ setting theo chủ hàng (kênh Saleman); với kênh Member điều đó
        // ghi đè sai bảng giá member đã thấy. Đặt trong CONTEXT (không phải payload) để client
        // tuyệt đối không tự chọn được bảng giá.
        // TODO(GĐ sau): gắn meta.channel='bt.member' để tách kênh cho loyalty/báo cáo.
        const adminCtx = { user: { ...this.user, admin: true }, member_sale_price: ctx.sale_price_id };
        const Saleman = this.db.getModel('bt.saleman', adminCtx);
        const created = await Saleman.create_order(payload);
        // sale.order.write chỉ trả { id, meta } — KHÔNG có mã đơn. App hiển thị MÃ ĐƠN cho
        // người dùng (không phải id kỹ thuật) nên đọc lại code ở đây, khỏi bắt App gọi thêm
        // 1 request read_order chỉ để lấy mã.
        if (created && created.id) {
            const order = await this._saleOrder().findById(created.id);
            if (order) return Object.assign({}, created, { code: order.code, status: order.status });
        }
        return created;
    }

    _order_fields(opts) {
        return Object.assign({
            includes: ['customer'],
            fields: ['sale_order.*', 'customer.name', 'customer.code'],
        }, opts || {});
    }

    /** TRK-01 — Danh sách đơn của member (lọc trạng thái/thời gian). body [domain, {limit, offset, q}].
     * CHỈ cần customer_id (loadAccount) — KHÔNG yêu cầu bảng giá (xem đơn không phụ thuộc pricing). */
    /**
     * Model sale.order với context user=admin — để BỎ QUA scope theo storer trong sale.order._search
     * (member không phải storer-user → nếu không bỏ, `owner IN ()` làm mọi truy vấn rỗng).
     * ISOLATION vẫn được giữ vì mọi truy vấn ép filter customer = customer_id của chính member.
     */
    _saleOrder() {
        return this.db.getModel('sale.order', { user: { ...this.user, admin: true } });
    }

    /**
     * TRK-01 — Danh sách đơn của member. body [domain, {limit, offset, group?}].
     * `group` = confirmed | delivering | delivered | canceled để lọc theo tab; không truyền ⇒ tất cả
     * đơn thuộc 4 nhóm hiển thị (ẩn đơn nháp/nội bộ).
     */
    async orders(domains, opts) {
        opts = opts || {};
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const Order = this._saleOrder();
        const group = MEMBER_STATUS_GROUPS.find((g) => g.code === opts.group);
        const statuses = group ? group.statuses : VISIBLE_STATUSES;
        const dom = [['customer', '=', acc.customer_id], ['status', 'IN', statuses]]
            .concat(Array.isArray(domains) ? domains : []);
        // `group` là tham số của facade, KHÔNG phải option của query builder → bỏ trước khi truyền xuống.
        const { group: _g, ...searchOpts } = opts;
        const rows = await Order.search(dom, this._order_fields(searchOpts));
        return (rows || []).map((o) => this._decorate_status(o));
    }

    /** TRK-01 — Danh sách nhóm trạng thái để App dựng tab. body {} → [{code, text}]. */
    async status_groups() {
        await mctx.loadAccount(this.db, this.user.id, this.context);
        return MEMBER_STATUS_GROUPS.map((g) => ({ code: g.code, text: g.text }));
    }

    /** TRK-02 — Chi tiết 1 đơn của CHÍNH member (chặn xem đơn KH khác). body [order_id]. */
    async read_order(order_id) {
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const Order = this._saleOrder();
        const orders = await Order.read([['id', '=', order_id]], this._order_fields());
        if (!orders.length) throw new Error('Không tìm thấy đơn hàng');
        const order = orders[0];
        if (Number(order.customer) !== Number(acc.customer_id)) {
            throw new Error('Không tìm thấy đơn hàng'); // không lộ đơn ngoài phạm vi
        }
        if (order.shipping_address) {
            const Address = this.db.getModel('res.address', this.context);
            const a = await Address.findById(order.shipping_address);
            order.shipping_address_text = Address.format_display_text(a);
        } else {
            order.shipping_address_text = '';
        }
        this._decorate_status(order);
        order.history = await this._history(order_id);
        return order;
    }

    /**
     * TRK-02 — Lịch sử thay đổi của đơn, dạng an toàn cho member.
     * KHÔNG trả `who` (username nhân viên nội bộ) và `info` (payload nội bộ) — chỉ mốc thời gian +
     * mô tả hành động. Cũ → mới để App dựng timeline.
     */
    async _history(order_id) {
        const History = this.db.getModel('sale.order.history', { user: { ...this.user, admin: true } });
        const rows = await History.search([['order_id', '=', order_id]], { orderBy: 'id ASC', limit: 100 });
        return (rows || []).map((h) => ({
            action: h.action || '',
            category: h.category || '',
            created_at: h.created_at,
        }));
    }

    /** TRK/ORD — Hủy đơn của CHÍNH member khi chưa qua mốc khóa (<= APPROVED). body [order_id]. */
    async cancel_order(order_id) {
        const acc = await mctx.loadAccount(this.db, this.user.id, this.context);
        const Order = this._saleOrder();
        const order = await Order.findById(order_id);
        if (!order || Number(order.customer) !== Number(acc.customer_id)) {
            throw new Error('Không tìm thấy đơn hàng');
        }
        if (order.status <= Order.STATUS.APPROVED) {
            await Order.set_status(order_id, Order.STATUS.CANCELED, 'Hủy đơn hàng từ BTNET Member');
            return true;
        }
        return false;
    }

    /** TRK-01 — Danh sách trạng thái đơn (để lọc). body [{}]. */
    async statuses(arg) {
        const Order = this.db.getModel('sale.order', this.context);
        return Order.statuses ? Order.statuses(arg) : [];
    }
}

module.exports = BtMemberOrder;
