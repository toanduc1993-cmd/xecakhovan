/**
 * lib/results.js — Gom assignment + actual theo kỳ rồi tính % đạt (sau khi rút gọn).
 * Tầng DB-aware duy nhất của phần kết quả: lắp ráp dữ liệu cho kpi_eval (thuần),
 * phục vụ màn ④ (lưới nhập + preview) và màn ⑤ (theo dõi % thực đạt).
 *
 * Đã bỏ: summarize/điểm tổng/xếp hạng theo điểm, điều kiện, thang xếp loại.
 */
const moment = require('moment');
const kpi_eval = require('./kpi_eval');
const auto_metrics = require('./auto_metrics');
const roles = require('./roles');

/**
 * Khoảng ngày xem báo cáo. Mặc định = trọn tháng của `period`. Nếu truyền from/to hợp lệ
 * (YYYY-MM-DD) → dùng khoảng đó (from 00:00:00 → to 23:59:59). Chỉ tiêu (target) vẫn giữ
 * theo THÁNG; from/to chỉ thu hẹp cửa sổ tính THỰC ĐẠT (% = thực-đạt-trong-khoảng / target-tháng).
 */
function range_of(period, from, to) {
    const month = auto_metrics.period_range(period);
    const start = from && moment(from, 'YYYY-MM-DD', true).isValid()
        ? moment(from, 'YYYY-MM-DD').startOf('day').toDate() : month.start;
    const end = to && moment(to, 'YYYY-MM-DD', true).isValid()
        ? moment(to, 'YYYY-MM-DD').endOf('day').toDate() : month.end;
    return { start, end };
}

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

// Số assignment tính song song tối đa tại màn Kết quả. Mỗi assignment kéo vài query nặng
// (vw_sale_report_combo / vw_bt_collection_detail) → giới hạn để không làm ngộp pool DB.
const RESULT_CONCURRENCY = 8;

/**
 * Chạy `fn` cho từng phần tử với ĐỘ SONG SONG giới hạn (không dùng lib ngoài).
 * Giữ nguyên thứ tự kết quả theo input. fn(item, index) → Promise.
 */
async function map_limit(items, limit, fn) {
    const results = new Array(items.length);
    let next = 0;
    async function worker() {
        while (true) {
            const i = next;
            next += 1;
            if (i >= items.length) {
                return;
            }
            results[i] = await fn(items[i], i);
        }
    }
    const size = Math.max(1, Math.min(limit, items.length));
    const workers = [];
    for (let w = 0; w < size; w += 1) {
        workers.push(worker());
    }
    await Promise.all(workers);
    return results;
}

/**
 * Dựng 1 dòng kết quả cho màn ⑤ từ 1 assignment (tính LIVE nếu nguồn 'auto' & chưa chốt).
 * Tách khỏi vòng lặp để chạy song song. `excludeCodes` nạp sẵn 1 lần (dùng chung mọi dòng).
 */
async function build_row(db, { a, roleBySaleman, excludeCodes, start, end }) {
    let actualValue = a.actual && a.actual.value != null ? a.actual.value : null;
    let pct = a.result.missing ? null : a.result.pct;
    // Breakdown (combo từng cái / loại hàng) + doanh số sau CK — null nếu KPI thường.
    let lines = (a.actual && a.actual.meta && a.actual.meta.lines) || null;
    let revenue = (a.actual && a.actual.meta && a.actual.meta.revenue != null) ? a.actual.meta.revenue : null;
    let live = false;
    // REALTIME: KPI nguồn 'auto' LUÔN tính LIVE theo thời điểm xem (không cần bấm "Tính tự động",
    // và tôn trọng khoảng Từ/Đến ngày). NGOẠI TRỪ đã KHOÁ kỳ hoặc quản lý GHI ĐÈ tay (override)
    // → giữ số chốt. Lỗi nguồn → giữ "chưa có số liệu", không chặn dòng khác.
    const stored = a.actual;
    const keepStored = stored && (stored.locked || stored.source_type === 'override');
    if (sourceOf(a) === 'auto' && !keepStored) {
        try {
            const val = await auto_metrics.compute(db, {
                definition: a.definition, assignment: a, salemanId: a.saleman, start, end, excludeCodes,
            });
            if (val !== null) {
                const v = (val && typeof val === 'object') ? val.value : val;
                actualValue = v;
                live = true;
                if (val && typeof val === 'object') {
                    lines = val.lines;
                    if (val.revenue != null) revenue = val.revenue;
                }
                const tgt = Number(a.target) || 0;
                pct = tgt > 0 ? Math.round((Number(v) / tgt) * 1000) / 10 : null;
            }
        } catch (e) { /* nguồn lỗi → vẫn để chưa có số liệu */ }
    }
    return {
        saleman: a.saleman,
        saleman_name: a.saleman_name,
        role: roleBySaleman[a.saleman] || 'NVKD',
        is_director: (roleBySaleman[a.saleman] || 'NVKD') === 'GDKD',
        code: (a.definition && a.definition.code) || null,
        owner: a.owner != null ? a.owner : null,
        owner_name: a.owner_name || null,
        kpi: a.kpi,
        kpi_name: a.kpi_name,
        unit: unitOf(a),
        target: a.target,
        actual_value: actualValue, // thực thu kế toán (mẫu số tính %)
        revenue, // doanh số sau chiết khấu (gồm VAT) — null nếu KPI không phải doanh số
        pct,
        missing: actualValue == null,
        source: sourceOf(a),
        live, // true = số tạm tính (chưa chốt qua "Tính tự động")
        lines,
    };
}

/**
 * Màn ⑤ — Theo dõi % thực đạt: mỗi NVKD × KPI một dòng, sắp theo tên NVKD rồi KPI.
 * Mỗi dòng: saleman, saleman_name, kpi, kpi_name, unit, target, actual_value, pct,
 * missing, source.
 */
async function by_saleman(db, { period, from, to, owner, saleman }) {
    const assignments = await collect(db, { period, saleman });
    const { start, end } = range_of(period, from, to);
    // Chức vụ theo người (GĐKD/GSBH/NVKD) — tường minh hoặc suy mặc định.
    const roleBySaleman = await roles.resolve(db, assignments);
    // Lọc theo chủ hàng đã gán: chọn 1 chủ hàng → chỉ các bản gán cho chủ hàng đó.
    // Bản gán "Tất cả chủ hàng" (owner NULL) chỉ hiện ở chế độ Tất cả (owner rỗng).
    const ownerFilter = owner != null && owner !== '' ? Number(owner) : null;
    const picked = ownerFilter ? assignments.filter((a) => Number(a.owner) === ownerFilter) : assignments;
    // Nạp MỘT LẦN mã SP loại trừ (dùng chung mọi assignment) — tránh đọc res.setting lặp lại.
    const excludeCodes = await auto_metrics.read_exclude_codes(db);
    // Mỗi assignment tính ĐỘC LẬP → chạy song song có giới hạn (thay vòng lặp tuần tự N+1).
    // Thứ tự dựng không quan trọng vì rows được sort lại ngay bên dưới.
    const rows = await map_limit(picked, RESULT_CONCURRENCY, (a) => build_row(db, {
        a, roleBySaleman, excludeCodes, start, end,
    }));
    // Sắp theo chức vụ trước: GĐKD → GSBH → NVKD; trong mỗi nhóm theo tên rồi KPI.
    rows.sort((x, y) =>
        ((roles.ORDER[x.role] != null ? roles.ORDER[x.role] : 9) - (roles.ORDER[y.role] != null ? roles.ORDER[y.role] : 9))
        || String(x.saleman_name || '').localeCompare(String(y.saleman_name || ''), 'vi')
        || String(x.kpi_name || '').localeCompare(String(y.kpi_name || ''), 'vi'));
    return { period, from: from || null, to: to || null, rows };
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
 * App Đi tuyến — KPI của 1 NVKD theo tài khoản (thay K1-K5 hardcode). Tái dùng by_saleman
 * (live + breakdown), reshape gọn cho mobile. items kèm `code` (CUST_REPEAT/COMBO_KEY/
 * REVENUE_COLLECTED/...) để App map vào slot/giao diện của mình.
 */
async function saleman_scorecard(db, { period, saleman, from, to }) {
    if (!period) {
        throw new Error('Thiếu kỳ (period)');
    }
    if (!saleman) {
        throw new Error('Thiếu nhân viên (saleman)');
    }
    const { rows } = await by_saleman(db, { period, from, to, saleman });
    return {
        period,
        from: from || null,
        to: to || null,
        saleman,
        saleman_name: rows.length ? rows[0].saleman_name : '',
        role: rows.length ? rows[0].role : null, // GDKD | GSBH | NVKD (chức vụ)
        items: rows.map((r) => ({
            code: r.code || null,
            kpi: r.kpi_name,
            unit: r.unit,
            target: r.target,
            actual: r.actual_value, // thực thu kế toán
            revenue: r.revenue, // doanh số sau chiết khấu (null nếu KPI không phải doanh số)
            pct: r.pct, // % thực thu / chỉ tiêu
            missing: r.missing,
            source: r.source,
            live: r.live,
            owner: r.owner,
            owner_name: r.owner_name,
            lines: r.lines || null, // breakdown từng combo / loại hàng
        })),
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
            owner: a.owner != null ? a.owner : null,
            owner_name: a.owner_name || null,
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
            // Lưu kèm breakdown + doanh số sau chiết khấu (nếu KPI doanh số) để hiển thị lại.
            args.meta = { lines: val.lines };
            if (val.revenue != null) {
                args.meta.revenue = val.revenue;
            }
        } else {
            args.value = val;
        }
        await Actual.write(args, { system_compute: true });
        computed += 1;
    }
    return { total: assignments.length, computed, skipped, skipped_override };
}

module.exports = { collect, by_saleman, scorecard, saleman_scorecard, grid, preview, lock, compute_period };
