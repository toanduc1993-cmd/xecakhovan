/**
 * Chạy lại seed rp_basic / rp_dashboard / rp_visual cho dashboard "Báo cáo đối soát KPI BTNet".
 *
 * modules/btnet-dashboards/index.js KHÔNG gọi seed trong install (đã tắt có chủ đích), nên mỗi
 * lần định nghĩa báo cáo đổi (fields / script / cột hiển thị) phải chạy tay script này thì DB
 * mới nhận định nghĩa mới. Idempotent — chạy lại nhiều lần không tạo bản ghi trùng.
 *
 *   node scripts/seed_btnet_collection.js
 */
const config = require('../config');
const DB = require('template-core/db');
const Auth = require('template-core/auth');
const logger = require('template-core/services/logger');

async function main() {
    // getContext: runtime dùng AsyncLocalStorage cho request context; chạy CLI không có request
    // -> trả undefined để model fallback về this.context (sys.log ghi log audit cần hàm này).
    const app = { config, getContext: () => undefined };
    app.auth = new Auth(app, app.config.security);
    app.log = logger;
    app.config.log.path = 'console';
    app.log.init(app.config.log);
    app.logger = app.log.getLogger('seed');
    const db = new DB(app);
    await db.connect(app.config.database);
    app.db = db;

    // Script chạy ngoài app runtime nên module loader chưa chạy -> tự đăng ký 3 model của
    // modules/report mà seed cần. Không cần đăng ký btd.collection.detail (chỉ đọc qua SQL).
    for (const m of ['rp.basic', 'rp.dashboard', 'rp.visual']) {
        db.register(m, require('../modules/report/models/' + m));
    }

    await require('../modules/btnet-dashboards/seed-collection')(db);

    const r = await db.pool.query(
        `SELECT id, name, left(script, 60) AS script_head FROM rp_basic WHERE name LIKE 'BTNET-COLLECTION%' ORDER BY id`
    );
    console.log('=== rp_basic sau khi seed ===');
    for (const row of r.rows) console.log(row.id, '|', row.name, '|', JSON.stringify(row.script_head));

    const d = await db.pool.query(`SELECT id, name FROM rp_dashboard WHERE options->>'code' = 'btnet-collection'`);
    console.log('=== rp_dashboard ===');
    for (const row of d.rows) console.log(row.id, '|', row.name);

    process.exit(0);
}

main().catch((e) => { console.error('Fatal:', e.message, e.stack); process.exit(1); });
