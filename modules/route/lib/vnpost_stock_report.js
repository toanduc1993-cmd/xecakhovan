/**
 * lib/vnpost_stock_report.js — C3 5B: Báo cáo "Kiểm tồn VNPOST" (logic thuần, không DB).
 * Nguồn: rt_visit_step step=stock_check payload.kind='vnpost' × rt_visit (sale, KH, ngày) × rt_customer_ext
 * (Mã điểm VNPOST). 1 dòng / 1 SKU đã kiểm. Số hệ thống = SNAPSHOT lúc kiểm (payload) — BE không lưu tồn
 * (C3 thiết kế lại: tồn gọi theo nhu cầu qua lib/vnpost_stock_live), snapshot này là dữ liệu tồn duy nhất BE giữ.
 */
const { local } = require('./reports');

const VNPOST_STOCK_CHECK_COLUMNS = [
    'Ngày', 'Nhân viên', 'Mã điểm VNPOST', 'Tên điểm', 'SKU', 'Tên SP', 'ĐVT', 'Nguồn',
    'Tồn hệ thống (lúc kiểm)', 'Đếm thực tế', 'Chênh lệch', 'Ghi chú', 'Giờ kiểm',
];
/** 73A — nhãn cột Nguồn: dòng từ tồn btcom26 hay sale thêm NGOÀI danh sách (gõ tay / chọn danh mục). */
const SOURCE_LABELS = { system: 'Hệ thống', manual: 'Ngoài DS · gõ tay', manual_catalog: 'Ngoài DS · danh mục' };
function sourceLabel(it) {
    if (it.source !== 'manual') return SOURCE_LABELS.system;
    return it.catalog_pick ? SOURCE_LABELS.manual_catalog : SOURCE_LABELS.manual;
}

/**
 * @param {object[]} visits rt.visit join saleman.name + customer.code/name (+ id, customer, checkin_at)
 * @param {object} ctx { stepsByVisit: {visitId: payload}, extByCustomer: {customerId: {external_code}} }
 * @param {object} filter { only_diff?, only_uncounted?, only_manual? }
 * Dòng manual (ngoài danh sách): Tồn HT trống, Chênh lệch = +counted_qty (thừa so với hệ thống) — chỉ ở tầng hiển thị.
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
            const manual = it.source === 'manual';
            const uncounted = !manual && it.counted_qty == null;
            // manual: toàn bộ số đếm là THỪA so với hệ thống (system_qty null) → chênh lệch hiển thị +counted.
            const diff = manual ? (it.counted_qty != null ? Number(it.counted_qty) : null) : (it.diff != null ? Number(it.diff) : null);
            if (filter.only_diff && !(diff != null && diff !== 0)) continue;
            if (filter.only_uncounted && !uncounted) continue;
            if (filter.only_manual && !manual) continue;
            rows.push({
                visit: v.id, customer: v.customer,
                'Ngày': v.checkin_at ? local(v.checkin_at).format('DD/MM/YYYY') : '',
                'Nhân viên': v.saleman_name || '',
                'Mã điểm VNPOST': ext.external_code || '',
                'Tên điểm': v.customer_name || v.customer_code || '',
                'SKU': it.sku || '',
                'Tên SP': it.name || '',
                'ĐVT': it.unit || '',
                'Nguồn': sourceLabel(it),
                'Tồn hệ thống (lúc kiểm)': !manual && it.system_qty != null ? Number(it.system_qty) : '',
                'Đếm thực tế': it.counted_qty != null ? Number(it.counted_qty) : '',
                'Chênh lệch': diff != null ? (manual && diff > 0 ? '+' + diff : diff) : '',
                'Ghi chú': it.note || '',
                'Giờ kiểm': countedAt ? local(countedAt).format('HH:mm') : '',
                _diff: diff, _uncounted: uncounted, _manual: manual,
            });
        }
    }
    return rows;
}

/** Tổng: số điểm kiểm (distinct customer), số dòng, số dòng lệch, tổng lệch dương/âm, số dòng ngoài danh sách (manual tính là +counted). */
function summarizeVnpostStockCheck(rows) {
    const customers = new Set();
    let lines = 0, diffLines = 0, plus = 0, minus = 0, uncounted = 0, manual = 0;
    for (const r of rows || []) {
        customers.add(r.customer);
        lines += 1;
        if (r._manual) manual += 1;
        if (r._uncounted) uncounted += 1;
        if (r._diff != null && r._diff !== 0) {
            diffLines += 1;
            if (r._diff > 0) plus += r._diff; else minus += r._diff;
        }
    }
    return { outlets: customers.size, lines, diff_lines: diffLines, uncounted, manual_lines: manual, diff_plus: Math.round(plus * 1000) / 1000, diff_minus: Math.round(minus * 1000) / 1000 };
}

module.exports = { VNPOST_STOCK_CHECK_COLUMNS, SOURCE_LABELS, sourceLabel, buildVnpostStockCheckRows, summarizeVnpostStockCheck };
