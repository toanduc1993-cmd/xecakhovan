const core = require('template-core');
const { round } = core.utils;

const { REASONS } = require('../models/const');
const ledger = require('./ledger');
const spend = require('./spend');

const SYSTEM = { user: { username: 'system', admin: true } };

// sale.order
const PAYMENT_OTHER = 5;
const ISSUE_SALE = 0;
const ORDER_DRAFT = 1;
const ORDER_CONFIRMED = 20;
const ORDER_APPROVED = 30;
const ORDER_CANCELED = 90;
// sale.price options
const SP_OPT_EXCLUSIVE_ALLOW = 1;
const SP_OPT_CHANGE_PRICE_ALLOW = 0;
const RECEIVABLE_CATEGORY = 'LYTDQ001';

/** Bối cảnh có quyền của user hiện tại nhưng escalate admin để qua các state-transition perms. */
function _privileged_ctx(self) {
    const u = self.user || {};
    return { user: Object.assign({}, u, { admin: true }) };
}

async function _assert_owner_access(self, owner) {
    const StorerUser = self.db.getModel('wh.storer.user', self.context);
    if (!(await StorerUser.has_access(owner))) {
        throw new Error('Không có quyền với chủ hàng này');
    }
}

function _is_global(pt) {
    return pt.owner == null;
}

async function _balance_for(self, member, pt, customer) {
    if (!member) return 0;
    const Tx = self.db.getModel('loyalty.point.transaction', SYSTEM);
    return Tx.available_balance(member.id, pt.id, {
        isGlobal: _is_global(pt),
        customerId: customer,
    });
}

/**
 * Danh mục quà khả dụng của owner + số dư điểm của khách hàng (để UI biết đủ điểm hay không).
 */
async function available_items(self, { owner, customer, point_type } = {}) {
    if (!owner) throw new Error('Thiếu chủ hàng');
    await _assert_owner_access(self, owner);

    const RewardItem = self.db.getModel('loyalty.reward.item', self.context);
    const domains = [['owner', '=', owner], ['active', '=', true]];
    if (point_type) domains.push(['point_type', '=', point_type]);
    const items = await RewardItem.search(domains, {
        includes: ['product', 'point_type', 'unit'],
        fields: ['*', 'product.name', 'product.code', 'point_type.name',
            'point_type.value_per_point', 'point_type.owner', 'unit.name'],
        orderBy: ['ordering', 'asc', 'point_cost', 'asc', 'id', 'asc'],
    });

    const Member = self.db.getModel('loyalty.member', SYSTEM);
    const member = customer ? await Member.first([['owner', '=', owner], ['customer', '=', customer]]) : null;

    // cache balance theo point_type
    const balanceCache = {};
    const out = [];
    for (const it of items) {
        const vpp = parseFloat(it.point_type_value_per_point) || 0;
        const cost = parseFloat(it.point_cost) || 0;
        let balance = null, enough = null;
        if (customer) {
            if (balanceCache[it.point_type] === undefined) {
                balanceCache[it.point_type] = await _balance_for(self, member,
                    { id: it.point_type, owner: it.point_type_owner }, customer);
            }
            balance = balanceCache[it.point_type];
            enough = balance >= cost;
        }
        out.push({
            id: it.id,
            product: it.product,
            product_name: it.product_name,
            product_code: it.product_code,
            unit: it.unit,
            unit_name: it.unit_name,
            quantity: parseFloat(it.quantity) || 0,
            point_type: it.point_type,
            point_type_name: it.point_type_name,
            point_cost: cost,
            value_per_point: vpp,
            gift_value: round(cost * vpp, 2),
            balance,
            enough,
        });
    }
    return out;
}

function _normalize_times(times) {
    const t = parseInt(times);
    return Number.isFinite(t) && t > 0 ? t : 1;
}

/** Tính trước chi phí điểm / giá trị quà / điều kiện — không ghi gì. */
async function preview(self, { owner, customer, reward_item, times } = {}) {
    if (!owner || !customer || !reward_item) throw new Error('Thiếu tham số');
    await _assert_owner_access(self, owner);

    const RewardItem = self.db.getModel('loyalty.reward.item', self.context);
    const item = await RewardItem.first([['id', '=', reward_item], ['owner', '=', owner], ['active', '=', true]]);
    if (!item) throw new Error('Không tìm thấy quà đổi');

    const PointType = self.db.getModel('loyalty.point.type', SYSTEM);
    const pt = await PointType.findById(item.point_type);
    const vpp = parseFloat(pt.value_per_point) || 0;

    const n = _normalize_times(times);
    const unit_cost = parseFloat(item.point_cost) || 0;
    const point_cost = unit_cost * n;            // tổng điểm tiêu
    const quantity = (parseFloat(item.quantity) || 0) * n; // tổng số lượng quà
    const gift_value = round(point_cost * vpp, 2);

    const Member = self.db.getModel('loyalty.member', SYSTEM);
    const member = await Member.first([['owner', '=', owner], ['customer', '=', customer]]);
    const balance = await _balance_for(self, member, pt, customer);

    const elig = await spend.check_eligibility(self.db, {
        owner, customer, member: member ? member.id : null,
        point_type: pt.id, amount_points: point_cost, spend_mode: 'redeem', item, times: n,
    });

    return {
        times: n,
        unit_point_cost: unit_cost,
        point_cost,
        quantity,
        value_per_point: vpp,
        gift_value,
        balance,
        enough: balance >= point_cost,
        eligible: elig.allowed,
        reason: elig.reason,
        value_per_point_ok: vpp > 0,
    };
}

/**
 * Thực hiện đổi quà:
 *  pre-check số dư & eligibility → tạo đơn (tổng=0) → duyệt đơn (APPROVED) → trừ điểm.
 *  Lỗi trừ điểm thì CANCELED đơn (bù trừ) và ghi redemption status='failed'.
 */
async function redeem(self, { owner, customer, reward_item, times } = {}) {
    if (!owner || !customer || !reward_item) throw new Error('Thiếu tham số');
    await _assert_owner_access(self, owner);

    const db = self.db;
    const username = (self.user && self.user.username) || 'system';

    const RewardItem = db.getModel('loyalty.reward.item', self.context);
    const item = await RewardItem.first([['id', '=', reward_item], ['owner', '=', owner], ['active', '=', true]]);
    if (!item) throw new Error('Không tìm thấy quà đổi');

    const PointType = db.getModel('loyalty.point.type', SYSTEM);
    const pt = await PointType.findById(item.point_type);
    const vpp = parseFloat(pt.value_per_point) || 0;
    if (!(vpp > 0)) {
        throw new Error('Loại điểm chưa cấu hình giá trị quy đổi (VNĐ/điểm)');
    }
    const unit_cost = parseFloat(item.point_cost) || 0;
    if (!(unit_cost > 0)) throw new Error('Quà đổi chưa cấu hình số điểm');
    const unit_qty = parseFloat(item.quantity) || 0;
    if (!(unit_qty > 0)) throw new Error('Quà đổi chưa cấu hình số lượng');

    // số lần đổi (multiplier): 100 điểm/2 hộp × times
    const n = _normalize_times(times);
    const point_cost = unit_cost * n;
    const qty = unit_qty * n;

    const Member = db.getModel('loyalty.member', SYSTEM);
    const member = await Member.ensure(owner, customer);

    const lock = await db.lock(`loyalty-redeem:${owner}:${customer}:${pt.id}`, 30 * 1000);
    try {
        // (1) eligibility + pre-check số dư (chưa tạo đơn)
        const elig = await spend.check_eligibility(db, {
            owner, customer, member: member.id,
            point_type: pt.id, amount_points: point_cost, spend_mode: 'redeem', item, times: n,
        });
        if (!elig.allowed) throw new Error(elig.reason || 'Không đủ điều kiện đổi quà');

        const balance = await _balance_for(self, member, pt, customer);
        if (balance < point_cost) throw new Error('Số dư điểm không đủ');

        // (2) tính tiền (tính ngược từ điểm)
        const gift_value = round(point_cost * vpp, 2);
        const price = gift_value / qty;
        const line_cost = round(price * qty, 2);

        // (3) tạo đơn DRAFT, tổng = 0 (đọc lại bản ghi đầy đủ để có total_receivable/code)
        const order = await _create_order(self, { owner, customer, item, qty, price, line_cost });
        const Order = db.getModel('sale.order', _privileged_ctx(self));

        // Từ đây nếu lỗi → bù trừ: hoàn điểm (nếu đã trừ) + hủy đơn vừa tạo,
        // tránh để đơn "mồ côi" hoặc mất điểm oan.
        let tx = null;
        try {
            // guard tổng = 0
            if (round(Number(order.total_receivable), 2) !== 0) {
                throw new Error('Không thể đưa tổng đơn về 0 (có thể do bảng giá/khuyến mãi). Vui lòng kiểm tra bảng giá redemption.');
            }

            // (4) duyệt đơn → APPROVED (khoá sửa số lượng/giá)
            await Order.set_status(order.id, ORDER_CONFIRMED);
            await Order.set_status(order.id, ORDER_APPROVED);

            // tên quà để hiển thị trong lịch sử giao dịch
            let product_name = null;
            try {
                const Product = db.getModel('product', SYSTEM);
                const prod = await Product.findById(item.product);
                if (prod) product_name = prod.code ? (prod.code + '. ' + prod.name) : prod.name;
            } catch (e) { /* tên quà là tuỳ chọn */ }

            // (5) trừ điểm
            tx = await ledger.award_points(db, {
                owner, customer, point_type: pt.id,
                points: -point_cost,
                reason: REASONS.REDEEM,
                sale_order: order.id,
                event_ref: `redeem:order:${order.id}`,
                meta: { reward_item: item.id, product: item.product, product_name, quantity: qty, gift_value, redeemed_by: username },
            });

            // (6) ghi redemption
            const rec = await _record(db, {
                owner, member, customer, pt, item, qty, point_cost, gift_value,
                point_tx: tx ? tx.id : null, sale_order: order.id, policy: elig.policy_id,
                status: 'done', created_by: username,
            });

            return {
                redemption_id: rec.id,
                sale_order_id: order.id,
                order_code: order.code,
                point_tx_id: tx ? tx.id : null,
                times: n,
                quantity: qty,
                point_cost,
                gift_value,
            };
        } catch (e) {
            // hoàn điểm nếu đã trừ
            if (tx) {
                try {
                    await ledger.award_points(db, {
                        owner, customer, point_type: pt.id, points: point_cost,
                        reason: REASONS.MANUAL_ADJUST, sale_order: order.id,
                        event_ref: `redeem-compensate:order:${order.id}`,
                        meta: { compensate_tx: tx.id, reason: 'redeem_failed' },
                    });
                } catch (e2) { /* best-effort */ }
            }
            // hủy đơn vừa tạo (total=0 nên không phát sinh tiền); nếu không hủy được thì xóa
            try { await Order.set_status(order.id, ORDER_CANCELED); }
            catch (e2) { try { await Order.remove([['id', '=', order.id]]); } catch (e3) { /* best-effort */ } }
            // ghi failed (best-effort — có thể chính bảng redemption là nguyên nhân lỗi)
            try {
                await _record(db, {
                    owner, member, customer, pt, item, qty, point_cost, gift_value,
                    point_tx: null, sale_order: order.id, policy: elig.policy_id,
                    status: 'failed', created_by: username, error: e.message,
                });
            } catch (e2) { /* best-effort */ }
            throw e;
        }
    } finally {
        if (lock) { try { await lock.unlock(); } catch (e) { /* ignore */ } }
    }
}

async function _create_order(self, { owner, customer, item, qty, price, line_cost }) {
    const db = self.db;
    const orderCtx = _privileged_ctx(self);
    const Order = db.getModel('sale.order', orderCtx);
    const Customer = db.getModel('wh.customer', SYSTEM);
    const Product = db.getModel('product', SYSTEM);

    const cust = await Customer.findById(customer);
    if (!cust) throw new Error('Không tìm thấy khách hàng');

    // đơn vị tính: ưu tiên của quà, fallback đơn vị mặc định của sản phẩm
    let unit = item.unit;
    if (!unit) {
        const prod = await Product.findById(item.product);
        unit = prod && prod.default_uom;
    }
    if (!unit) throw new Error('Sản phẩm quà chưa có đơn vị tính');

    const sale_price = await _resolve_sale_price(self, owner);

    const rs = await Order.write({
        owner,
        customer,
        sale_price,
        payment_method: PAYMENT_OTHER,
        shipping_name: cust.name,
        shipping_mobile: cust.contact_number || '0',
        notes: `Đổi quà loyalty (#${item.id})`,
        lines: [{
            product: item.product,
            unit,
            quantity: qty,
            price,
            discount: 0,
            vat: 0,
            issue_code: ISSUE_SALE,
            promotion_status: 0,
        }],
        receivables: [{
            category: RECEIVABLE_CATEGORY,
            reason: 'Đổi quà loyalty',
            amount: -line_cost,
        }],
    });
    // base write chỉ trả {id, meta} → đọc lại bản ghi đầy đủ để có total_receivable/code
    return Order.findById(rs.id);
}

/**
 * Chọn bảng giá cho đơn đổi quà: setting `loyalty.redemption.sale_price` nếu hợp lệ,
 * ngược lại bảng giá khả dụng của owner cho phép SP ngoài & sửa giá.
 */
async function _resolve_sale_price(self, owner) {
    const db = self.db;
    const SalePrice = db.getModel('sale.price', SYSTEM);

    function _usable(sp) {
        return sp && parseInt(sp.opt_exclusive) === SP_OPT_EXCLUSIVE_ALLOW
            && parseInt(sp.opt_change_price) === SP_OPT_CHANGE_PRICE_ALLOW;
    }

    // 1. setting
    try {
        const Setting = db.getModel('res.setting', SYSTEM);
        const v = await Setting.readStr('loyalty.redemption.sale_price');
        const id = parseInt(v);
        if (Number.isFinite(id) && id > 0) {
            const sp = await SalePrice.first([['id', '=', id]]);
            const ok = await SalePrice.is_available(id, owner);
            if (sp && ok && _usable(sp)) return id;
            if (sp && !_usable(sp)) {
                throw new Error('Bảng giá redemption (cài đặt) phải cho phép "SP ngoài bảng giá" và "Sửa giá"');
            }
        }
    } catch (e) {
        if (e.message && e.message.indexOf('Bảng giá redemption') === 0) throw e;
        // setting không có — bỏ qua, tự tìm
    }

    // 2. tự tìm bảng giá owner phù hợp
    const candidates = await SalePrice.for_owner(owner);
    const pick = (candidates || []).find(_usable);
    if (pick) return pick.id;

    throw new Error('Chưa có bảng giá phù hợp cho đổi quà. Hãy cấu hình "loyalty.redemption.sale_price" hoặc tạo bảng giá cho phép SP ngoài & sửa giá.');
}

async function _record(db, {
    owner, member, customer, pt, item, qty, point_cost, gift_value,
    point_tx, sale_order, policy, status, created_by, error,
}) {
    const Redemption = db.getModel('loyalty.redemption', SYSTEM);
    return Redemption._write({
        owner,
        member: member.id,
        customer,
        point_type: pt.id,
        mode: 'redeem',
        reward_item: item.id,
        product: item.product,
        quantity: qty,
        point_cost,
        gift_value,
        point_tx: point_tx || null,
        sale_order: sale_order || null,
        policy: policy || null,
        status,
        created_by,
        meta: error ? { error } : null,
    });
}

module.exports = {
    available_items,
    preview,
    redeem,
};
