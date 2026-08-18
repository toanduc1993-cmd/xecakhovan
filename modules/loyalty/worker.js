const { TRIGGERS, REASONS, PAYMENT_STATUS, SALE_PAYMENT_STATUS_MAP } = require('./models/const');
const engine = require('./lib/engine');
const ledger = require('./lib/ledger');
const order_payment = require('./lib/order_payment');

async function resolve_default_status(db) {
    try {
        const Setting = db.getModel('res.setting');
        const v = await Setting.readStr('loyalty.order_trigger.default_status');
        const n = parseInt(v);
        if (Number.isFinite(n)) return n;
    } catch (e) { // optional setting — use default
    }
    return 80; // COMPLETED
}

async function resolve_maturity_days(db) {
    try {
        const Setting = db.getModel('res.setting');
        const v = await Setting.readStr('loyalty.maturity_days');
        const n = parseInt(v);
        if (Number.isFinite(n) && n >= 0) return n;
    } catch (e) { // optional setting — use default
    }
    return 0;
}

async function resolve_expires_days(db) {
    try {
        const Setting = db.getModel('res.setting');
        const v = await Setting.readStr('loyalty.expires_days');
        const n = parseInt(v);
        if (Number.isFinite(n) && n > 0) return n;
    } catch (e) { // optional setting — use default
    }
    return 0; // 0 = không hết hạn
}

/**
 * Chấm 1 chương trình cho 1 đơn hàng — dùng chung cho worker realtime và script
 * tích bù (scripts/backfill_order_awards.js).
 *
 * Idempotent: mỗi (program, event_ref, point_type) chỉ ghi 1 lần nhờ unique index
 * idx_loyalty_ptx_program_event_ref → chạy lại bao nhiêu lần cũng không nhân đôi điểm.
 *
 * @param {object}  opts.order       bản ghi sale.order
 * @param {Array}   opts.lines       sale.order.line của đơn
 * @param {object}  opts.program     loyalty.program cần chấm
 * @param {object}  opts.defaults    { status, maturityDays, expiresDays } — giá trị res.setting
 * @param {Date}    [opts.base_date] mốc tính matures_at/expires_at (mặc định: bây giờ).
 *                                   Script tích bù có thể truyền ngày đơn để điểm chín/hết hạn
 *                                   đúng như khi chương trình chạy đúng hạn.
 * @param {boolean} [opts.dry_run]   true = chỉ tính, không ghi ledger
 * @returns {Promise<{skipped?: string, awards: Array<{point_type, points, reward_id, tx_id, already}>}>}
 */
async function award_program_for_order(db, { order, lines, program, defaults, base_date, dry_run = false }) {
    const log = db.app.logger;
    const cfg = program.trigger_config || {};

    const requiredStatus = (cfg.status != null && cfg.status !== '')
        ? parseInt(cfg.status)
        : defaults.status;
    const requiredPaymentStatus = (cfg.payment_status != null && cfg.payment_status !== '')
        ? parseInt(cfg.payment_status)
        : null;

    log.info({
        program_id: program.id, program_name: program.name,
        requiredStatus, requiredPaymentStatus,
        orderStatus: order.status, orderPaymentStatus: order.payment_status,
    }, 'loyalty: checking program');

    if (order.status !== requiredStatus) {
        log.info({ program_id: program.id }, 'loyalty: status mismatch — skipped');
        return { skipped: 'status_mismatch', awards: [] };
    }
    if (requiredPaymentStatus !== null && order.payment_status !== requiredPaymentStatus) {
        log.info({ program_id: program.id }, 'loyalty: payment_status mismatch — skipped');
        return { skipped: 'payment_status_mismatch', awards: [] };
    }

    const ctx = {
        owner: order.owner,
        customer: order.customer,
        order,
        lines,
        trigger: TRIGGERS.ORDER_CREATED,
        trigger_data: { status: order.status },
    };
    const awards = await engine.evaluate(program, ctx, db);
    log.info({ program_id: program.id, awards_count: awards.length,
        awards: awards.map(a => ({ pt: a.point_type, pts: a.points })) },
        'loyalty: engine evaluate result');

    if (!awards.length) return { skipped: 'no_award', awards: [] };

    if (program.max_awards_per_member) {
        const Member = db.getModel('loyalty.member');
        const m = await Member.first([['owner', '=', order.owner], ['customer', '=', order.customer]]);
        if (m) {
            const already = await ledger.count_awards_for_program(db, { program: program.id, member: m.id });
            if (already >= program.max_awards_per_member) {
                log.info({ program_id: program.id, already }, 'loyalty: max_awards reached — skipped');
                return { skipped: 'max_awards_reached', awards: [] };
            }
        }
    }

    const from = base_date ? new Date(base_date) : new Date();

    const maturityDays = (cfg.maturity_days != null)
        ? parseInt(cfg.maturity_days)
        : defaults.maturityDays;
    let matures_at = null;
    if (maturityDays > 0) {
        matures_at = new Date(from);
        matures_at.setDate(matures_at.getDate() + maturityDays);
    }

    const expiresDays = (cfg.expires_days != null)
        ? parseInt(cfg.expires_days)
        : defaults.expiresDays;
    let expires_at = null;
    if (expiresDays > 0) {
        expires_at = new Date(from);
        expires_at.setDate(expires_at.getDate() + expiresDays);
    }

    const orderPaymentStatus = SALE_PAYMENT_STATUS_MAP[order.payment_status] || PAYMENT_STATUS.AWAIT;

    const applied = [];
    for (const a of awards) {
        const eventRef = `order:${order.id}:${a.reward_id}`;
        const already = await ledger.has_awarded(db, {
            program: program.id, event_ref: eventRef, point_type: a.point_type,
        });
        if (already) {
            log.info({ program_id: program.id, event_ref: eventRef, point_type: a.point_type },
                'loyalty: already awarded — skipped');
            applied.push({ ...a, already: true, tx_id: null });
            continue;
        }
        if (dry_run) {
            applied.push({ ...a, already: false, tx_id: null, matures_at, expires_at });
            continue;
        }
        const tx = await ledger.award_points(db, {
            owner: order.owner,
            customer: order.customer,
            point_type: a.point_type,
            program: program.id,
            sale_order: order.id,
            event_ref: eventRef,
            points: a.points,
            reason: REASONS.PROGRAM_AWARD,
            matures_at,
            expires_at,
            payment_status: orderPaymentStatus,
            meta: {
                trigger: TRIGGERS.ORDER_CREATED,
                reward_id: a.reward_id,
                reward_provider: a.reward_provider,
                status: order.status,
                payment_status: order.payment_status,
                maturity_days: maturityDays || 0,
                expires_days: expiresDays || 0,
                ...(base_date ? { backfilled_at: new Date().toISOString() } : {}),
            },
        });
        log.info({ tx_id: tx?.id, points: a.points, point_type: a.point_type, matures_at },
            'loyalty: points awarded!');
        applied.push({ ...a, already: false, tx_id: tx ? tx.id : null, matures_at, expires_at });
    }
    return { awards: applied };
}

async function on_sale_order_update(db, data) {
    const log = db.app.logger;
    log.info({ event_id: data.event_id, entity_id: data.id, changed: data.meta?.changed }, 'loyalty: sale.order:update received');

    const changed = data.meta && Array.isArray(data.meta.changed) ? data.meta.changed : [];
    const statusChanged  = changed.includes('status');
    const paymentChanged = changed.includes('payment_status');

    if (paymentChanged) {
        await sync_payment_status(db, data.id);
    }
    if (!statusChanged && !paymentChanged) {
        log.info('loyalty: skipped — neither status nor payment_status changed');
        return;
    }

    let lock = null;
    try {
        lock = await db.lock('loyalty-event:' + data.event_id, 30 * 1000);
    } catch (e) {
        log.info({ event_id: data.event_id }, 'loyalty: another process is handling this event — skipped');
        return;
    }

    try {
        const Order = db.getModel('sale.order', { user: { username: 'system', admin: true } });
        const OrderLine = db.getModel('sale.order.line', { user: { username: 'system', admin: true } });
        const Program = db.getModel('loyalty.program', { user: { username: 'system', admin: true } });

        let order;
        try {
            order = await Order.findById(data.id);
        } catch (e) {
            log.warn({ id: data.id, err: e.message }, 'loyalty: order not found');
            return;
        }

        log.info({ order_id: order.id, owner: order.owner, status: order.status, customer: order.customer },
            'loyalty: processing order');

        const programs = await Program.active_programs_for(TRIGGERS.ORDER_CREATED, order.owner);
        log.info({ count: programs.length, owner: order.owner }, 'loyalty: active programs found');
        if (!programs.length) return;

        const defaultStatus = await resolve_default_status(db);
        const defaultMaturityDays = await resolve_maturity_days(db);
        const defaultExpiresDays = await resolve_expires_days(db);
        const lines = await OrderLine.search([['order_id', '=', order.id]]);
        log.info({ lines: lines.length, defaultStatus, defaultMaturityDays }, 'loyalty: order lines loaded');

        const defaults = {
            status: defaultStatus,
            maturityDays: defaultMaturityDays,
            expiresDays: defaultExpiresDays,
        };

        for (const program of programs) {
            try {
                await award_program_for_order(db, { order, lines, program, defaults });
            } catch (e) {
                log.error({ program_id: program.id, order_id: order.id, err: e.message, stack: e.stack },
                    'loyalty order trigger failed');
            }
        }
    } finally {
        if (lock) lock.unlock();
    }
}

async function sync_payment_status(db, orderId) {
    const log = db.app.logger;
    const system = { user: { username: 'system', admin: true } };
    const Order = db.getModel('sale.order', system);
    const Tx = db.getModel('loyalty.point.transaction', system);

    let order;
    try {
        order = await Order.findById(orderId);
    } catch (e) {
        log.warn({ id: orderId, err: e.message }, 'loyalty: sync_payment_status — order not found');
        return;
    }
    const next = SALE_PAYMENT_STATUS_MAP[order.payment_status] || PAYMENT_STATUS.AWAIT;
    const rs = await Tx.pool.query({
        text: `UPDATE ${Tx.tableName}
                  SET payment_status = $1
                WHERE sale_order = $2
                  AND payment_status IS DISTINCT FROM $1`,
        values: [next, orderId],
    });
    if (rs.rowCount) {
        log.info({ order_id: orderId, payment_status: next, updated: rs.rowCount },
            'loyalty: synced payment_status for tx rows');
    }
}

const RETURN_ACCEPTED = 30;

async function on_sale_order_return_update(db, data) {
    const log = db.app.logger;
    log.info({ event_id: data.event_id, entity_id: data.id, changed: data.meta?.changed },
        'loyalty: sale.order.return:update received');

    if (!data.meta || !Array.isArray(data.meta.changed) || !data.meta.changed.includes('status')) {
        log.info('loyalty: return skipped — status not changed');
        return;
    }

    let lock = null;
    try {
        lock = await db.lock('loyalty-return-event:' + data.event_id, 30 * 1000);
    } catch (e) {
        log.info({ event_id: data.event_id }, 'loyalty: another process is handling this return event — skipped');
        return;
    }

    try {
        const system = { user: { username: 'system', admin: true } };
        const ReturnOrder = db.getModel('sale.order.return', system);
        const Order = db.getModel('sale.order', system);
        const Tx = db.getModel('loyalty.point.transaction', system);

        let returnOrder;
        try {
            returnOrder = await ReturnOrder.findById(data.id);
        } catch (e) {
            log.warn({ id: data.id, err: e.message }, 'loyalty: return order not found');
            return;
        }

        if (returnOrder.status !== RETURN_ACCEPTED) {
            log.info({ return_id: returnOrder.id, status: returnOrder.status },
                'loyalty: return not accepted — skipped');
            return;
        }

        const orderId = returnOrder.order_id;
        if (!orderId) {
            log.warn({ return_id: returnOrder.id }, 'loyalty: return has no order_id — skipped');
            return;
        }

        // Tìm tất cả transaction đã award cho đơn hàng gốc
        const awardedTxs = await Tx._search([
            ['sale_order', '=', orderId],
            ['reason', '=', REASONS.PROGRAM_AWARD],
            ['points', '>', 0],
        ]);

        if (!awardedTxs.length) {
            log.info({ order_id: orderId }, 'loyalty: no awarded transactions for this order — skipped');
            return;
        }

        // Tính tỉ lệ trả hàng để trừ điểm tương ứng
        let ratio = 1;
        try {
            const order = await Order.findById(orderId);
            if (order.total_cost && Number(order.total_cost) > 0 && returnOrder.amount) {
                ratio = Math.min(Number(returnOrder.amount) / Number(order.total_cost), 1);
            }
        } catch (e) {
            log.warn({ order_id: orderId, err: e.message },
                'loyalty: cannot load order for ratio calc — deducting full points');
        }

        log.info({ return_id: returnOrder.id, order_id: orderId, ratio, tx_count: awardedTxs.length },
            'loyalty: processing return deduction');

        for (const awarded of awardedTxs) {
            const eventRef = `return:${returnOrder.id}:${awarded.id}`;
            const already = await ledger.has_awarded(db, {
                program: awarded.program, event_ref: eventRef, point_type: awarded.point_type,
            });
            if (already) {
                log.info({ event_ref: eventRef }, 'loyalty: return deduction already processed — skipped');
                continue;
            }

            const deductPoints = -Math.round(Number(awarded.points) * ratio);
            if (deductPoints === 0) continue;

            try {
                // Deduction phải mature cùng lúc hoặc sau award gốc
                // để không trừ vào balance khi award chưa có hiệu lực
                const deductMaturesAt = awarded.matures_at || null;

                const tx = await ledger.award_points(db, {
                    owner: awarded.owner,
                    customer: awarded.customer,
                    point_type: awarded.point_type,
                    program: awarded.program,
                    sale_order: orderId,
                    event_ref: eventRef,
                    points: deductPoints,
                    reason: REASONS.RETURN_DEDUCT,
                    matures_at: deductMaturesAt,
                    source_tx: awarded.id,
                    meta: {
                        return_order_id: returnOrder.id,
                        original_tx_id: awarded.id,
                        original_points: Number(awarded.points),
                        return_amount: returnOrder.amount,
                        ratio,
                    },
                });
                log.info({ tx_id: tx?.id, points: deductPoints, point_type: awarded.point_type },
                    'loyalty: return deduction applied!');
            } catch (e) {
                log.warn({
                    awarded_tx: awarded.id, return_id: returnOrder.id,
                    attempted_deduct: deductPoints, err: e.message,
                }, 'loyalty: return deduction failed — balance insufficient, deduction skipped');
            }
        }
    } finally {
        if (lock) lock.unlock();
    }
}

const root = {
    listen: function (db) {
        db.app.logger.info('loyalty: worker listening on sale.order:update, sale.order.return:update');
        db.on('sale.order:update', (data) => {
            on_sale_order_update(db, data).catch(err => {
                db.app.logger.error({ err: err.message, stack: err.stack }, 'loyalty worker crashed');
            });
            // tự hoàn điểm trừ-vào-đơn khi đơn bị hủy / dòng LYTTT001 bị xóa/sửa
            order_payment.reconcile_order(db, data.id).catch(err => {
                db.app.logger.error({ err: err.message, stack: err.stack, id: data.id },
                    'loyalty order-payment reconcile crashed');
            });
        });
        db.on('sale.order.return:update', (data) => {
            on_sale_order_return_update(db, data).catch(err => {
                db.app.logger.error({ err: err.message, stack: err.stack }, 'loyalty return worker crashed');
            });
        });
    },
    on_sale_order_update,
    on_sale_order_return_update,
    award_program_for_order,
    resolve_default_status,
    resolve_maturity_days,
    resolve_expires_days,
};

module.exports = root;
