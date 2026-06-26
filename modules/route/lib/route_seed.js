/**
 * Seeder tuyến — dựng rt.* (route + assignment + line) từ dữ liệu PHẲNG
 * [{ saleman_id, customer_id, day_of_week, sequence }]. Dùng CHUNG cho:
 *  - B3 import-dms (nguồn dms_visit_group)
 *  - B4 di trú bt_saleman_route → rt.* (bảng pilot cũ)
 *
 * IDEMPOTENT (chạy lại không nhân bản):
 *  - route   tìm theo code `${prefix}${saleman_id}` (1 tuyến auto / 1 CVKD)
 *  - assignment tìm theo (route, saleman)
 *  - line    tìm theo (route, customer); weekdays GỘP tất cả ngày của KH đó, sequence = nhỏ nhất
 *
 * Quy ước ngày 2..8 (T2..CN), khớp rt_route_line.weekdays + bt_saleman_route.day_of_week.
 */

/**
 * Gom phẳng → Map<saleman_id, Map<customer_id, { days:Set<int>, sequence:int|null }>>.
 * Bỏ qua bản ghi thiếu saleman/customer; chỉ nhận day 2..8.
 */
function groupFlat(rows) {
    const bySaleman = new Map();
    for (const r of rows || []) {
        if (r == null || r.saleman_id == null || r.customer_id == null) continue;
        if (!bySaleman.has(r.saleman_id)) bySaleman.set(r.saleman_id, new Map());
        const custs = bySaleman.get(r.saleman_id);
        if (!custs.has(r.customer_id)) custs.set(r.customer_id, { days: new Set(), sequence: null });
        const c = custs.get(r.customer_id);
        const d = parseInt(r.day_of_week, 10);
        if (Number.isInteger(d) && d >= 2 && d <= 8) c.days.add(d);
        const seq = parseInt(r.sequence, 10);
        if (Number.isInteger(seq) && (c.sequence == null || seq < c.sequence)) c.sequence = seq;
    }
    return bySaleman;
}

/**
 * Dựng rt.* từ rows phẳng. apply=false → DRY-RUN (chỉ đếm, KHÔNG ghi).
 * @returns report { mode, rows_in, salesmen, routes_created, assignments_created, lines_created, lines_updated }
 */
async function seedRtFromFlat(db, rows, opts = {}) {
    const prefix = opts.prefix || 'SM-';
    const namePrefix = opts.namePrefix || 'Tuyến CVKD';
    const apply = !!opts.apply;
    const report = {
        mode: apply ? 'APPLY' : 'DRY-RUN', rows_in: (rows || []).length,
        salesmen: 0, routes_created: 0, assignments_created: 0, lines_created: 0, lines_updated: 0,
    };

    const Route = db.getModel('rt.route');
    const Assign = db.getModel('rt.route.assignment');
    const Line = db.getModel('rt.route.line');
    const bySaleman = groupFlat(rows);
    report.salesmen = bySaleman.size;

    for (const [salemanId, custs] of bySaleman.entries()) {
        const code = `${prefix}${salemanId}`;
        // 1) route find-or-create theo code (unique)
        let route = await Route.first([['code', '=', code]]);
        if (!route) {
            report.routes_created += 1;
            route = apply
                ? await Route.write({ code, name: `${namePrefix} ${salemanId}`, unlimited: false, active: true })
                : { id: null };
        }
        const routeId = route.id;

        // 2) assignment find-or-create theo (route, saleman) — không from/to_date = hiệu lực vô thời hạn
        if (routeId != null) {
            const existedA = await Assign.first([['route', '=', routeId], ['saleman', '=', salemanId]]);
            if (!existedA) {
                if (apply) await Assign.write({ route: routeId, saleman: salemanId });
                report.assignments_created += 1;
            }
        } else {
            report.assignments_created += 1; // dry-run: tuyến chưa tạo nên đếm là sẽ tạo
        }

        // 3) line find-or-create theo (route, customer); weekdays gộp ngày
        for (const [customerId, info] of custs.entries()) {
            const days = [...info.days].sort((a, b) => a - b);
            const sequence = info.sequence == null ? 0 : info.sequence;
            const line = routeId != null
                ? await Line.first([['route', '=', routeId], ['customer', '=', customerId]])
                : null;
            if (line) {
                if (apply) await Line.write({ id: line.id, weekdays: days, sequence, active: true });
                report.lines_updated += 1;
            } else {
                if (apply && routeId != null) await Line.write({ route: routeId, customer: customerId, weekdays: days, sequence, active: true });
                report.lines_created += 1;
            }
        }
    }
    return report;
}

module.exports = { groupFlat, seedRtFromFlat };
