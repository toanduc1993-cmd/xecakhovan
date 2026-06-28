/**
 * lib/results.js — Gom assignment + actual theo kỳ rồi tính % đạt (sau khi rút gọn).
 * Tầng DB-aware duy nhất của phần kết quả: lắp ráp dữ liệu cho kpi_eval (thuần),
 * phục vụ màn ④ (lưới nhập + preview) và màn ⑤ (theo dõi % thực đạt).
 *
 * Đã bỏ: summarize/điểm tổng/xếp hạng theo điểm, điều kiện, thang xếp loại.
 */
const kpi_eval = require('./kpi_eval');
const auto_metrics = require('./auto_metrics');

/**
 * Tải assignment của kỳ (kèm actual + tên hiển thị từ kpi.assignment.read),
 * gắn definition (cho unit) + result = evaluate() ({missing, pct}).
 */
async function collect(db, { period, saleman }) {
    if (!period) {
        throw new Error('Thiếu kỳ (period)');
    }
    const Assignment = db.getModel('kpi.assignment');
    const domains = [['period', '=', period]];
    if (saleman) {
        domains.push(['saleman', '=', saleman]);
    }
    const assignments = await Assignment.read(domains);
    const ids = [...new Set(assignments.map((a) => a.kpi))];
    const defs = ids.length ? await db.getModel('kpi.definition').search([['id', 'IN', ids]]) : [];
    const defMap = {};
    for (const d of defs) {
        defMap[d.id] = d;
    }
    for (const a of assignments) {
        a.definition = defMap[a.kpi] || {};
        a.result = kpi_eval.evaluate(a, a.actual);
    }
    return assignments;
}

/** Nguồn thực đạt của một assignment (theo kỳ): assignment.source → definition.source → manual. */
function sourceOf(a) {
    return a.source || (a.definition && a.definition.source) || 'manual';
}

/** Đơn vị hiển thị của một assignment: kpi_unit (join) → definition.unit → ''. */
function unitOf(a) {
    return a.kpi_unit || (a.definition && a.definition.unit) || '';
}

/**
 * Màn ⑤ — Theo dõi % thực đạt: mỗi NVKD × KPI một dòng, sắp theo tên NVKD rồi KPI.
 * Mỗi dòng: saleman, saleman_name, kpi, kpi_name, unit, target, actual_value, pct,
 * missing, source.
 */
async function by_saleman(db, { period }) {
    const assignments = await collect(db, { period });
    const { start, end } = auto_metrics.period_range(period);
    const rows = [];
    for (const a of assignments) {
        let actualValue = a.actual && a.actual.value != null ? a.actual.value : null;
        let pct = a.result.missing ? null : a.result.pct;
        // Breakdown theo loại hàng (KPI Doanh số/kênh auto) — null nếu KPI thường.
        let lines = (a.actual && a.actual.meta && a.actual.meta.lines) || null;
        let live = false;
        // KPI nguồn 'auto' CHƯA có số chốt → tính LIVE để theo dõi tiến độ ngay (KHÔNG ghi DB).
        // Lỗi nguồn (thiếu view/bảng) → giữ "chưa có số liệu", không chặn các dòng khác.
        if (actualValue == null && sourceOf(a) === 'auto') {
            try {
                const val = await auto_metrics.compute(db, {
                    definition: a.definition, assignment: a, salemanId: a.saleman, start, end,
                });
                if (val !== null) {
                    const v = (val && typeof val === 'object') ? val.value : val;
                    actualValue = v;
                    live = true;
                    if (val && typeof val === 'object') lines = val.lines;
                    const tgt = Number(a.target) || 0;
                    pct = tgt > 0 ? Math.round((Number(v) / tgt) * 1000) / 10 : null;
                }
            } catch (e) { /* nguồn lỗi → vẫn để chưa có số liệu */ }
        }
        rows.push({
            saleman: a.saleman,
            saleman_name: a.saleman_name,
            kpi: a.kpi,
            kpi_name: a.kpi_name,
            unit: unitOf(a),
            target: a.target,
            actual_value: actualValue,
            pct,
            missing: actualValue == null,
            source: sourceOf(a),
            live, // true = số tạm tính (chưa chốt qua "Tính tự động")
            lines,
        });
    }
    rows.sort((x, y) =>
        String(x.saleman_name || '').localeCompare(String(y.saleman_name || ''), 'vi')
        || String(x.kpi_name || '').localeCompare(String(y.kpi_name || ''), 'vi'));
    return { period, rows };
}

/**
 * Màn ⑤ mức 2 — 1 NVKD xem các KPI + % đạt (không điểm tổng, không điều kiện).
 * Mỗi item: assignment, kpi, kpi_name, unit, target, actual, pct, missing, source.
 */
async function scorecard(db, { period, saleman }) {
    if (!saleman) {
        throw new Error('Thiếu nhân viên (saleman)');
    }
    const assignments = await collect(db, { period, saleman });
    const items = assignments.map((a) => ({
        assignment: a.id,
        kpi: a.kpi,
        kpi_name: a.kpi_name,
        unit: unitOf(a),
        target: a.target,
        actual: a.actual,
        pct: a.result.missing ? null : a.result.pct,
        missing: a.result.missing,
        source: sourceOf(a),
    }));
    return {
        period,
        saleman,
        saleman_name: assignments.length ? assignments[0].saleman_name : '',
        items,
    };
}

/**
 * Màn ④ — lưới nhập thực đạt: mỗi dòng 1 assignment. Nguồn lấy theo kỳ (assignment.source).
 */
async function grid(db, { period, saleman }) {
    const assignments = await collect(db, { period, saleman });
    const { start, end } = auto_metrics.period_range(period);
    const rows = [];
    for (const a of assignments) {
        const row = {
            assignment: a.id,
            saleman: a.saleman,
            saleman_name: a.saleman_name,
            kpi_name: a.kpi_name,
            unit: unitOf(a),
            target: a.target,
            source: sourceOf(a),
            actual: a.actual,
            locked: !!(a.actual && a.actual.locked),
            result: a.result,
            // Số tham chiếu tự động cho KPI nhập tay (chỉ hiển thị, không ghi actual).
            reference: null,
        };
        if (a.definition && a.definition.code && auto_metrics.REFERENCES[a.definition.code]) {
            try {
                row.reference = await auto_metrics.reference(db, {
                    definition: a.definition, assignment: a, salemanId: a.saleman, start, end,
                });
            } catch (e) {
                // Thiếu bảng nguồn / lỗi truy vấn → vẫn giữ layout (nhãn) + đánh dấu chưa tính được.
                const meta = auto_metrics.REFERENCE_META[a.definition.code] || {};
                row.reference = Object.assign({ value: null, unavailable: true }, meta);
            }
        }
        rows.push(row);
    }
    return rows;
}

/** Màn ④ — preview % cho số liệu đang gõ (chưa lưu). */
async function preview(db, { assignment, value }) {
    const list = await db.getModel('kpi.assignment').read([['kpi_assignment.id', '=', assignment]]);
    if (!list.length) {
        throw new Error('Phân công KPI không tồn tại');
    }
    return kpi_eval.evaluate(list[0], { value });
}

/**
 * Màn ④ — Khoá/Mở khoá toàn kỳ: upsert kpi_actual.locked cho MỌI assignment của kỳ
 * (assignment chưa có actual → tạo bản ghi chỉ có locked). Bỏ qua bản ghi đã đúng trạng thái.
 */
async function lock(db, { period, locked, user }) {
    const Assignment = db.getModel('kpi.assignment');
    const Actual = db.getModel('kpi.actual', user ? { user } : undefined);
    const assignments = await Assignment.search([['period', '=', period]], { fields: ['id'] });
    let changed = 0;
    for (const a of assignments) {
        const existing = await Actual.first([['assignment', '=', a.id]]);
        if (existing && !!existing.locked === !!locked) {
            continue;
        }
        await Actual.write({ assignment: a.id, locked: !!locked });
        changed += 1;
    }
    return { total: assignments.length, changed };
}

/**
 * "Tính tự động" — tính & ghi thực đạt cho các assignment source='auto' của kỳ.
 * BỎ QUA dòng đã khoá hoặc đã bị quản lý ghi đè tay (source_type='override') — không đạp lên.
 * Mỗi dòng tính an toàn (lỗi 1 dòng không chặn dòng khác). Ghi với system_compute:true để
 * kpi.actual.write KHÔNG ép override/note (đây là máy tính, không phải ghi đè tay).
 *
 * Trả { total, computed, skipped, skipped_override }:
 * - computed: số dòng đã tính & ghi.
 * - skipped: loại KPI chưa có hàm tự động (compute=null) hoặc lỗi tính.
 * - skipped_override: bỏ qua vì kỳ đã khoá hoặc đã ghi đè tay.
 */
async function compute_period(db, { period, saleman, user }) {
    if (!period) {
        throw new Error('Thiếu kỳ (period)');
    }
    const { start, end } = auto_metrics.period_range(period);
    const assignments = await collect(db, { period, saleman });
    const Actual = db.getModel('kpi.actual', user ? { user } : undefined);
    let computed = 0;
    let skipped = 0;
    let skipped_override = 0;
    for (const a of assignments) {
        if (a.source !== 'auto') {
            continue;
        }
        if (a.actual && (a.actual.locked || a.actual.source_type === 'override')) {
            skipped_override += 1;
            continue;
        }
        let val;
        try {
            val = await auto_metrics.compute(db, {
                definition: a.definition, assignment: a, salemanId: a.saleman, start, end,
            });
        } catch (e) {
            skipped += 1;
            continue;
        }
        if (val === null) {
            skipped += 1;
            continue;
        }
        const args = { assignment: a.id, value: undefined, source_type: 'auto', computed_at: new Date() };
        if (val && typeof val === 'object') {
            args.value = val.value;
            args.meta = { lines: val.lines };
        } else {
            args.value = val;
        }
        await Actual.write(args, { system_compute: true });
        computed += 1;
    }
    return { total: assignments.length, computed, skipped, skipped_override };
}

module.exports = { collect, by_saleman, scorecard, grid, preview, lock, compute_period };
