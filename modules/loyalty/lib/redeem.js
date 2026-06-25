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

function _normalize_times(times) {
    const t = parseInt(times);
    return Number.isFinite(t) && t > 0 ? t : 1;
}

/**
 * Dòng sản phẩm của một quà (combo). Trả [{product, unit, quantity}].
 * Quà mới: bảng con loyalty.reward.item.product. Quà cũ 1 SP: fallback cột legacy.
 */
async function _reward_lines(db, item) {
    const ItemProduct = db.getModel('loyalty.reward.item.product', SYSTEM);
    const rows = await ItemProduct.search([['reward_item', '=', item.id]], {
        orderBy: ['ordering', 'asc', 'id', 'asc'],
    });
    if (rows.length) {
        return rows.map(r => ({ product: r.product, unit: r.unit || null, quantity: parseFloat(r.quantity) || 0 }));
    }
    if (item.product) {
        return [{ product: item.product, unit: item.unit || null, quantity: parseFloat(item.quantity) || 0 }];
    }
    return [];
}

/** Chuẩn hoá đầu vào → danh sách { reward_item, times } (tương thích lời gọi cũ 1 quà). */
function _normalize_items(args) {
    let items = Array.isArray(args.items) ? args.items : null;
    if (!items && args.reward_item) items = [{ reward_item: args.reward_item, times: args.times }];
    return (items || [])
        .map(x => ({ reward_item: parseInt(x.reward_item), times: _normalize_times(x.times) }))
        .filter(x => x.reward_item);
}

/**
 * Nạp các quà được chọn, đảm bảo cùng chủ hàng + cùng loại điểm.
 * @returns {Promise<{ rewards: Array<{reward, times, point_cost}>, pt, vpp, total_point_cost }>}
 */
async function _load_batch(self, owner, itemsIn) {
    const db = self.db;
    const RewardItem = db.getModel('loyalty.reward.item', self.context);
    const PointType = db.getModel('loyalty.point.type', SYSTEM);

    const rewards = [];
    let point_type_id = null;
    for (const it of itemsIn) {
        const r = await RewardItem.first([['id', '=', it.reward_item], ['owner', '=', owner], ['active', '=', true]]);
        if (!r) throw new Error('Không tìm thấy quà đổi (#' + it.reward_item + ')');
        if (point_type_id == null) point_type_id = r.point_type;
        else if (r.point_type !== point_type_id) throw new Error('Chỉ đổi được các quà cùng loại điểm trong một lần');
        const cost = parseFloat(r.point_cost) || 0;
        if (!(cost > 0)) throw new Error('Quà chưa cấu hình số điểm');
        rewards.push({ reward: r, times: it.times, point_cost: cost * it.times });
    }
    const pt = await PointType.findById(point_type_id);
    const vpp = parseFloat(pt.value_per_point) || 0;
    const total_point_cost = rewards.reduce((s, r) => s + r.point_cost, 0);
    return { rewards, pt, vpp, total_point_cost };
}

/**
 * Danh mục quà khả dụng của owner + số dư điểm của khách hàng. Mỗi quà kèm danh sách SP combo.
 */
async function available_items(self, { owner, customer, point_type } = {}) {
    if (!owner) throw new Error('Thiếu chủ hàng');
    await _assert_owner_access(self, owner);

    const db = self.db;
    const RewardItem = db.getModel('loyalty.reward.item', self.context);
    const domains = [['owner', '=', owner], ['active', '=', true]];
    if (point_type) domains.push(['point_type', '=', point_type]);
    const items = await RewardItem.search(domains, {
        includes: ['product', 'point_type', 'unit'],
        fields: ['*', 'product.name', 'product.code', 'point_type.name',
            'point_type.value_per_point', 'point_type.owner', 'unit.name'],
        orderBy: ['ordering', 'asc', 'point_cost', 'asc', 'id', 'asc'],
    });

    // Nạp SP combo cho tất cả quà (1 truy vấn)
    const ItemProduct = db.getModel('loyalty.reward.item.product', SYSTEM);
    const ids = items.map(i => i.id);
    const childByReward = {};
    if (ids.length) {
        const children = await ItemProduct.search([['reward_item', 'IN', ids]], {
            includes: ['product', 'unit'],
            fields: ['*', 'product.name', 'product.code', 'unit.name'],
            orderBy: ['ordering', 'asc', 'id', 'asc'],
        });
        for (const c of children) {
            (childByReward[c.reward_item] = childByReward[c.reward_item] || []).push({
                product: c.product, product_name: c.product_name, product_code: c.product_code,
                unit: c.unit, unit_name: c.unit_name, quantity: parseFloat(c.quantity) || 0,
            });
        }
    }

    const Member = db.getModel('loyalty.member', SYSTEM);
    const member = customer ? await Member.first([['owner', '=', owner], ['customer', '=', customer]]) : null;

    const balanceCache = {};
    const out = [];
    for (const it of items) {
        const vpp = parseFloat(it.point_type_value_per_point) || 0;
        const cost = parseFloat(it.point_cost) || 0;

        let products = childByReward[it.id];
        if (!products || !products.length) {
            products = it.product ? [{
                product: it.product, product_name: it.product_name, product_code: it.product_code,
                unit: it.unit, unit_name: it.unit_name, quantity: parseFloat(it.quantity) || 0,
            }] : [];
        }
        const total_quantity = products.reduce((s, p) => s + p.quantity, 0);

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
            name: it.name,
            products,
            total_quantity,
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

/** Tính trước tổng điểm / giá trị / điều kiện cho lô quà — không ghi gì. */
async function preview(self, args = {}) {
    const { owner, customer } = args;
    if (!owner || !customer) throw new Error('Thiếu tham số');
    const itemsIn = _normalize_items(args);
    if (!itemsIn.length) throw new Error('Chưa chọn quà');
    await _assert_owner_access(self, owner);

    const db = self.db;
    const { rewards, pt, vpp, total_point_cost } = await _load_batch(self, owner, itemsIn);
    const total_gift_value = round(total_point_cost * vpp, 2);

    const Member = db.getModel('loyalty.member', SYSTEM);
    const member = await Member.first([['owner', '=', owner], ['customer', '=', customer]]);
    const balance = await _balance_for(self, member, pt, customer);

    const elig = await spend.check_eligibility(db, {
        owner, customer, member: member ? member.id : null,
        point_type: pt.id, amount_points: total_point_cost, spend_mode: 'redeem',
    });

    const lines = [];
    for (const r of rewards) {
        const cl = await _reward_lines(db, r.reward);
        for (const l of cl) lines.push({ product: l.product, quantity: (parseFloat(l.quantity) || 0) * r.times });
    }

    return {
        count: rewards.length,
        total_point_cost,
        total_gift_value,
        value_per_point: vpp,
        balance,
        enough: balance >= total_point_cost,
        eligible: elig.allowed,
        reason: elig.reason,
        value_per_point_ok: vpp > 0,
        lines,
    };
}

/**
 * Đổi quà (1 hoặc nhiều quà trong một lần):
 *  pre-check eligibility + số dư (theo TỔNG) → tạo 1 đơn nhiều dòng (tổng=0) → duyệt →
 *  trừ tổng điểm 1 lần → ghi 1 redemption/quà. Lỗi sau khi tạo đơn → hoàn điểm + hủy đơn.
 */
async function redeem(self, args = {}) {
    const { owner, customer } = args;
    if (!owner || !customer) throw new Error('Thiếu tham số');
    const itemsIn = _normalize_items(args);
    if (!itemsIn.length) throw new Error('Chưa chọn quà');
    await _assert_owner_access(self, owner);

    const db = self.db;
    const username = (self.user && self.user.username) || 'system';

    const { rewards, pt, vpp, total_point_cost } = await _load_batch(self, owner, itemsIn);
    if (!(vpp > 0)) throw new Error('Loại điểm chưa cấu hình giá trị quy đổi (VNĐ/điểm)');
    if (!(total_point_cost > 0)) throw new Error('Tổng điểm đổi không hợp lệ');

    const Member = db.getModel('loyalty.member', SYSTEM);
    const member = await Member.ensure(owner, customer);

    const lock = await db.lock(`loyalty-redeem:${owner}:${customer}:${pt.id}`, 30 * 1000);
    let tx = null;
    let order = null;
    let Order = null;
    try {
        // (1) eligibility + số dư theo TỔNG (chưa tạo đơn)
        const elig = await spend.check_eligibility(db, {
            owner, customer, member: member.id, point_type: pt.id,
            amount_points: total_point_cost, spend_mode: 'redeem',
        });
        if (!elig.allowed) throw new Error(elig.reason || 'Không đủ điều kiện đổi quà');

        const balance = await _balance_for(self, member, pt, customer);
        if (balance < total_point_cost) throw new Error('Số dư điểm không đủ');

        // (2) dựng dòng đơn: mỗi quà × times → các dòng SP; giá chia đều theo đơn vị
        const Product = db.getModel('product', SYSTEM);
        const lines = [];
        for (const r of rewards) {
            const comboLines = await _reward_lines(db, r.reward);
            if (!comboLines.length) throw new Error('Quà chưa cấu hình sản phẩm');
            const gv = round(r.point_cost * vpp, 2);                  // giá trị quà này (tổng)
            const totalQty = comboLines.reduce((s, l) => s + (parseFloat(l.quantity) || 0) * r.times, 0);
            const per_unit = totalQty > 0 ? gv / totalQty : 0;
            for (const l of comboLines) {
                const qty = (parseFloat(l.quantity) || 0) * r.times;
                if (!(qty > 0)) continue;
                let unit = l.unit;
                if (!unit) {
                    const prod = await Product.findById(l.product);
                    unit = prod && prod.default_uom;
                }
                if (!unit) throw new Error('Sản phẩm quà chưa có đơn vị tính');
                lines.push({
                    product: l.product, unit, quantity: qty, price: per_unit,
                    discount: 0, vat: 0, issue_code: ISSUE_SALE, promotion_status: 0,
                });
            }
            r.gift_value = gv;
            r.total_qty = totalQty;
            r.product = comboLines.length === 1 ? comboLines[0].product : null;
            r.line_products = comboLines.map(l => ({ product: l.product, quantity: (parseFloat(l.quantity) || 0) * r.times }));
        }
        if (!lines.length) throw new Error('Không có sản phẩm để đổi');
        const total_line_cost = round(lines.reduce((s, l) => s + round(l.price * l.quantity, 2), 0), 2);

        // (3) tạo đơn (1 đơn, nhiều dòng), tổng = 0
        order = await _create_order(self, {
            owner, customer, lines, line_cost: total_line_cost,
            note: `Đổi quà loyalty (${rewards.length} quà)`,
        });
        Order = db.getModel('sale.order', _privileged_ctx(self));

        if (round(Number(order.total_receivable), 2) !== 0) {
            throw new Error('Không thể đưa tổng đơn về 0 (có thể do bảng giá/khuyến mãi). Vui lòng kiểm tra bảng giá redemption.');
        }

        // (4) duyệt đơn
        await Order.set_status(order.id, ORDER_CONFIRMED);
        await Order.set_status(order.id, ORDER_APPROVED);

        // (5) trừ TỔNG điểm 1 lần
        tx = await ledger.award_points(db, {
            owner, customer, point_type: pt.id,
            points: -total_point_cost,
            reason: REASONS.REDEEM,
            sale_order: order.id,
            event_ref: `redeem:order:${order.id}`,
            meta: {
                redeemed_by: username,
                rewards: rewards.map(r => ({ reward_item: r.reward.id, times: r.times, point_cost: r.point_cost })),
            },
        });

        // (6) ghi 1 redemption / quà
        const redemption_ids = [];
        for (const r of rewards) {
            const rec = await _record(db, {
                owner, member, customer, pt,
                reward_item: r.reward.id,
                product: r.product,
                quantity: r.total_qty,
                point_cost: r.point_cost,
                gift_value: r.gift_value,
                point_tx: tx ? tx.id : null, sale_order: order.id, policy: elig.policy_id,
                status: 'done', created_by: username,
                meta: { times: r.times, products: r.line_products },
            });
            redemption_ids.push(rec.id);
        }

        return {
            sale_order_id: order.id,
            order_code: order.code,
            point_tx_id: tx ? tx.id : null,
            count: rewards.length,
            total_point_cost,
            total_gift_value: round(rewards.reduce((s, r) => s + r.gift_value, 0), 2),
            redemption_ids,
        };
    } catch (e) {
        // hoàn điểm nếu đã trừ
        if (tx) {
            try {
                await ledger.award_points(db, {
                    owner, customer, point_type: pt.id, points: total_point_cost,
                    reason: REASONS.MANUAL_ADJUST, sale_order: order ? order.id : null,
                    event_ref: 'redeem-compensate:tx:' + tx.id,
                    meta: { compensate_tx: tx.id, reason: 'redeem_failed' },
                });
            } catch (e2) { /* best-effort */ }
        }
        // hủy đơn vừa tạo (total=0 nên không phát sinh tiền); nếu không hủy được thì xóa
        if (order && Order) {
            try { await Order.set_status(order.id, ORDER_CANCELED); }
            catch (e2) { try { await Order.remove([['id', '=', order.id]]); } catch (e3) { /* best-effort */ } }
        }
        throw e;
    } finally {
        if (lock) { try { await lock.unlock(); } catch (e) { /* ignore */ } }
    }
}

async function _create_order(self, { owner, customer, lines, line_cost, note }) {
    const db = self.db;
    const orderCtx = _privileged_ctx(self);
    const Order = db.getModel('sale.order', orderCtx);
    const Customer = db.getModel('wh.customer', SYSTEM);

    const cust = await Customer.findById(customer);
    if (!cust) throw new Error('Không tìm thấy khách hàng');

    const sale_price = await _resolve_sale_price(self, owner);

    const rs = await Order.write({
        owner,
        customer,
        sale_price,
        payment_method: PAYMENT_OTHER,
        shipping_name: cust.name,
        shipping_mobile: cust.contact_number || '0',
        notes: note || 'Đổi quà loyalty',
        lines,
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
    }

    const candidates = await SalePrice.for_owner(owner);
    const pick = (candidates || []).find(_usable);
    if (pick) return pick.id;

    throw new Error('Chưa có bảng giá phù hợp cho đổi quà. Hãy cấu hình "loyalty.redemption.sale_price" hoặc tạo bảng giá cho phép SP ngoài & sửa giá.');
}

async function _record(db, {
    owner, member, customer, pt, reward_item, product, quantity, point_cost, gift_value,
    point_tx, sale_order, policy, status, created_by, meta, error,
}) {
    const Redemption = db.getModel('loyalty.redemption', SYSTEM);
    const m = Object.assign({}, meta || {});
    if (error) m.error = error;
    return Redemption._write({
        owner,
        member: member.id,
        customer,
        point_type: pt.id,
        mode: 'redeem',
        reward_item: reward_item || null,
        product: product || null,
        quantity: quantity != null ? quantity : null,
        point_cost,
        gift_value,
        point_tx: point_tx || null,
        sale_order: sale_order || null,
        policy: policy || null,
        status,
        created_by,
        meta: Object.keys(m).length ? m : null,
    });
}

module.exports = {
    available_items,
    preview,
    redeem,
};
