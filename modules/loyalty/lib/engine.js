const providers = require('../providers');

async function evaluate(program, ctx, db, visited = new Set()) {
    const log = db.app.logger;

    // Cycle detection
    if (visited.has(program.id)) {
        log.warn({ program_id: program.id }, 'loyalty engine: circular program reference — skipped');
        return [];
    }
    visited.add(program.id);

    const Condition = db.getModel('loyalty.program.condition');
    const Reward    = db.getModel('loyalty.program.reward');

    const conditions = await Condition.search([['program', '=', program.id]], {
        orderBy: ['ordering', 'asc', 'id', 'asc'],
    });
    const checks = [];
    for (const c of conditions) {
        if (!providers.has('condition', c.condition_provider)) {
            checks.push(false);
            log.warn({ program: program.id, provider: c.condition_provider },
                'unknown condition provider — treating as fail');
            continue;
        }
        try {
            const p = providers.create('condition', c.condition_provider, c.config || {});
            checks.push(await p.check(ctx, db));
        } catch (e) {
            log.warn({ program: program.id, provider: c.condition_provider, err: e.message },
                'condition check threw');
            checks.push(false);
        }
    }
    const pass = program.conditions_logic === 'OR'
        ? (checks.length === 0 ? true : checks.some(Boolean))
        : checks.every(Boolean);
    if (!pass) return [];

    const rewards = await Reward.search([['program', '=', program.id]], {
        orderBy: ['ordering', 'asc', 'id', 'asc'],
    });
    const awards = [];
    for (const r of rewards) {
        // Sub-program delegation
        if (r.reward_provider === 'run_program') {
            const subId = r.config && r.config.program_id;
            if (!subId) {
                log.warn({ program: program.id, reward: r.id }, 'loyalty engine: run_program reward has no program_id — skipped');
                continue;
            }
            let subProgram;
            try {
                const Program = db.getModel('loyalty.program', { user: { username: 'system', admin: true } });
                subProgram = await Program.findById(subId);
            } catch (e) {
                log.warn({ program: program.id, sub_program_id: subId, err: e.message },
                    'loyalty engine: sub-program not found — skipped');
                continue;
            }
            if (!subProgram) {
                log.warn({ program: program.id, sub_program_id: subId }, 'loyalty engine: sub-program not found — skipped');
                continue;
            }
            if (subProgram.trigger !== 'manual') {
                log.warn({ program: program.id, sub_program_id: subId, trigger: subProgram.trigger },
                    'loyalty engine: sub-program trigger is not manual — skipped');
                continue;
            }
            if (!subProgram.active) {
                log.warn({ program: program.id, sub_program_id: subId },
                    'loyalty engine: sub-program is inactive — skipped');
                continue;
            }
            // Pass a copy of visited so sibling branches remain independent
            const subAwards = await evaluate(subProgram, ctx, db, new Set([...visited]));
            awards.push(...subAwards);
            continue;
        }

        if (!providers.has('reward', r.reward_provider)) {
            log.warn({ program: program.id, provider: r.reward_provider },
                'unknown reward provider — skipped');
            continue;
        }
        try {
            const p = providers.create('reward', r.reward_provider, r.config || {});
            const pts = await p.calculate(ctx, db);
            if (pts > 0) {
                awards.push({
                    point_type: r.point_type,
                    points: pts,
                    reward_id: r.id,
                    reward_provider: r.reward_provider,
                });
            }
        } catch (e) {
            log.warn({ program: program.id, provider: r.reward_provider, err: e.message },
                'reward calculate threw');
        }
    }
    return awards;
}

module.exports = { evaluate };
