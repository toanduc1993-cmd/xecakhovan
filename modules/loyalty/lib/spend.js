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
    const Condition = db.getModel('loyalty.spend.policy.condition', system);

    const policies = await Policy.active_policies_for(ctx.owner, ctx.point_type);
    if (!policies.length) return { allowed: true, reason: null, policy_id: null };

    const policy = policies[0]; // ưu tiên cao nhất
    const conditions = await Condition.search([['policy', '=', policy.id]], {
        orderBy: ['ordering', 'asc', 'id', 'asc'],
    });
    if (!conditions.length) return { allowed: true, reason: null, policy_id: policy.id };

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

    if (pass) return { allowed: true, reason: null, policy_id: policy.id };

    const failed = results.filter(r => !r.ok).map(r => r.notes || _reason_label(r.provider));
    return {
        allowed: false,
        policy_id: policy.id,
        reason: `Không đủ điều kiện theo chính sách "${policy.name}": ${failed.join(', ')}`,
    };
}

function _reason_label(provider) {
    switch (provider) {
        case 'max_redemptions': return 'vượt giới hạn số lần đổi';
        case 'points_range':    return 'số điểm ngoài khoảng cho phép';
        case 'member_tier':     return 'hạng thành viên không phù hợp';
        case 'customer_group':  return 'không thuộc nhóm khách hàng';
        default:                return provider;
    }
}

module.exports = { check_eligibility };
