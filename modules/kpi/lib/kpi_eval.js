/**
 * lib/kpi_eval.js — Logic chấm điểm KPI (§5 docs/kpi-module-design.md). THUẦN, KHÔNG DB.
 *
 * - evaluate(assignment, actual) → {pct, passed, grade, score, conditions[], ...}
 *   `assignment` lấy từ kpi.assignment.read() (target, logic, eval_method,
 *   grade_scale, weight, conditions[], kpi_unit) + tuỳ chọn `assignment.definition`
 *   ({eval_method, grade_scale, unit}) để fallback theo thứ tự ưu tiên
 *   assignment > definition > mặc định (lib/results.js bước 7 lắp ráp).
 * - summarize(results[], opts) → {total_pct, grade, passed_count, missing, total}
 * - validateGradeScale(scale) → true hoặc throw (models dùng khi ghi).
 */

const kpi_formula = require('./kpi_formula');

/** Thang chuẩn khi không cấu hình (§5.4): ≥100 Vượt, 80–<100 Đạt, <80 Chưa đạt. */
const DEFAULT_GRADE_SCALE = [
    { min: 100, label: 'Vượt' },
    { min: 80, max: 100, label: 'Đạt' },
    { max: 80, label: 'Chưa đạt' },
];

const DEFAULT_SCORE_CAP = 150;
const OP_SYMBOL = { '>=': '≥', '>': '>', '=': '=', '<=': '≤' };

/** Định dạng số kiểu Việt Nam (250000000 → "250.000.000"), không phụ thuộc locale ICU. */
function fmt(n) {
    const num = Number(n);
    if (n === null || n === undefined || Number.isNaN(num)) {
        return String(n);
    }
    const neg = num < 0 ? '-' : '';
    const [int, dec] = String(Math.abs(num)).split('.');
    const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return neg + grouped + (dec ? ',' + dec : '');
}

function round1(x) {
    return Math.round(x * 10) / 10;
}

/**
 * Kiểm tra thang xếp loại (§5.4): mảng các khoảng {min?, max?, label, score?},
 * quy ước min ≤ % < max. Hợp lệ khi: label bắt buộc, phủ kín 0→∞, không chồng
 * lấn, không hở khoảng. Sai → throw Error message tiếng Việt.
 */
function validateGradeScale(scale) {
    if (!Array.isArray(scale) || scale.length === 0) {
        throw new Error('Thang xếp loại phải là mảng có ít nhất 1 khoảng');
    }
    const items = scale.map((item, i) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw new Error(`Khoảng thứ ${i + 1} của thang xếp loại không hợp lệ`);
        }
        if (!item.label || typeof item.label !== 'string' || !item.label.trim()) {
            throw new Error(`Khoảng thứ ${i + 1} của thang xếp loại thiếu nhãn (label)`);
        }
        const min = item.min === undefined || item.min === null ? 0 : Number(item.min);
        const max = item.max === undefined || item.max === null ? Infinity : Number(item.max);
        if (Number.isNaN(min) || Number.isNaN(max)) {
            throw new Error(`Khoảng "${item.label}": min/max phải là số`);
        }
        if (min >= max) {
            throw new Error(`Khoảng "${item.label}": min (${min}) phải nhỏ hơn max (${max === Infinity ? '∞' : max})`);
        }
        return { min, max, label: item.label };
    });
    items.sort((a, b) => a.min - b.min);
    if (items[0].min !== 0) {
        throw new Error('Thang xếp loại phải phủ từ 0: khoảng thấp nhất không được có min (hoặc min = 0)');
    }
    for (let i = 1; i < items.length; i++) {
        if (items[i].min < items[i - 1].max) {
            throw new Error(`Thang xếp loại chồng lấn giữa "${items[i - 1].label}" và "${items[i].label}"`);
        }
        if (items[i].min > items[i - 1].max) {
            throw new Error(`Thang xếp loại hở khoảng giữa "${items[i - 1].label}" và "${items[i].label}"`);
        }
    }
    if (items[items.length - 1].max !== Infinity) {
        throw new Error('Thang xếp loại phải phủ tới ∞: khoảng cao nhất không được có max');
    }
    return true;
}

/** Tìm khoảng xếp loại cho pct (min ≤ pct < max); pct âm coi như 0. */
function gradeFor(pct, scale) {
    const p = pct < 0 ? 0 : pct;
    for (const item of scale) {
        const min = item.min === undefined || item.min === null ? 0 : Number(item.min);
        const max = item.max === undefined || item.max === null ? Infinity : Number(item.max);
        if (p >= min && p < max) {
            return { label: item.label, score: item.score === undefined ? null : item.score };
        }
    }
    return { label: null, score: null };
}

function parseScale(scale) {
    if (typeof scale === 'string' && scale.trim()) {
        try {
            return JSON.parse(scale);
        } catch (e) {
            return null;
        }
    }
    return scale || null;
}

function compare(value, operator, threshold, threshold2) {
    switch (operator) {
        case '>': return value > threshold;
        case '=': return value === threshold;
        case '<=': return value <= threshold;
        case 'between': return value >= threshold && value <= threshold2;
        case '>=':
        default:
            return value >= threshold;
    }
}

/** Chuỗi diễn giải tiếng Việt, vd "Đạt khi: DS combo ≥ 250.000.000 VNĐ" (§6 màn ②). */
function describe(label, cond, unit) {
    const suffix = unit ? ` ${unit}` : '';
    if (cond.cond_type === 'formula') {
        return `Đạt khi: (${cond.formula}) ${OP_SYMBOL[cond.operator] || '≥'} ${fmt(cond.threshold)}${suffix}`;
    }
    if (cond.operator === 'between') {
        return `Đạt khi: ${label} từ ${fmt(cond.threshold)} đến ${fmt(cond.threshold2)}${suffix}`;
    }
    return `Đạt khi: ${label} ${OP_SYMBOL[cond.operator] || '≥'} ${fmt(cond.threshold)}${suffix}`;
}

/**
 * Chấm một điều kiện (§5.1, §5.2):
 * - compare: số đo = value_detail[metric]; không khai báo metric → value tổng;
 *   metric có khai báo nhưng thiếu trong value_detail → không đạt + ghi chú.
 * - formula: chạy qua kpi_formula với biến = value_detail + target + actual;
 *   kết quả (MỘT SỐ) so threshold theo operator. Lỗi chạy → không đạt + ghi chú.
 */
function evalCondition(cond, ctx) {
    const label = cond.label || cond.metric || 'Điều kiện';
    const type = cond.cond_type || 'compare';
    const threshold = Number(cond.threshold);
    const threshold2 = cond.threshold2 === undefined || cond.threshold2 === null ? null : Number(cond.threshold2);
    let text = describe(label, Object.assign({}, cond, { cond_type: type }), type === 'compare' ? ctx.unit : '');
    let value = null;
    let passed = false;

    if (type === 'formula') {
        try {
            const vars = Object.assign({}, ctx.detail, { target: ctx.target, actual: ctx.value });
            value = kpi_formula.evaluate(String(cond.formula), vars);
            passed = compare(value, cond.operator || '>=', threshold, threshold2);
        } catch (e) {
            text += ` — lỗi công thức: ${e.message}`;
        }
    } else {
        const hasMetric = cond.metric !== undefined && cond.metric !== null && cond.metric !== '';
        if (hasMetric) {
            if (Object.prototype.hasOwnProperty.call(ctx.detail, cond.metric)) {
                value = Number(ctx.detail[cond.metric]);
            }
        } else {
            value = ctx.value;
        }
        if (value === null || Number.isNaN(value)) {
            value = null;
            text += ' — chưa có số liệu';
        } else {
            passed = compare(value, cond.operator || '>=', threshold, threshold2);
        }
    }
    return { label, value, passed, text };
}

/**
 * §5 — Chấm một KPI: evaluate(assignment, actual) →
 * { missing, pct, passed, grade, score, eval_method, weight, conditions[] }.
 * - pct = value/target×100 làm tròn 1 chữ số; target ≤ 0 → 0 (§5.3).
 * - passed theo logic ALL/ANY trên điều kiện; KPI không có điều kiện → pct ≥ 100.
 * - grade/score theo grade_scale ưu tiên assignment > definition > thang chuẩn (§5.4).
 * - eval_method ưu tiên assignment > definition (§5.5): BINARY → ẩn pct/grade/score;
 *   PERCENT → ẩn passed; BOTH → đủ cả.
 * - actual thiếu (null hoặc không có số) → {missing: true} để summarize đếm (§5.6).
 */
function evaluate(assignment, actual) {
    if (!assignment || typeof assignment !== 'object') {
        throw new Error('evaluate() cần assignment');
    }
    const def = assignment.definition || {};
    const eval_method = assignment.eval_method || def.eval_method || 'BOTH';
    const weight = assignment.weight === undefined || assignment.weight === null ? 1 : Number(assignment.weight);

    const missing = !actual
        || ((actual.value === undefined || actual.value === null)
            && (actual.value_detail === undefined || actual.value_detail === null));
    if (missing) {
        return { missing: true, pct: null, passed: null, grade: null, score: null, eval_method, weight, conditions: [] };
    }

    const value = actual.value === undefined || actual.value === null ? 0 : Number(actual.value);
    const target = Number(assignment.target);
    const ctx = {
        value,
        target,
        detail: actual.value_detail || {},
        unit: assignment.kpi_unit || def.unit || '',
    };

    const conditions = (assignment.conditions || []).map((c) => evalCondition(c, ctx));
    const pct = target > 0 ? round1((value / target) * 100) : 0;
    let passed;
    if (conditions.length > 0) {
        passed = assignment.logic === 'ANY'
            ? conditions.some((c) => c.passed)
            : conditions.every((c) => c.passed);
    } else {
        passed = pct >= 100;
    }

    const scale = parseScale(assignment.grade_scale) || parseScale(def.grade_scale) || DEFAULT_GRADE_SCALE;
    const g = gradeFor(pct, scale);

    const result = { missing: false, pct, passed, grade: g.label, score: g.score, eval_method, weight, conditions };
    if (eval_method === 'BINARY') {
        result.pct = null;
        result.grade = null;
        result.score = null;
    } else if (eval_method === 'PERCENT') {
        result.passed = null;
    }
    return result;
}

/**
 * §5.6 — Điểm tổng cá nhân: summarize(results[], opts) →
 * { total_pct, grade, score, passed_count, missing, total }.
 * - results[] là output evaluate() (đã kèm eval_method/weight/missing).
 * - Điểm tổng (%) = Σ(pct_i × weight_i) / Σ(weight_i); pct_i chặn trần
 *   opts.score_cap (mặc định 150 — setting kpi.score_cap).
 * - BINARY quy đổi: Đạt=100, Không đạt=0.
 * - KPI missing → loại khỏi tổng, đếm vào `missing` để UI cảnh báo "thiếu n/m".
 * - Xếp loại tổng theo opts.overall_grade_scale (mặc định thang chuẩn —
 *   setting kpi.overall_grade_scale).
 * - passed_count: BINARY/BOTH đếm passed=true; PERCENT đếm pct ≥ 100.
 */
function summarize(results, opts) {
    opts = opts || {};
    const cap = opts.score_cap === undefined || opts.score_cap === null ? DEFAULT_SCORE_CAP : Number(opts.score_cap);
    const scale = parseScale(opts.overall_grade_scale) || DEFAULT_GRADE_SCALE;
    const list = Array.isArray(results) ? results.filter((r) => r && typeof r === 'object') : [];

    const missing = list.filter((r) => r.missing).length;
    let weightSum = 0;
    let acc = 0;
    let passed_count = 0;
    for (const r of list) {
        if (r.missing) {
            continue;
        }
        const w = r.weight === undefined || r.weight === null ? 1 : Number(r.weight);
        let p;
        if (r.eval_method === 'BINARY') {
            p = r.passed === true ? 100 : 0;
        } else {
            p = Math.min(Number(r.pct) || 0, cap);
        }
        acc += p * w;
        weightSum += w;
        const attained = r.eval_method === 'PERCENT' ? (Number(r.pct) || 0) >= 100 : r.passed === true;
        if (attained) {
            passed_count += 1;
        }
    }

    const total_pct = weightSum > 0 ? round1(acc / weightSum) : null;
    const g = total_pct === null ? { label: null, score: null } : gradeFor(total_pct, scale);
    return { total_pct, grade: g.label, score: g.score, passed_count, missing, total: list.length };
}

module.exports = {
    evaluate,
    summarize,
    validateGradeScale,
    DEFAULT_GRADE_SCALE,
    DEFAULT_SCORE_CAP,
    fmt,
    gradeFor,
    describe,
};
