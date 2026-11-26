const config = require('../config'),
    DB = require('../core/db');

const modulePath = require('../core/lib/module-path'); // "transport" → modules/transport; "@scope/tên" → gói npm
const Auth = require('../core/auth');

/**
 * C1 (đợt 2 DMS) — SEED MỘT LẦN dòng gán trực tiếp source='created' từ wh_customer.created_by_saleman
 * hiện có (rt.customer.saleman.seed_from_created). Idempotent: chạy lại không nhân đôi.
 * Chạy trên server sau khi migrate 1792000000001:
 *   node scripts/seed_customer_saleman.js            → DRY-RUN: chỉ in số lượng
 *   node scripts/seed_customer_saleman.js --apply    → ghi thật
 */
// Script chạy NGOÀI server: model layer cần (1) đăng ký model các module (như setup.js db) và
// (2) app.getContext cho sys_log afterWrite (base.js đọc db.app.getContext()) — thiếu là "Model … not exists"/crash.
const app = { config: config, getContext: () => ({ user: { username: 'script', admin: true } }) };

async function init() {
    app.auth = new Auth(app, app.config.security);
    app.log = require('template-core/services/logger');
    app.log.init({ path: 'console', rotate: false, level: 'warn' });
    app.logger = app.log.getLogger('app');
    const db = new DB(app);
    await db.connect(app.config.database);
    app.db = db;
    const path = require('path');
    for (const module of app.config.modules || []) {
        const _module = require(modulePath.resolve(module));
        for (const file of _module.models || []) db.register(file, require(modulePath.modelPath(module, file)));
    }

    const apply = process.argv.includes('--apply');
    const M = db.getModel('rt.customer.saleman');
    const r = await M.seed_from_created({ apply });
    console.log(`[seed_customer_saleman] ${apply ? 'APPLY' : 'DRY-RUN'} · KH có created_by_saleman=${r.total_created_by} · đã có dòng=${r.existing} · cần thêm=${r.to_insert} · đã ghi=${r.inserted}`);
    if (!apply) console.log('[seed_customer_saleman] DRY-RUN — KHÔNG ghi. Thêm --apply để chạy thật.');
    process.exit(0);
}

init().catch((e) => { console.error('[seed_customer_saleman] FAILED:', e.message); process.exit(1); });
