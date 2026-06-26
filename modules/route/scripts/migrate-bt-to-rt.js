/**
 * B4 — Di trú dữ liệu tuyến CŨ bt_saleman_route → rt.* (single source).
 *
 * AN TOÀN: mặc định DRY-RUN (chỉ đối soát, KHÔNG ghi). Chạy thật cần --apply.
 * Dùng seeder chung route_seed (idempotent: chạy lại không nhân bản).
 * Chỉ cần cho môi trường còn data MỒ CÔI ở bt_saleman_route mà rt.* chưa có
 * (xem mục 8 docs/check_route_single_source_PROD.sql). Lab hiện KHÔNG cần (rt.* đã đủ).
 *
 * Chạy: node scripts/run.js route/migrate-bt-to-rt [--apply] [--only-orphan]
 *  --only-orphan: chỉ di trú saleman CHƯA có rt_route_assignment (tránh đụng tuyến đã quản lý ở rt.*).
 */
const yargs = require('yargs');
const { seedRtFromFlat } = require('../lib/route_seed');

/** Đọc bt_saleman_route → rows phẳng [{saleman_id, customer_id, day_of_week, sequence}]. */
async function loadLegacyRows(db, { onlyOrphan }) {
    const Bt = db.getModel('bt.saleman.route');
    const rows = await Bt.search([], { fields: ['saleman_id', 'customer_id', 'day_of_week', 'sequence'], limit: 1000000 });
    if (!onlyOrphan) return rows;
    // Lọc bỏ saleman đã có phân công rt.* (chỉ giữ mồ côi).
    const Assign = db.getModel('rt.route.assignment');
    const assigned = await Assign.search([], { fields: ['saleman'], limit: 1000000 });
    const has = new Set(assigned.map((a) => a.saleman));
    return rows.filter((r) => !has.has(r.saleman_id));
}

async function migrate(db, { apply, onlyOrphan }) {
    const rows = await loadLegacyRows(db, { onlyOrphan });
    const report = await seedRtFromFlat(db, rows, { apply, prefix: 'SM-', namePrefix: 'Tuyến CVKD' });
    report.only_orphan = !!onlyOrphan;
    // Đối soát: số cặp (saleman, customer) duy nhất ở nguồn cũ — so số line dựng được.
    const pairs = new Set(rows.map((r) => `${r.saleman_id}|${r.customer_id}`));
    report.distinct_pairs = pairs.size;
    report.expected_lines = pairs.size; // mỗi cặp (saleman,customer) → 1 line
    if (report.lines_created + report.lines_updated !== pairs.size) {
        report.discrepancies = [`lines (created+updated)=${report.lines_created + report.lines_updated} != cặp duy nhất=${pairs.size}`];
    } else {
        report.discrepancies = [];
    }
    return report;
}

function execute(context) {
    const args = yargs(context.args || []).argv;
    const opts = { apply: args.apply === true, onlyOrphan: args['only-orphan'] === true };
    migrate(context.db, opts)
        .then((report) => {
            context.db.log('system', `Di trú bt_saleman_route → rt.* (${report.mode})`, 'route.migrate-bt-to-rt', report);
            console.log('[migrate-bt-to-rt]', JSON.stringify(report, null, 2));
            if (!opts.apply) console.log('[migrate-bt-to-rt] DRY-RUN — KHÔNG ghi. Thêm --apply để chạy thật.');
        })
        .catch((err) => {
            console.error('[migrate-bt-to-rt] FAILED:', err.message);
        });
}

module.exports = { execute, loadLegacyRows, migrate };
