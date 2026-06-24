/**
 * lib/results.js — Gom assignment + actual theo kỳ rồi chấm điểm (§6.5 thiết kế).
 * Tầng DB-aware duy nhất của phần kết quả: lắp ráp dữ liệu cho kpi_eval (thuần),
 * phục vụ màn ④ (lưới nhập + preview) và màn ⑤ (xếp hạng + scorecard + export).
 */
const kpi_eval = require('./kpi_eval');

/** Đọc settings §8 từ res.setting (category 'kpi'); thiếu/hỏng → default của lib. */
async function load_settings(db) {
    let raw = {};
    try {
        raw = await db.getModel('res.setting').read_to_object('kpi');
    } catch (e) {
        raw = {};
    }
    const score_cap = parseFloat(raw['kpi.score_cap']) || kpi_eval.DEFAULT_SCORE_CAP;
    let scale = raw['kpi.overall_grade_scale'];
    if (typeof scale === 'string') {
        try {
            scale = JSON.parse(scale);
        } catch (e) {
            scale = null;
        }
    }
    return { score_cap, overall_grade_scale: scale || kpi_eval.DEFAULT_GRADE_SCALE };
}

/**
 * Tải assignment của kỳ (kèm conditions/actual/tên hiển thị từ kpi.assignment.read),
 * gắn definition (fallback eval_method/grade_scale/unit/source) + result = evaluate().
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

/** Màn ⑤ mức 1 — mỗi dòng 1 NVKD, sắp theo điểm tổng giảm dần (thiếu số liệu xuống cuối). */
async function by_saleman(db, { period }) {
    const [assignments, settings] = await Promise.all([collect(db, { period }), load_settings(db)]);
    const groups = {};
    for (const a of assignments) {
        if (!groups[a.saleman]) {
            groups[a.saleman] = { saleman: a.saleman, saleman_name: a.saleman_name, results: [] };
        }
        groups[a.saleman].results.push(a.result);
    }
    const rows = Object.values(groups).map((g) => {
        const s = kpi_eval.summarize(g.results, settings);
        return {
            saleman: g.saleman,
            saleman_name: g.saleman_name,
            kpi_count: s.total,
            passed_count: s.passed_count,
            missing: s.missing,
            total_pct: s.total_pct,
            grade: s.grade,
            score: s.score,
        };
    });
    rows.sort((a, b) => (b.total_pct === null ? -1 : b.total_pct) - (a.total_pct === null ? -1 : a.total_pct));
    return { period, rows, settings };
}

/** Màn ⑤ mức 2 — scorecard 1 NVKD: từng KPI + điều kiện ✓/✗ + tổng. */
async function scorecard(db, { period, saleman }) {
    if (!saleman) {
        throw new Error('Thiếu nhân viên (saleman)');
    }
    const [assignments, settings] = await Promise.all([collect(db, { period, saleman }), load_settings(db)]);
    const summary = kpi_eval.summarize(assignments.map((a) => a.result), settings);
    const items = assignments.map((a) => ({
        assignment: a.id,
        kpi: a.kpi,
        kpi_name: a.kpi_name,
        unit: a.kpi_unit || a.definition.unit || '',
        target: a.target,
        weight: a.weight,
        logic: a.logic || 'ALL',
        source: a.definition.source || 'manual',
        actual: a.actual,
        result: a.result,
    }));
    return {
        period,
        saleman,
        saleman_name: assignments.length ? assignments[0].saleman_name : '',
        summary,
        items,
    };
}

/**
 * Màn ④ — lưới nhập thực đạt: mỗi dòng 1 assignment, metrics = mã metric duy nhất
 * từ các điều kiện compare/formula của assignment (không có → nhập value tổng).
 */
async function grid(db, { period, saleman }) {
    const assignments = await collect(db, { period, saleman });
    return assignments.map((a) => ({
        assignment: a.id,
        saleman: a.saleman,
        saleman_name: a.saleman_name,
        kpi_name: a.kpi_name,
        unit: a.kpi_unit || a.definition.unit || '',
        target: a.target,
        source: a.definition.source || 'manual',
        metrics: [...new Set((a.conditions || []).map((c) => c.metric).filter((m) => m))],
        actual: a.actual,
        locked: !!(a.actual && a.actual.locked),
        result: a.result,
    }));
}

/** Màn ④ — preview %/xếp loại cho số liệu đang gõ (chưa lưu). */
async function preview(db, { assignment, value, value_detail }) {
    const list = await db.getModel('kpi.assignment').read([['kpi_assignment.id', '=', assignment]]);
    if (!list.length) {
        throw new Error('Phân công KPI không tồn tại');
    }
    const a = list[0];
    a.definition = (await db.getModel('kpi.definition').first([['id', '=', a.kpi]])) || {};
    return kpi_eval.evaluate(a, { value, value_detail });
}

/**
 * Màn ④ — Khoá/Mở khoá toàn kỳ (§6.4): upsert kpi_actual.locked cho MỌI assignment
 * của kỳ (assignment chưa có actual → tạo bản ghi chỉ có locked, vẫn tính "thiếu
 * số liệu" khi chấm). Bỏ qua bản ghi đã ở đúng trạng thái.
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

module.exports = { load_settings, collect, by_saleman, scorecard, grid, preview, lock };
