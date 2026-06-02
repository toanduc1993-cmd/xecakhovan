/**
 * R-BE-5 (Pilot) — Import dữ liệu lịch sử DMS → btnet-saleman.
 *
 * AN TOÀN: mặc định DRY-RUN (chỉ đối soát, KHÔNG ghi). Chạy thật cần cờ --apply.
 * ⚠️ KHÔNG chạy --apply khi chưa có xác nhận Tech Lead + nguồn DMS thật.
 *
 * Bước:
 *  1) Map nhóm thành viên: wh_customer.nhom_member theo tên nhóm KH
 *     (VINmart/AEON/MM Mega → N1, NPP → N2, còn lại → N3). Lưu ý: schema thật KHÔNG có
 *     cột wh_customer.groups (spec dùng mảng) — ta đọc nhóm qua sale.customer.group.member.
 *  2) Import route assignments → bt_saleman_route (idempotent theo unique
 *     saleman_id+customer_id+day_of_week). Đối soát kỳ vọng (mặc định 1743).
 *
 * Nguồn DMS (dms_lilog_customer / dms_visit_group) hiện CHƯA có model trong integ-dms
 * → adapter loadDmsRouteAssignments() ném lỗi cho tới khi Tech Lead cung cấp nguồn/mapping.
 *
 * Chạy: node scripts/run.js btnet/import-dms [--apply] [--expect=1743]
 */
const yargs = require('yargs');

const N1_GROUPS = ['VINmart', 'AEON', 'MM Mega'];
const N2_GROUPS = ['NPP'];

/** Phân nhóm theo danh sách tên nhóm KH. */
function classifyMember(groupNames) {
    const names = groupNames || [];
    if (names.some((g) => N1_GROUPS.includes(g))) return 'N1';
    if (names.some((g) => N2_GROUPS.includes(g))) return 'N2';
    return 'N3';
}

/**
 * Nạp route assignments từ nguồn DMS. CHƯA cấu hình → ném lỗi rõ ràng.
 * Trả [{ saleman_id, customer_id, day_of_week, sequence, external_id }].
 */
async function loadDmsRouteAssignments(db) {
    const exists = await db.pool.query(
        `SELECT to_regclass('public.dms_visit_group') AS t`);
    if (!exists.rows[0] || !exists.rows[0].t) {
        throw new Error('Chưa có nguồn DMS (dms_visit_group). Cần Tech Lead cung cấp bảng/export + mapping employee_id→saleman.');
    }
    const r = await db.pool.query(
        `SELECT employee_id AS saleman_id, customer_id, visit_day AS day_of_week, sequence, id::text AS external_id
         FROM dms_visit_group WHERE active = true`);
    return r.rows;
}

async function migrate(db, { apply, expect }) {
    const report = { mode: apply ? 'APPLY' : 'DRY-RUN', nhom_updated: 0, routes_upserted: 0, expected: expect, discrepancies: [] };

    // ---- Bước 1: nhóm thành viên ----
    const Customer = db.getModel('wh.customer');
    const GroupMember = db.getModel('sale.customer.group.member');
    const custs = await Customer.search([], { fields: ['id', 'nhom_member'], limit: 100000 });
    for (const c of custs) {
        const gms = await GroupMember.search([['customer', '=', c.id]], { includes: ['customer_group'], fields: ['*', 'customer_group.name'] });
        const nhom = classifyMember(gms.map((g) => g.customer_group_name));
        if (c.nhom_member !== nhom) {
            report.nhom_updated += 1;
            if (apply) await Customer.write({ id: c.id, nhom_member: nhom });
        }
    }

    // ---- Bước 2: route assignments ----
    const assignments = await loadDmsRouteAssignments(db);
    const Route = db.getModel('bt.saleman.route');
    for (const a of assignments) {
        if (apply) {
            // idempotent: bỏ qua nếu đã có (unique saleman+customer+day)
            const existed = await Route.first([
                ['saleman_id', '=', a.saleman_id], ['customer_id', '=', a.customer_id], ['day_of_week', '=', a.day_of_week],
            ]);
            if (!existed) {
                await Route.write({ saleman_id: a.saleman_id, customer_id: a.customer_id, day_of_week: a.day_of_week, sequence: a.sequence, external_id: a.external_id });
            }
        }
        report.routes_upserted += 1;
    }

    // ---- Đối soát ----
    if (report.routes_upserted !== expect) {
        report.discrepancies.push(`Route assignments = ${report.routes_upserted}, kỳ vọng ${expect}`);
    }
    return report;
}

function execute(context) {
    const args = yargs(context.args || []).argv;
    const opts = { apply: args.apply === true, expect: parseInt(args.expect, 10) || 1743 };
    migrate(context.db, opts)
        .then((report) => {
            context.db.log('system', `Import DMS (${report.mode})`, 'btnet.import-dms', report);
            console.log('[import-dms]', JSON.stringify(report, null, 2));
            if (!opts.apply) console.log('[import-dms] DRY-RUN — KHÔNG ghi. Thêm --apply để chạy thật (sau khi Tech Lead duyệt).');
        })
        .catch((err) => {
            console.error('[import-dms] FAILED:', err.message);
        });
}

module.exports = { execute, classifyMember, loadDmsRouteAssignments, migrate };
