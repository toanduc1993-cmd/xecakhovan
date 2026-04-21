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

async function run_daily(db, { date_key } = {}) {
    const system = { user: { username: 'system', admin: true } };
    const Program = db.getModel('loyalty.program', system);
    const Customer = db.getModel('wh.customer', system);

    const today = moment(date_key, 'YYYY-MM-DD', true).isValid() ? moment(date_key) : moment();
    const dateKey = today.format('YYYY-MM-DD');
    const month = today.month() + 1;
    const day = today.date();

    const defaultMaturityDays = await resolve_maturity_days(db);
    const defaultExpiresDays = await resolve_expires_days(db);

    for (const trig of [TRIGGERS.BIRTHDAY, TRIGGERS.ESTABLISHED_DATE]) {
        const field = trig === TRIGGERS.BIRTHDAY ? 'birthday' : 'established_at';
        const programs = await Program._search([
            ['deleted_at', '=', 'NULL'],
            ['active', '=', true],
            ['trigger', '=', trig],
            ['effective_date', '<=', today.toDate()],
            ['expires_date', '>=', today.toDate()],
        ], { orderBy: ['priority', 'desc', 'id', 'asc'] });
        if (!programs.length) continue;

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
                    WHERE t.expires_at IS NOT NULL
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
    QUEUE_NAME,
};
