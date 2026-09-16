const core = require('template-core');
const { round } = core.utils;

const { REASONS, is_rank } = require('../models/const');
const ledger = require('./ledger');
const spend = require('./spend');

const SYSTEM = { user: { username: 'system', admin: true } };

const RECEIVABLE_CATEGORY = 'LYTTT001';
const PAYMENT_COD = 1;
const STATUS_CANCELED = 90;
const EDITABLE_STATUSES = [1, 10, 20];   // các trạng thái dòng chi khác còn sửa được
const DEFAULT_ALLOWED = [20, 30];

function _priv(actor) {
    return { user: { username: (actor && actor.label) || 'system', admin: true } };
}

function _nonce() {
    return Date.now() + '-' + Math.floor(Math.random() * 1e9);
}

function _is_global(pt) {
    return pt.owner == null;
}

async function _balance_for(db, member, pt, customer) {
    const Tx = db.getModel('loyalty.point.transaction', SYSTEM);
    return Tx.available_balance(member.id, pt.id, {
        isGlobal: _is_global(pt), customerId: customer,
    });
}

async function _allowed_statuses(db) {
    try {
        const Setting = db.getModel('res.setting', SYSTEM);
        const v = await Setting.readStr('loyalty.order_payment.statuses');
        const arr = String(v || '').split(',').map(s => parseInt(s.trim())).filter(Number.isFinite);
        if (arr.length) return arr;
    } catch (e) { /* dùng mặc định */ }
    return DEFAULT_ALLOWED.slice();
}

// ───────────────────────── số dư cho popup ─────────────────────────
async function customer_balances(self, { owner, customer } = {}) {
    if (!owner || !customer) throw new Error('Thiếu tham số');
    const StorerUser = self.db.getModel('wh.storer.user', self.context);
    if (!(await StorerUser.has_access(owner))) throw new Error('Không có quyền với chủ hàng này');

    const db = self.db;
    const PointType = db.getModel('loyalty.point.type', self.context);
    const all = await PointType.search([['active', '=', true]], {});
    const pts = all.filter(pt => pt.owner == null || pt.owner == owner);

    const Member = db.getModel('loyalty.member', SYSTEM);
    const member = await Member.first([['owner', '=', owner], ['customer', '=', customer]]);

    const out = [];
    for (const pt of pts) {
        if (is_rank(pt)) continue;   // điểm xét hạng không tiêu được
        const vpp = parseFloat(pt.value_per_point) || 0;
        if (!(vpp > 0)) continue;
        const available = member ? await _balance_for(db, member, pt, customer) : 0;
        out.push({ point_type: pt.id, name: pt.name, value_per_point: vpp, available });
    }
    return out.filter(b => b.available > 0);
}

// ───────────────────────── danh sách lần trừ điểm của đơn ─────────────────────────
async function order_payments(self, { order_id } = {}) {
    if (!order_id) throw new Error('Thiếu đơn hàng');
    const Redemption = self.db.getModel('loyalty.redemption', self.context);
    const rows = await Redemption.search([
        ['sale_order', '=', order_id], ['mode', '=', 'order_payment'], ['status', '=', 'done'],
    ], { includes: ['point_type'], fields: ['*', 'point_type.name'], orderBy: ['id', 'asc'] });
    return rows.map(r => ({
        id: r.id,
        point_type: r.point_type,
        point_type_name: r.point_type_name,
        points: Number(r.point_cost),
        money: Number(r.gift_value),
        created_by: r.created_by,
    }));
}

// ───────────────────────── staff adapter ─────────────────────────
async function apply_staff(self, { order_id, point_type, points } = {}) {
    if (!order_id) throw new Error('Thiếu đơn hàng');
    const db = self.db;
    const Order = db.getModel('sale.order', self.context);
    const order = await Order.findById(order_id);
    if (!order) throw new Error('Không tìm thấy đơn hàng');
    const StorerUser = db.getModel('wh.storer.user', self.context);
    if (!(await StorerUser.has_access(order.owner))) {
        throw new Error('Không có quyền với chủ hàng này');
    }
    return apply(db, {
        owner: order.owner, customer: order.customer, order_id, point_type, points,
        actor: { kind: 'staff', label: (self.user && self.user.username) || 'system' },
    });
}

// ───────────────────────── core đồng bộ (actor-agnostic) ─────────────────────────
/**
 * Trừ điểm giảm thanh toán đơn hàng. KHÔNG kiểm tra quyền truy cập chủ hàng —
 * adapter (staff / mobile) chịu trách nhiệm auth trước khi gọi.
 *
 * @param {object} args { owner, customer, order_id, point_type, points, actor, idempotency_key }
 */
async function apply(db, { owner, customer, order_id, point_type, points, actor, idempotency_key } = {}) {
    points = parseInt(points);
    if (!order_id || !point_type) throw new Error('Thiếu tham số');
    if (!(points > 0)) throw new Error('Số điểm phải lớn hơn 0');

    const Order = db.getModel('sale.order', _priv(actor));
    const order = await Order.findById(order_id);
    if (!order) throw new Error('Không tìm thấy đơn hàng');
    if (order.owner !== owner || order.customer !== customer) {
        throw new Error('Đơn hàng không khớp khách hàng/chủ hàng');
    }

    const allowed = await _allowed_statuses(db);
    if (!allowed.includes(Number(order.status))) {
        throw new Error('Chỉ được trừ điểm khi đơn ở trạng thái: ' + allowed.join(', '));
    }
    if (Number(order.received) > 0) {
        throw new Error('Đơn đã phát sinh thanh toán, không thể trừ điểm');
    }

    const PointType = db.getModel('loyalty.point.type', SYSTEM);
    const pt = await PointType.findById(point_type);
    if (!pt) throw new Error('Không tìm thấy loại điểm');
    // Chặn tường minh trước khi rơi vào lỗi "chưa cấu hình VNĐ/điểm" — báo đúng nguyên nhân.
    if (is_rank(pt)) throw new Error('Điểm xét hạng không dùng để trừ vào đơn hàng');
    const vpp = parseFloat(pt.value_per_point) || 0;
    if (!(vpp > 0)) throw new Error('Loại điểm chưa cấu hình giá trị quy đổi (VNĐ/điểm)');

    const money = round(points * vpp, 2);
    const total = round(Number(order.total_receivable) || 0, 2);
    if (money > total) throw new Error('Số tiền trừ (' + money + ') vượt quá tổng đơn (' + total + ')');

    const Member = db.getModel('loyalty.member', SYSTEM);
    const member = await Member.ensure(owner, customer);

    const lock = await db.lock('loyalty-order-payment:' + order_id, 30 * 1000);
    let tx = null;
    try {
        // policy
        const elig = await spend.check_eligibility(db, {
            owner, customer, member: member.id, point_type: pt.id,
            amount_points: points, spend_mode: 'order_payment',
            order_total: total, value_per_point: vpp,
        });
        if (!elig.allowed) throw new Error(elig.reason || 'Không đủ điều kiện trừ điểm');

        // số dư
        const balance = await _balance_for(db, member, pt, customer);
        if (balance < points) throw new Error('Số dư điểm không đủ');

        // trừ điểm
        const evRef = 'order_payment:' + order_id + ':' + (idempotency_key || _nonce());
        tx = await ledger.award_points(db, {
            owner, customer, point_type: pt.id,
            points: -points, reason: REASONS.ORDER_PAYMENT,
            sale_order: order_id, event_ref: evRef,
            meta: { point_type: pt.id, money, actor: actor && actor.label },
        });

        // ghi dòng chi khác + cập nhật tổng + bản ghi (1 transaction)
        const Receivable = db.getModel('sale.receivable', SYSTEM);
        const Redemption = db.getModel('loyalty.redemption', SYSTEM);
        const client = await db.pool.connect();
        let rid, redId, newTotal;
        try {
            await client.query('BEGIN');
            const rrs = await Receivable._write({
                order_id,
                category: RECEIVABLE_CATEGORY,
                reason: 'Trừ ' + points + ' điểm (' + pt.name + ')',
                amount: -money,
            }, { _client: client });
            rid = rrs.id;

            const recvs = await Receivable._search([['order_id', '=', order_id]], { _client: client });
            const sumR = recvs.reduce((s, r) => s + Number(r.amount), 0);
            newTotal = round((Number(order.total_cost) || 0) + sumR - (Number(order.discount) || 0), 2);

            const upd = { id: order_id, total_receivable: newTotal };
            if (Number(order.payment_method) === PAYMENT_COD) {
                upd.cod_amount = Math.max(0, round((Number(order.cod_amount) || 0) - money, 2));
            }
            await Order._write(upd, { _client: client });

            const redrs = await Redemption._write({
                owner, member: member.id, customer, point_type: pt.id,
                mode: 'order_payment', point_cost: points, gift_value: money,
                point_tx: tx ? tx.id : null, sale_order: order_id, policy: elig.policy_id,
                status: 'done', created_by: (actor && actor.label) || 'system',
                meta: { receivable_id: rid, point_tx: tx ? tx.id : null, actor: actor && actor.label },
            }, { _client: client });
            redId = redrs.id;

            await client.query('COMMIT');
            client.emit('committed');
        } catch (e) {
            await client.query('ROLLBACK');
            throw e;
        } finally {
            client.release();
        }

        return { redemption_id: redId, receivable_id: rid, points, money, new_total: newTotal };
    } catch (e) {
        // compensate: hoàn lại điểm đã trừ nếu bước ghi DB lỗi
        if (tx) {
            try {
                await ledger.award_points(db, {
                    owner, customer, point_type: pt.id, points: points,
                    reason: REASONS.ORDER_PAYMENT_REFUND, sale_order: order_id,
                    event_ref: 'order_payment_refund:comp:' + tx.id,
                    meta: { compensate_tx: tx.id },
                });
            } catch (e2) { /* best-effort */ }
        }
        throw e;
    } finally {
        if (lock) { try { await lock.unlock(); } catch (e) { /* ignore */ } }
    }
}

// ───────────────────────── hoàn điểm ─────────────────────────
async function _refund(db, red) {
    await ledger.award_points(db, {
        owner: red.owner, customer: red.customer, point_type: red.point_type,
        points: Number(red.point_cost), reason: REASONS.ORDER_PAYMENT_REFUND,
        sale_order: red.sale_order, event_ref: 'order_payment_refund:redemption:' + red.id,
        meta: { redemption: red.id },
    });
    const Redemption = db.getModel('loyalty.redemption', SYSTEM);
    await Redemption._write({ id: red.id, status: 'refunded' });
}

async function _remove_receivable_and_recompute(db, red) {
    const rid = red.meta && red.meta.receivable_id;
    if (!rid) return;
    const Receivable = db.getModel('sale.receivable', SYSTEM);
    const Order = db.getModel('sale.order', SYSTEM);
    const existing = await Receivable.first([['id', '=', rid], ['order_id', '=', red.sale_order]]);
    if (!existing) return;
    const order = await Order.findById(red.sale_order);
    if (!order) return;

    const client = await db.pool.connect();
    try {
        await client.query('BEGIN');
        await Receivable.remove([['id', '=', rid]], { _client: client });
        const recvs = await Receivable._search([['order_id', '=', red.sale_order]], { _client: client });
        const sumR = recvs.reduce((s, r) => s + Number(r.amount), 0);
        const newTotal = round((Number(order.total_cost) || 0) + sumR - (Number(order.discount) || 0), 2);
        const upd = { id: red.sale_order, total_receivable: newTotal };
        if (Number(order.payment_method) === PAYMENT_COD) {
            upd.cod_amount = round((Number(order.cod_amount) || 0) + Number(red.gift_value), 2);
        }
        await Order._write(upd, { _client: client });
        await client.query('COMMIT');
        client.emit('committed');
    } catch (e) {
        await client.query('ROLLBACK');
        throw e;
    } finally {
        client.release();
    }
}

/** Hoàn 1 lần trừ điểm (nút "Hoàn", chủ yếu cho đơn đã duyệt nơi dòng bị khóa sửa). */
async function refund_order_payment(self, { redemption_id } = {}) {
    if (!redemption_id) throw new Error('Thiếu tham số');
    const db = self.db;
    const Redemption = db.getModel('loyalty.redemption', SYSTEM);
    const red = await Redemption.findById(redemption_id);
    if (!red || red.mode !== 'order_payment') throw new Error('Không tìm thấy giao dịch trừ điểm');

    const StorerUser = db.getModel('wh.storer.user', self.context);
    if (!(await StorerUser.has_access(red.owner))) throw new Error('Không có quyền với chủ hàng này');

    const lock = await db.lock('loyalty-order-payment:' + red.sale_order, 30 * 1000);
    try {
        const fresh = await Redemption.findById(redemption_id);
        if (!fresh || fresh.status !== 'done') return { refunded: false, status: fresh && fresh.status };
        await _refund(db, fresh);
        await _remove_receivable_and_recompute(db, fresh);
        return { refunded: true };
    } finally {
        if (lock) { try { await lock.unlock(); } catch (e) { /* ignore */ } }
    }
}

/**
 * Reconcile (gọi từ worker khi sale.order:update): tự hoàn điểm khi đơn bị hủy
 * hoặc dòng chi khác LYTTT001 đã bị xóa/sửa lệch. Idempotent.
 */
async function reconcile_order(db, order_id) {
    const Redemption = db.getModel('loyalty.redemption', SYSTEM);
    const reds = await Redemption._search([
        ['sale_order', '=', order_id], ['mode', '=', 'order_payment'], ['status', '=', 'done'],
    ], {});
    if (!reds.length) return;

    const lock = await db.lock('loyalty-order-payment:' + order_id, 30 * 1000);
    try {
        const Order = db.getModel('sale.order', SYSTEM);
        const Receivable = db.getModel('sale.receivable', SYSTEM);
        const order = await Order.findById(order_id);
        const canceled = order && Number(order.status) === STATUS_CANCELED;
        const recvs = order
            ? await Receivable._search([['order_id', '=', order_id], ['category', '=', RECEIVABLE_CATEGORY]], {})
            : [];

        for (const red of reds) {
            const fresh = await Redemption.findById(red.id);
            if (!fresh || fresh.status !== 'done') continue;
            const rid = fresh.meta && fresh.meta.receivable_id;
            const match = recvs.find(r => r.id == rid
                && round(Math.abs(Number(r.amount)), 2) === round(Number(fresh.gift_value), 2));
            if (canceled || !match) {
                await _refund(db, fresh);
                const stale = recvs.find(r => r.id == rid);
                if (!canceled && stale && order && EDITABLE_STATUSES.includes(Number(order.status))) {
                    await _remove_receivable_and_recompute(db, fresh);
                }
            }
        }
    } finally {
        if (lock) { try { await lock.unlock(); } catch (e) { /* ignore */ } }
    }
}

module.exports = {
    customer_balances,
    order_payments,
    apply_staff,
    apply,
    refund_order_payment,
    reconcile_order,
};
