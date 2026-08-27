const moment = require('moment');
const { TRIGGERS, REASONS } = require('./models/const');
const engine = require('./lib/engine');
const ledger = require('./lib/ledger');

const QUEUE_NAME = 'loyalty-daily';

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
    return 0;
}

async function resolve_inactive_clear_months(db) {
    try {
        const Setting = db.getModel('res.setting');
        const v = await Setting.readStr('loyalty.inactive_clear_months');
        const n = parseInt(v);
        if (Number.isFinite(n) && n >= 0) return n;
    } catch (e) { // optional setting — use default
    }
    return 12;
}

async function run_daily(db, { date_key } = {}) {
    const system = { user: { username: 'system', admin: true } };
    const Program = db.getModel('loyalty.program', system);
    const Customer = db.getModel('wh.customer', system);
    const Member = db.getModel('loyalty.member', system);

    const today = moment(date_key, 'YYYY-MM-DD', true).isValid() ? moment(date_key) : moment();
    const dateKey = today.format('YYYY-MM-DD');
    const month = today.month() + 1;
    const day = today.date();

    const defaultMaturityDays = await resolve_maturity_days(db);
    const defaultExpiresDays = await resolve_expires_days(db);

    const dateBasedTriggers = [
        TRIGGERS.BIRTHDAY,
        TRIGGERS.ESTABLISHED_DATE,
        TRIGGERS.MEMBER_ANNIVERSARY,
    ];

    for (const trig of dateBasedTriggers) {
        const programs = await Program._search([
            ['deleted_at', '=', 'NULL'],
            ['active', '=', true],
            ['trigger', '=', trig],
            ['effective_date', '<=', today.toDate()],
            ['expires_date', '>=', today.toDate()],
        ], { orderBy: ['priority', 'desc', 'id', 'asc'] });
        if (!programs.length) continue;

        if (trig === TRIGGERS.MEMBER_ANNIVERSARY) {
            // Anniversary scope = từng (owner, customer) đã trở thành thành viên
            // có joined_at đúng tháng/ngày hôm nay (bỏ qua trùng ngày tham gia năm hiện tại).
            const ownerIds = Array.from(new Set(programs.map(p => p.owner)));
            const rs = await Member.pool.query({
                text: `SELECT id, owner, customer, joined_at FROM loyalty_member
                        WHERE owner = ANY($1::int[])
                          AND EXTRACT(MONTH FROM joined_at) = $2
                          AND EXTRACT(DAY FROM joined_at)   = $3
                          AND EXTRACT(YEAR FROM joined_at)  < $4`,
                values: [ownerIds, month, day, today.year()],
            });
            const byOwner = {};
            for (const r of rs.rows) {
                if (!byOwner[r.owner]) byOwner[r.owner] = [];
                byOwner[r.owner].push({ customer: r.customer, joined_at: r.joined_at });
            }
            await award_member_anniversary(db, {
                programs, byOwner, dateKey, today,
                defaultMaturityDays, defaultExpiresDays,
            });
            continue;
        }

        const field = trig === TRIGGERS.BIRTHDAY ? 'birthday' : 'established_at';
        const rs = await Customer.pool.query({
            text: `SELECT id FROM wh_customer
                    WHERE ${field} IS NOT NULL
                      AND EXTRACT(MONTH FROM ${field}) = $1
                      AND EXTRACT(DAY FROM ${field})   = $2`,
            values: [month, day],
        });
        const customerIds = rs.rows.map(r => r.id);
        if (!customerIds.length) continue;

        for (const program of programs) {
            const maturityDays = (program.trigger_config && program.trigger_config.maturity_days != null)
                ? parseInt(program.trigger_config.maturity_days)
                : defaultMaturityDays;
            let matures_at = null;
            if (maturityDays > 0) {
                matures_at = new Date();
                matures_at.setDate(matures_at.getDate() + maturityDays);
            }

            const expiresDays = (program.trigger_config && program.trigger_config.expires_days != null)
                ? parseInt(program.trigger_config.expires_days)
                : defaultExpiresDays;
            let expires_at = null;
            if (expiresDays > 0) {
                expires_at = new Date();
                expires_at.setDate(expires_at.getDate() + expiresDays);
            }

            for (const customerId of customerIds) {
                try {
                    if (program.max_awards_per_member) {
                        const Member = db.getModel('loyalty.member');
                        const m = await Member.first([['owner', '=', program.owner], ['customer', '=', customerId]]);
                        if (m) {
                            const already = await ledger.count_awards_for_program(db, { program: program.id, member: m.id });
                            if (already >= program.max_awards_per_member) continue;
                        }
                    }

                    const ctx = {
                        owner: program.owner,
                        customer: customerId,
                        trigger: trig,
                        trigger_data: { date: dateKey, field },
                    };
                    const awards = await engine.evaluate(program, ctx, db);
                    if (!awards.length) continue;

                    for (const a of awards) {
                        const eventRef = `${trig}:${customerId}:${dateKey}:${a.reward_id}`;
                        const alreadyAwarded = await ledger.has_awarded(db, {
                            program: program.id, event_ref: eventRef, point_type: a.point_type,
                        });
                        if (alreadyAwarded) continue;

                        await ledger.award_points(db, {
                            owner: program.owner,
                            customer: customerId,
                            point_type: a.point_type,
                            program: program.id,
                            event_ref: eventRef,
                            points: a.points,
                            reason: REASONS.PROGRAM_AWARD,
                            matures_at,
                            expires_at,
                            meta: {
                                trigger: trig,
                                date_key: dateKey,
                                reward_id: a.reward_id,
                                reward_provider: a.reward_provider,
                                maturity_days: maturityDays || 0,
                                expires_days: expiresDays || 0,
                            },
                        });
                    }
                } catch (e) {
                    db.app.logger.error({
                        program: program.id, customer: customerId, trig, err: e.message,
                    }, 'loyalty scheduled trigger failed');
                }
            }
        }
    }
    await expire_points(db);
    await clear_inactive_points(db);

    // Đầu năm: YTD reset về 0 → recompute hạng cho mọi (member, point_type)
    // kể cả những member không phát sinh giao dịch.
    if (today.month() === 0 && today.date() === 1) {
        await recompute_all_tiers(db);
    }
}

async function recompute_all_tiers(db) {
    const log = db.app.logger;
    const system = { user: { username: 'system', admin: true } };
    const Member = db.getModel('loyalty.member', system);
    const MemberTier = db.getModel('loyalty.member.tier', system);
    const PointType = db.getModel('loyalty.point.type', system);

    log.info('loyalty: recompute_all_tiers — year rollover');

    // Mỗi (member, point_type) đang có hoặc đã từng có trong loyalty_member_tier.
    const rs = await MemberTier.pool.query({
        text: `SELECT mt.member, mt.point_type
                 FROM ${MemberTier.tableName} mt`,
    });

    let count = 0;
    for (const row of rs.rows) {
        try {
            const member = await Member.findById(row.member);
            if (!member) continue;
            const pt = await PointType.findById(row.point_type);
            if (!pt) continue;
            const isGlobal = pt.owner == null;
            await ledger.recompute_tier(db, member, pt, isGlobal, member.customer);
            count++;
        } catch (e) {
            log.error({
                member: row.member, point_type: row.point_type, err: e.message,
            }, 'loyalty: recompute_all_tiers failed for member/type');
        }
    }
    log.info({ count }, 'loyalty: recompute_all_tiers done');
}

async function award_member_anniversary(db, {
    programs, byOwner, dateKey, today,
    defaultMaturityDays, defaultExpiresDays,
}) {
    const log = db.app.logger;

    for (const program of programs) {
        const members = byOwner[program.owner] || [];
        if (!members.length) continue;

        const maturityDays = (program.trigger_config && program.trigger_config.maturity_days != null)
            ? parseInt(program.trigger_config.maturity_days)
            : defaultMaturityDays;
        let matures_at = null;
        if (maturityDays > 0) {
            matures_at = new Date();
            matures_at.setDate(matures_at.getDate() + maturityDays);
        }

        const expiresDays = (program.trigger_config && program.trigger_config.expires_days != null)
            ? parseInt(program.trigger_config.expires_days)
            : defaultExpiresDays;
        let expires_at = null;
        if (expiresDays > 0) {
            expires_at = new Date();
            expires_at.setDate(expires_at.getDate() + expiresDays);
        }

        const minYears = (program.trigger_config && program.trigger_config.min_years != null)
            ? parseInt(program.trigger_config.min_years)
            : 1;

        for (const m of members) {
            const yearsSinceJoin = today.year() - moment(m.joined_at).year();
            if (yearsSinceJoin < minYears) continue;

            try {
                if (program.max_awards_per_member) {
                    const Member = db.getModel('loyalty.member');
                    const mr = await Member.first([
                        ['owner', '=', program.owner],
                        ['customer', '=', m.customer],
                    ]);
                    if (mr) {
                        const already = await ledger.count_awards_for_program(db, {
                            program: program.id, member: mr.id,
                        });
                        if (already >= program.max_awards_per_member) continue;
                    }
                }

                const ctx = {
                    owner: program.owner,
                    customer: m.customer,
                    trigger: TRIGGERS.MEMBER_ANNIVERSARY,
                    trigger_data: {
                        date: dateKey,
                        years: yearsSinceJoin,
                        joined_at: m.joined_at,
                    },
                };
                const awards = await engine.evaluate(program, ctx, db);
                if (!awards.length) continue;

                for (const a of awards) {
                    const eventRef = `${TRIGGERS.MEMBER_ANNIVERSARY}:${m.customer}:${today.year()}:${a.reward_id}`;
                    const alreadyAwarded = await ledger.has_awarded(db, {
                        program: program.id, event_ref: eventRef, point_type: a.point_type,
                    });
                    if (alreadyAwarded) continue;

                    await ledger.award_points(db, {
                        owner: program.owner,
                        customer: m.customer,
                        point_type: a.point_type,
                        program: program.id,
                        event_ref: eventRef,
                        points: a.points,
                        reason: REASONS.PROGRAM_AWARD,
                        matures_at,
                        expires_at,
                        meta: {
                            trigger: TRIGGERS.MEMBER_ANNIVERSARY,
                            date_key: dateKey,
                            reward_id: a.reward_id,
                            reward_provider: a.reward_provider,
                            years_since_join: yearsSinceJoin,
                            maturity_days: maturityDays || 0,
                            expires_days: expiresDays || 0,
                        },
                    });
                }
            } catch (e) {
                log.error({
                    program: program.id, customer: m.customer, err: e.message,
                }, 'loyalty member_anniversary failed');
            }
        }
    }
}

/**
 * Clear available points cho mỗi (customer, point_type) không có giao dịch
 * tích điểm (points > 0) trong N tháng. Cutoff lấy từ setting
 * loyalty.inactive_clear_months (0 = tắt).
 */
async function clear_inactive_points(db) {
    const months = await resolve_inactive_clear_months(db);
    if (!months || months <= 0) return;

    const log = db.app.logger;
    const Tx = db.getModel('loyalty.point.transaction', { user: { username: 'system', admin: true } });

    // Tìm (member, point_type) có remaining > 0 mà lần tích điểm gần nhất
    // (PROGRAM_AWARD hoặc MANUAL_ADJUST với points > 0) đã quá `months` tháng.
    const rs = await Tx.pool.query({
        text: `
            WITH last_earn AS (
                SELECT t.member, t.point_type,
                       MAX(t.created_at) AS last_earn_at
                  FROM ${Tx.tableName} t
                 WHERE t.points > 0
                   AND t.reason IN ($1, $2)
                 GROUP BY t.member, t.point_type
            ),
            balances AS (
                SELECT t.owner, t.member, t.customer, t.point_type,
                       SUM(CASE
                               WHEN t.remaining > 0
                                    AND (t.matures_at IS NULL OR t.matures_at <= NOW())
                                    AND (t.expires_at IS NULL OR t.expires_at > NOW())
                               THEN t.remaining
                               ELSE 0
                           END) AS available
                  FROM ${Tx.tableName} t
                  JOIN loyalty_point_type pt ON pt.id = t.point_type
                 -- Hàng rào: điểm xét hạng đã có remaining = NULL (lib/ledger.js) nên
                 -- không bao giờ lọt vào đây. Giữ điều kiện này làm lớp phòng vệ thứ hai.
                 WHERE pt.kind <> 'rank'
                 GROUP BY t.owner, t.member, t.customer, t.point_type
            )
            SELECT b.owner, b.member, b.customer, b.point_type, b.available,
                   le.last_earn_at
              FROM balances b
              JOIN last_earn le
                ON le.member = b.member AND le.point_type = b.point_type
             WHERE b.available > 0
               AND le.last_earn_at < NOW() - ($3 || ' months')::interval
        `,
        values: [REASONS.PROGRAM_AWARD, REASONS.MANUAL_ADJUST, String(months)],
    });

    if (!rs.rows.length) return;
    log.info({ count: rs.rows.length, months }, 'loyalty: clearing inactive available points');

    for (const row of rs.rows) {
        const available = Number(row.available);
        if (available <= 0) continue;
        const eventRef = `inactivity:${row.member}:${row.point_type}:${new Date().toISOString().slice(0, 10)}`;
        try {
            await ledger.award_points(db, {
                owner:      row.owner,
                customer:   row.customer,
                point_type: row.point_type,
                points:     -available,
                reason:     REASONS.INACTIVITY_CLEAR,
                event_ref:  eventRef,
                meta:       {
                    last_earn_at: row.last_earn_at,
                    cleared_months: months,
                    cleared_available: available,
                },
            });
        } catch (e) {
            log.error({
                member: row.member, point_type: row.point_type, err: e.message,
            }, 'loyalty: clear_inactive_points failed for member/type');
        }
    }
}

async function expire_points(db) {
    const log = db.app.logger;
    const Tx = db.getModel('loyalty.point.transaction', { user: { username: 'system', admin: true } });

    const BATCH = 500;
    let processed = 0;
    let batchRows;

    do {
        const rs = await Tx.pool.query({
            text: `SELECT t.id, t.owner, t.customer, t.point_type, t.remaining
                     FROM ${Tx.tableName} t
                     JOIN loyalty_point_type pt ON pt.id = t.point_type
                    WHERE pt.kind <> 'rank'
                      -- Thừa trên thực tế: điểm xét hạng luôn có expires_at = NULL và
                      -- remaining = NULL. Giữ làm hàng rào, không phải cơ chế chính.
                      AND t.expires_at IS NOT NULL
                      AND t.expires_at <= NOW()
                      AND t.remaining > 0
                    ORDER BY t.id
                    LIMIT $1`,
            values: [BATCH],
        });
        batchRows = rs.rows;

        if (!batchRows.length) break;
        log.info({ count: batchRows.length, processed }, 'loyalty: processing expired points batch');

        for (const row of batchRows) {
            try {
                await ledger.award_points(db, {
                    owner:      row.owner,
                    customer:   row.customer,
                    point_type: row.point_type,
                    points:     -Number(row.remaining),
                    reason:     REASONS.EXPIRY_DEDUCT,
                    event_ref:  `expiry:${row.id}`,
                    source_tx:  row.id,
                    meta:       { original_tx: row.id, original_remaining: Number(row.remaining) },
                });
                processed++;
            } catch (e) {
                log.error({ tx_id: row.id, err: e.message }, 'loyalty: expire_points failed for tx');
            }
        }
    } while (batchRows.length === BATCH);

    if (processed > 0) {
        log.info({ total: processed }, 'loyalty: expire_points completed');
    }
}

async function resolve_cron(db) {
    try {
        const Setting = db.getModel('res.setting');
        const cron = await Setting.readStr('loyalty.scheduler.cron');
        if (cron) return cron;
    } catch (e) { // optional setting — use default
    }
    return '0 1 * * *';
}

function start(db) {
    if (typeof db.queue !== 'function') return;
    const queue = db.queue(QUEUE_NAME);
    queue.process(async (job) => {
        await run_daily(db, job.data || {});
    });
    resolve_cron(db).then(cron => {
        queue.add({}, {
            repeat: { cron, tz: 'Asia/Ho_Chi_Minh' },
            jobId: `${QUEUE_NAME}-repeat`,
        }).catch(err => db.app.logger.error({ err: err.message }, 'failed to schedule loyalty daily'));
    });
}

module.exports = {
    start,
    run_daily,
    expire_points,
    clear_inactive_points,
    recompute_all_tiers,
    QUEUE_NAME,
};
