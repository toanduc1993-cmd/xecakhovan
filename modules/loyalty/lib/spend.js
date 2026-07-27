const providers = require('../providers');

/**
 * Đánh giá eligibility cho một lần tiêu điểm (đổi quà / sau này: trừ vào đơn).
 *
 * Lấy chính sách tiêu điểm active có ưu tiên cao nhất cho (owner, point_type),
 * đánh giá các điều kiện theo conditions_logic (AND/OR), giống lib/engine.evaluate.
 * Không có chính sách → mặc định cho phép.
 *
 * @param {object} db
 * @param {object} ctx { owner, customer, member, point_type, amount_points, spend_mode, item }
 * @returns {Promise<{allowed: boolean, reason: string|null, policy_id: number|null}>}
 */
async function check_eligibility(db, ctx) {
    const log = db.app.logger;
    const system = { user: { username: 'system', admin: true } };
    const Policy = db.getModel('loyalty.spend.policy', system);

    // Nếu ctx có reward_item → dùng scope-hẹp (policy gắn quà cụ thể + policy áp toàn bộ).
    // Không có (vd order_payment) → dùng scope tổng theo owner+point_type.
    const policies = ctx.reward_item
        ? await Policy.active_policies_for_reward(ctx.owner, ctx.point_type, ctx.reward_item)
        : await Policy.active_policies_for(ctx.owner, ctx.point_type);
    if (!policies.length) return { allowed: true, reason: null, policy_id: null, cap: null };

    // Đánh giá TẤT CẢ policy — phải pass TẤT CẢ (AND). Cap = min các cap.
    let cap = Infinity;
    const failures = [];
    const passed_ids = [];
    for (const policy of policies) {
        const elig = await _check_conditions(db, policy, ctx, log);
        if (!elig.pass) { failures.push(elig.reason); continue; }
        const c = await _compute_cap(db, policy, ctx, log);
        if (Number.isFinite(c)) cap = Math.min(cap, c);
        passed_ids.push(policy.id);
    }
    if (failures.length) {
        return { allowed: false, policy_id: policies[0].id, cap: null, reason: failures.join(' | ') };
    }
    const amount = Number(ctx.amount_points);
    if (Number.isFinite(cap) && Number.isFinite(amount) && amount > cap) {
        return {
            allowed: false, policy_id: passed_ids[0] || policies[0].id, cap,
            reason: `Vượt giới hạn ${cap.toLocaleString('vi')} điểm/lần theo chính sách tiêu điểm`,
        };
    }
    return {
        allowed: true, reason: null,
        policy_id: passed_ids[0] || null,
        policy_ids: passed_ids,
        cap: Number.isFinite(cap) ? cap : null,
    };
}

/** Phần 1: đánh giá điều kiện eligibility (AND/OR). */
async function _check_conditions(db, policy, ctx, log) {
    const system = { user: { username: 'system', admin: true } };
    const Condition = db.getModel('loyalty.spend.policy.condition', system);
    const conditions = await Condition.search([['policy', '=', policy.id]], {
        orderBy: ['ordering', 'asc', 'id', 'asc'],
    });
    if (!conditions.length) return { pass: true };

    const results = [];
    for (const c of conditions) {
        if (!providers.has('spend_condition', c.condition_provider)) {
            log.warn({ policy: policy.id, provider: c.condition_provider },
                'loyalty spend: unknown condition provider — treating as fail');
            results.push({ ok: false, provider: c.condition_provider });
            continue;
        }
        try {
            const p = providers.create('spend_condition', c.condition_provider, c.config || {});
            const ok = await p.check(ctx, db);
            results.push({ ok: !!ok, provider: c.condition_provider, notes: c.notes });
        } catch (e) {
            log.warn({ policy: policy.id, provider: c.condition_provider, err: e.message },
                'loyalty spend: condition check threw');
            results.push({ ok: false, provider: c.condition_provider });
        }
    }

    const pass = policy.conditions_logic === 'OR'
        ? results.some(r => r.ok)
        : results.every(r => r.ok);
    if (pass) return { pass: true };

    const failed = results.filter(r => !r.ok).map(r => r.notes || _reason_label(r.provider));
    return { pass: false, reason: `Không đủ điều kiện theo chính sách "${policy.name}": ${failed.join(', ')}` };
}

/** Phần 2: tính trần điểm/lần = min các cap từ provider spend_limit. Infinity = không chặn. */
async function _compute_cap(db, policy, ctx, log) {
    const system = { user: { username: 'system', admin: true } };
    const Limit = db.getModel('loyalty.spend.policy.limit', system);
    const limits = await Limit.search([['policy', '=', policy.id]], {
        orderBy: ['ordering', 'asc', 'id', 'asc'],
    });
    let cap = Infinity;
    for (const l of limits) {
        if (!providers.has('spend_limit', l.limit_provider)) {
            log.warn({ policy: policy.id, provider: l.limit_provider },
                'loyalty spend: unknown limit provider — bỏ qua');
            continue;
        }
        try {
            const p = providers.create('spend_limit', l.limit_provider, l.config || {});
            const c = await p.calculate(ctx, db);
            if (Number.isFinite(c)) cap = Math.min(cap, c);
        } catch (e) {
            log.warn({ policy: policy.id, provider: l.limit_provider, err: e.message },
                'loyalty spend: limit calculate threw');
        }
    }
    return cap;
}

function _reason_label(provider) {
    switch (provider) {
        case 'max_redemptions': return 'vượt giới hạn số lần đổi';
        case 'points_range':    return 'số điểm ngoài khoảng cho phép';
        case 'member_tier':     return 'hạng thành viên không phù hợp';
        case 'customer_group':  return 'không thuộc nhóm khách hàng';
        case 'member_tenure':   return 'chưa đủ tuổi thành viên';
        default:                return provider;
    }
}

module.exports = { check_eligibility };
