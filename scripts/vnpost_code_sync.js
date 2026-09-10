const config = require('../config'),
    DB = require('../core/db');
const Auth = require('../core/auth');

/**
 * 08/09 — Đồng bộ MÃ KH = MÃ ĐIỂM VNPOST cho dữ liệu cũ (điểm VNPOST tạo trước quy tắc mới, đang mang
 * mã hệ thống KH0xxxxx / VNP00001). Chạy tay trên server, MỘT lần:
 *   SA_CONFIG=lab node scripts/vnpost_code_sync.js            → dry-run: liệt kê, KHÔNG ghi
 *   SA_CONFIG=lab node scripts/vnpost_code_sync.js --apply    → ghi thật
 * Quy tắc: rt_customer_ext.pos_type='vnpost' AND external_code IS NOT NULL AND wh_customer.code <> external_code
 *   → UPDATE wh_customer.code = external_code. BỎ QUA (liệt kê) khi external_code đã là Mã KH của KH khác.
 * Điểm VNPOST chưa có external_code → liệt kê "thiếu mã", không đổi. Đơn hàng tham chiếu id KH nên không ảnh hưởng.
 */
const app = { config: config, getContext: () => ({ user: { username: 'script', admin: true } }) };

(async () => {
    app.log = require('template-core/services/logger');
    app.logger = app.log; // db.log() (sys_log) đọc app.logger.debug
    const db = new DB(app);
    app.db = db;
    app.auth = new Auth(app);
    await db.connect(app.config.database);
    // Chỉ dùng SQL thô + db.log → KHÔNG cần đăng ký model module (chạy được cả máy dev thiếu provider).
    const apply = process.argv.includes('--apply');
    const q = `SELECT c.id, c.code, c.name, e.external_code,
                      (SELECT o.code FROM wh_customer o WHERE o.code = e.external_code AND o.id <> c.id LIMIT 1) AS taken_by
               FROM rt_customer_ext e JOIN wh_customer c ON c.id = e.customer
               WHERE e.pos_type = 'vnpost' ORDER BY c.id`;
    const { rows } = await db.pool.query(q);
    let same = 0, todo = 0, done = 0, missing = 0, taken = 0;
    for (const r of rows) {
        if (!r.external_code) { missing += 1; console.log(`  THIẾU MÃ  #${r.id} ${r.code} — ${r.name}`); continue; }
        if (r.code === r.external_code) { same += 1; continue; }
        if (r.taken_by) { taken += 1; console.log(`  BỎ QUA    #${r.id} ${r.code} → ${r.external_code} (mã đã là Mã KH của KH khác) — ${r.name}`); continue; }
        todo += 1;
        console.log(`  ${apply ? 'ĐỔI' : 'SẼ ĐỔI'}   #${r.id} ${r.code} → ${r.external_code} — ${r.name}`);
        if (apply) {
            await db.pool.query('UPDATE wh_customer SET code = $1, updated_at = now() WHERE id = $2', [r.external_code, r.id]);
            await db.log('script', 'Đổi Mã KH theo Mã điểm VNPOST (script)', 'customer', { customer: r.id, from: r.code, to: r.external_code }, r.id);
            done += 1;
        }
    }
    console.log(`[vnpost_code_sync] ${apply ? 'APPLY' : 'DRY-RUN'} · điểm VNPOST=${rows.length} · đã đúng=${same} · cần đổi=${todo} · đã đổi=${done} · thiếu mã=${missing} · bỏ qua (mã bị chiếm)=${taken}`);
    process.exit(0);
})().catch((e) => { console.error('[vnpost_code_sync] LỖI:', e.message); process.exit(1); });
