const { REASONS, PAYMENT_STATUS, is_rank } = require('../models/const');

/**
 * Award (or deduct) points for a (owner, customer) → writes an append-only ledger row
 * with balance_after computed under row lock to prevent races.
 *
 * When deducting (points < 0), performs FEFO allocation: deducts `remaining`
 * from award TXs with earliest expiry first.
 *
 * Loại điểm XÉT HẠNG (kind='rank') đi nhánh riêng: sổ cái là SUM(points) thuần nên
 * remaining/FEFO/maturity/expiry đều vô nghĩa, và balance_after được phép âm.
 *
 * @param {object} opts
 * @param {number} [opts.source_tx] - For return deducts: ID of the original award TX to prioritise.
 * @param {boolean} [opts.skip_recompute] - Bỏ qua recompute_tier (script backfill gọi 1 lần ở cuối).
 * @param {Date}   [opts.created_at] - Nắn ngày giao dịch (CHỈ script backfill dùng).
 * @returns {Promise<{id, points, balance_after, member, point_type} | null>}
 */
async function award_points(db, {
    owner, customer, point_type, program, sale_order, event_ref,
    points, reason, meta, matures_at, expires_at, source_tx, payment_status,
    skip_recompute, created_at,
}) {
    if (!points || points === 0) return null;

    const system = { user: { username: 'system', admin: true } };
    const PointType = db.getModel('loyalty.point.type', system);
    const Member = db.getModel('loyalty.member', system);
    const Tx = db.getModel('loyalty.point.transaction', system);

    const pt = await PointType.findById(point_type);
    const isGlobal = pt.owner == null;
    const rank = is_rank(pt);

    // Điểm xét hạng không có vòng đời điểm: không chín, không hết hạn, không FEFO.
    // Ép ở tầng ghi thay vì rải filter ở mọi nơi quét remaining/expires_at.
    if (rank) {
        matures_at = null;
        expires_at = null;
    }

    const member = await Member.ensure(owner, customer);

    const client = await db.pool.connect();
    try {
        await client.query('BEGIN');

        // Lock the latest TX row to serialise concurrent writes
        const keyCol = isGlobal ? 'customer' : 'member';
        const lockKey = isGlobal ? customer : member.id;
        const lockSql = `SELECT balance_after FROM ${Tx.tableName}
            WHERE ${keyCol}=$1 AND point_type=$2 ORDER BY id DESC LIMIT 1 FOR UPDATE`;
        const prev = await client.query({ text: lockSql, values: [lockKey, point_type] });
        const prevBalance = prev.rows.length ? Number(prev.rows[0].balance_after) : 0;
        const balance_after = prevBalance + Number(points);

        const isDeduct = Number(points) < 0;
        let allocations = null;
        // Guard số dư âm KHÔNG áp cho điểm xét hạng: nhiều phiếu trả từng phần trên cùng
        // một đơn có thể cộng dồn quá 100% dòng award gốc (ratio tính lại cho từng phiếu),
        // ném lỗi ở đây sẽ bị worker nuốt và khách giữ nguyên hạng của đơn đã trả.
        // ytd_earned đã bọc MAX(0, ...) nên số âm không lộ ra đâu cả.
        if (!rank && balance_after < 0) {
            throw new Error('Số dư điểm không đủ');
        }

        if (isDeduct && !rank) {
            // Check available balance (matured, non-expired remaining)
            const avRS = await client.query({
                text: `SELECT COALESCE(SUM(remaining), 0) AS available
                         FROM ${Tx.tableName}
                        WHERE ${keyCol}=$1 AND point_type=$2
                          AND remaining > 0
                          AND (matures_at IS NULL OR matures_at <= NOW())
                          AND (expires_at IS NULL OR expires_at > NOW())`,
                values: [lockKey, point_type],
            });
            const available = Number(avRS.rows[0].available);
            if (available < Math.abs(Number(points))) {
                throw new Error('Số dư điểm không đủ');
            }

            // FEFO allocation
            // For expiry deducts, skip expires_at check on source_tx (it's already expired)
            const skipExpiryCheck = reason === REASONS.EXPIRY_DEDUCT;
            allocations = await fefo_allocate(client, Tx.tableName, {
                keyCol, lockKey, point_type, amount: Math.abs(Number(points)),
                source_tx, skipExpiryCheck,
            });
        }

        const txMeta = { ...(meta || {}) };
        if (allocations) {
            txMeta._allocations = allocations;
        }

        const rs = await Tx._write({
            owner,
            member: member.id,
            customer,
            point_type,
            program: program || null,
            sale_order: sale_order || null,
            event_ref: event_ref || null,
            points,
            balance_after,
            // remaining = NULL cho điểm xét hạng: mọi câu quét `remaining > 0`
            // (expire_points, clear_inactive_points, available_balance, view member.points)
            // tự động bỏ qua loại này — bất biến tầng ghi thay cho filter phải-nhớ.
            remaining: (isDeduct || rank) ? null : Number(points),
            matures_at: matures_at || null,
            expires_at: expires_at || null,
            reason: reason || REASONS.PROGRAM_AWARD,
            payment_status: payment_status || PAYMENT_STATUS.PAID,
            meta: Object.keys(txMeta).length ? txMeta : null,
        }, { _client: client });

        // Nắn ngày giao dịch — CHỈ script backfill dùng. Không truyền qua _write được:
        // Model._write ghi đè args.created_at = new Date() ở cả hai nhánh insert.
        if (created_at) {
            await client.query({
                text: `UPDATE ${Tx.tableName} SET created_at=$1 WHERE id=$2`,
                values: [created_at, rs.id],
            });
        }

        await client.query('COMMIT');
        client.emit('committed');

        if (!skip_recompute) {
            await recompute_tier(db, member, pt, isGlobal, customer);
        }

        return {
            id: rs.id,
            points: Number(points),
            balance_after,
            member: member.id,
            point_type,
        };
    } catch (e) {
        await client.query('ROLLBACK');
        throw e;
    } finally {
        client.release();
    }
}

/**
 * FEFO (First Expiry First Out) allocation.
 * Deducts `amount` from award TXs with remaining > 0, ordered by earliest expiry.
 * If source_tx is provided (return deduct), that TX is deducted first.
 *
 * Must be called within a transaction with row locks already held.
 *
 * @returns {Array<{tx_id, points}>} allocation records
 */
async function fefo_allocate(client, tableName, { keyCol, lockKey, point_type, amount, source_tx, skipExpiryCheck }) {
    const allocations = [];
    let toDeduct = amount;

    // Step 1: If source_tx provided, deduct from it first
    if (source_tx && toDeduct > 0) {
        const expiryFilter = skipExpiryCheck ? '' : 'AND (expires_at IS NULL OR expires_at > NOW())';
        const srcRS = await client.query({
            text: `SELECT id, remaining FROM ${tableName}
                    WHERE id=$1 AND remaining > 0
                      AND (matures_at IS NULL OR matures_at <= NOW())
                      ${expiryFilter}
                    FOR UPDATE`,
            values: [source_tx],
        });
        if (srcRS.rows.length) {
            const src = srcRS.rows[0];
            const take = Math.min(toDeduct, Number(src.remaining));
            await client.query({
                text: `UPDATE ${tableName} SET remaining = remaining - $1 WHERE id = $2`,
                values: [take, src.id],
            });
            allocations.push({ tx_id: src.id, points: take });
            toDeduct -= take;
        }
    }

    // Step 2: FEFO — deduct from earliest-expiring TXs
    if (toDeduct > 0) {
        const sources = await client.query({
            text: `SELECT id, remaining FROM ${tableName}
                    WHERE ${keyCol}=$1 AND point_type=$2
                      AND remaining > 0
                      AND (matures_at IS NULL OR matures_at <= NOW())
                      AND (expires_at IS NULL OR expires_at > NOW())
                      ${source_tx ? 'AND id <> $3' : ''}
                    ORDER BY expires_at ASC NULLS LAST, id ASC
                    FOR UPDATE`,
            values: source_tx ? [lockKey, point_type, source_tx] : [lockKey, point_type],
        });

        for (const src of sources.rows) {
            if (toDeduct <= 0) break;
            const take = Math.min(toDeduct, Number(src.remaining));
            await client.query({
                text: `UPDATE ${tableName} SET remaining = remaining - $1 WHERE id = $2`,
                values: [take, src.id],
            });
            allocations.push({ tx_id: src.id, points: take });
            toDeduct -= take;
        }
    }

    return allocations;
}


/**
 * Xét lại hạng của member trên MỘT loại điểm.
 * Chỉ loại điểm xét hạng (kind='rank') mới có hạng — loại tiêu dùng return sớm,
 * không tạo dòng loyalty_member_tier rác.
 *
 * Nhận nguyên bản ghi `pt` thay vì id: cả 2 caller đều đã load sẵn, và caller trong
 * recompute_all_tiers là vòng lặp per (member × point_type) nên thêm findById là lãng phí.
 */
async function recompute_tier(db, member, pt, isGlobal, customer_id) {
    if (!is_rank(pt)) return;
    const point_type_id = pt.id;
    const system = { user: { username: 'system', admin: true } };
    const Tx = db.getModel('loyalty.point.transaction', system);
    const Tier = db.getModel('loyalty.tier', system);
    const MemberTier = db.getModel('loyalty.member.tier', system);

    // Xét hạng dựa trên điểm tích lũy trong năm (YTD earned), không phải điểm khả dụng.
    const ranking = await Tx.ytd_earned(member.id, point_type_id, {
        isGlobal,
        customerId: customer_id,
    });

    const candidates = await Tier._search([
        ['deleted_at', '=', 'NULL'],
        ['owner', '=', member.owner],
        ['point_type', '=', point_type_id],
        ['min_points', '<=', ranking],
    ], { orderBy: ['min_points', 'desc', 'ordering', 'desc'], limit: 1 });

    const nextTier = candidates.length ? candidates[0].id : null;

    // Upsert tier per (member, point_type)
    const existing = await MemberTier._search([
        ['member', '=', member.id],
        ['point_type', '=', point_type_id],
    ], { limit: 1 });

    let TierHistory;
    try { TierHistory = db.getModel('loyalty.tier.history', system); } catch (e) { TierHistory = null; }

    if (existing.length) {
        if (existing[0].tier !== nextTier) {
            await MemberTier._write({ id: existing[0].id, tier: nextTier });
            if (TierHistory) {
                await TierHistory._write({
                    member: member.id,
                    point_type: point_type_id,
                    old_tier: existing[0].tier,
                    new_tier: nextTier,
                    reason: 'point_change',
                    changed_at: new Date(),
                });
            }
        }
    } else {
        await MemberTier._write({ member: member.id, point_type: point_type_id, tier: nextTier });
        if (TierHistory && nextTier !== null) {
            await TierHistory._write({
                member: member.id,
                point_type: point_type_id,
                old_tier: null,
                new_tier: nextTier,
                reason: 'point_change',
                changed_at: new Date(),
            });
        }
    }
}

/**
 * Generic idempotency check via event_ref.
 * Returns true if (program, event_ref, point_type) already exists.
 */
async function has_awarded(db, { program, event_ref, point_type }) {
    if (!program || !event_ref) return false;
    const Tx = db.getModel('loyalty.point.transaction');
    const domains = [
        ['program', '=', program],
        ['event_ref', '=', event_ref],
    ];
    if (point_type) domains.push(['point_type', '=', point_type]);
    const existing = await Tx._search(domains, { limit: 1 });
    return existing.length > 0;
}

/**
 * Đếm số LẦN award của một chương trình cho một member — dùng cho max_awards_per_member.
 *
 * Phải cắt hậu tố ':<reward_id>' khỏi event_ref trước khi COUNT DISTINCT: một chương trình
 * có nhiều dòng reward (điển hình: 1 dòng điểm tiêu dùng + 1 dòng điểm xét hạng) nên MỘT sự
 * kiện sinh ra nhiều giao dịch với event_ref khác nhau chỉ ở hậu tố đó — đếm thô sẽ làm giới
 * hạn "số lần award/member" bị chia cho số dòng reward.
 *
 * Không dùng COALESCE(sale_order, ...): chỉ gộp đúng cho trigger đơn hàng. Trigger sinh nhật /
 * kỷ niệm có sale_order = NULL và event_ref = 'birthday:<cust>:<date>:<reward_id>' → vẫn nhân
 * đôi. Cắt hậu tố là cách đồng nhất cho MỌI trigger.
 */
async function count_awards_for_program(db, { program, member }) {
    const Tx = db.getModel('loyalty.point.transaction');
    const rs = await Tx.pool.query({
        text: `SELECT COUNT(DISTINCT COALESCE(regexp_replace(event_ref, ':[0-9]+$', ''), id::text)) AS total
            FROM ${Tx.tableName} WHERE program=$1 AND member=$2`,
        values: [program, member],
    });
    return parseInt(rs.rows[0]?.total || 0);
}

module.exports = {
    award_points,
    recompute_tier,
    has_awarded,
    count_awards_for_program,
};
