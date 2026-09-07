/**
 * lib/vnpost_stock_report.js — C3 5B: Báo cáo "Kiểm tồn VNPOST" (logic thuần, không DB).
 * Nguồn: rt_visit_step step=stock_check payload.kind='vnpost' × rt_visit (sale, KH, ngày) × rt_customer_ext
 * (Mã điểm VNPOST). 1 dòng / 1 SKU đã kiểm. Số hệ thống = SNAPSHOT lúc kiểm (payload) — BE không lưu tồn
 * (C3 thiết kế lại: tồn gọi theo nhu cầu qua lib/vnpost_stock_live), snapshot này là dữ liệu tồn duy nhất BE giữ.
 */
const { local } = require('./reports');

const VNPOST_STOCK_CHECK_COLUMNS = [
    'Ngày', 'Nhân viên', 'Mã điểm VNPOST', 'Tên điểm', 'SKU', 'Tên SP', 'ĐVT',
    'Tồn hệ thống (lúc kiểm)', 'Đếm thực tế', 'Chênh lệch', 'Ghi chú', 'Giờ kiểm',
];

/**
 * @param {object[]} visits rt.visit join saleman.name + customer.code/name (+ id, customer, checkin_at)
 * @param {object} ctx { stepsByVisit: {visitId: payload}, extByCustomer: {customerId: {external_code}} }
 * @param {object} filter { only_diff?, only_uncounted? }
 */
function buildVnpostStockCheckRows(visits, ctx = {}, filter = {}) {
    const stepsBy = ctx.stepsByVisit || {};
    const extBy = ctx.extByCustomer || {};
    const rows = [];
    for (const v of visits || []) {
        const p = stepsBy[v.id];
        if (!p || p.kind !== 'vnpost') continue;
        const ext = extBy[v.customer] || {};
        const countedAt = p.counted_at || v.checkout_at || v.checkin_at;
        for (const it of p.items || []) {
            const diff = it.diff != null ? Number(it.diff) : null;
            const uncounted = it.counted_qty == null;
            if (filter.only_diff && !(diff != null && diff !== 0)) continue;
            if (filter.only_uncounted && !uncounted) continue;
            rows.push({
                visit: v.id, customer: v.customer,
                'Ngày': v.checkin_at ? local(v.checkin_at).format('DD/MM/YYYY') : '',
                'Nhân viên': v.saleman_name || '',
                'Mã điểm VNPOST': ext.external_code || '',
                'Tên điểm': v.customer_name || v.customer_code || '',
                'SKU': it.sku || '',
                'Tên SP': it.name || '',
                'ĐVT': it.unit || '',
                'Tồn hệ thống (lúc kiểm)': it.system_qty != null ? Number(it.system_qty) : '',
                'Đếm thực tế': uncounted ? '' : Number(it.counted_qty),
                'Chênh lệch': diff != null ? diff : '',
                'Ghi chú': it.note || '',
                'Giờ kiểm': countedAt ? local(countedAt).format('HH:mm') : '',
                _diff: diff, _uncounted: uncounted,
            });
        }
    }
    return rows;
}

/** Tổng: số điểm kiểm (distinct customer), số dòng, số dòng lệch, tổng lệch dương/âm. */
function summarizeVnpostStockCheck(rows) {
    const customers = new Set();
    let lines = 0, diffLines = 0, plus = 0, minus = 0, uncounted = 0;
    for (const r of rows || []) {
        customers.add(r.customer);
        lines += 1;
        if (r._uncounted) uncounted += 1;
        if (r._diff != null && r._diff !== 0) {
            diffLines += 1;
            if (r._diff > 0) plus += r._diff; else minus += r._diff;
        }
    }
    return { outlets: customers.size, lines, diff_lines: diffLines, uncounted, diff_plus: Math.round(plus * 1000) / 1000, diff_minus: Math.round(minus * 1000) / 1000 };
}

module.exports = { VNPOST_STOCK_CHECK_COLUMNS, buildVnpostStockCheckRows, summarizeVnpostStockCheck };
