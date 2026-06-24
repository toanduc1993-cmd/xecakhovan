const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
    evaluate, summarize, validateGradeScale, DEFAULT_GRADE_SCALE, fmt, gradeFor,
} = require('../lib/kpi_eval');

describe('kpi_eval · case mẫu thiết kế (§5 + yêu cầu nghiệm thu)', () => {
    // KPI Doanh thu target 1,3 tỷ, logic ALL, 2 điều kiện sàn; 1 điều kiện fail
    // → KPI không đạt, nhưng pct vẫn tính theo value tổng.
    const assignment = {
        target: 1300000000,
        logic: 'ALL',
        weight: 2,
        kpi_unit: 'VNĐ',
        conditions: [
            { label: 'DS combo', cond_type: 'compare', metric: 'DS_COMBO', operator: '>=', threshold: 250000000 },
            { label: 'DS bậc thang', cond_type: 'compare', metric: 'DS_BAC_THANG', operator: '>=', threshold: 1000000000 },
        ],
    };
    const actual = {
        value: 1240000000,
        value_detail: { DS_COMBO: 260000000, DS_BAC_THANG: 980000000 },
    };
    const r = evaluate(assignment, actual);

    it('không đạt vì 1 điều kiện fail (logic ALL)', () => {
        assert.equal(r.passed, false);
        assert.equal(r.conditions[0].passed, true);   // 260tr ≥ 250tr
        assert.equal(r.conditions[1].passed, false);  // 980tr < 1 tỷ
    });
    it('pct vẫn tính theo value tổng, làm tròn 1 chữ số', () => {
        assert.equal(r.pct, 95.4); // 1.24/1.3 = 95.3846 → 95.4
    });
    it('xếp loại theo thang chuẩn (95.4% → Đạt)', () => {
        assert.equal(r.grade, 'Đạt');
    });
    it('diễn giải tiếng Việt đúng định dạng thiết kế', () => {
        assert.equal(r.conditions[0].text, 'Đạt khi: DS combo ≥ 250.000.000 VNĐ');
        assert.equal(r.conditions[0].value, 260000000);
    });
});

describe('kpi_eval · điều kiện compare (§5.1)', () => {
    function one(cond, actual) {
        return evaluate({ target: 100, conditions: [cond] }, actual).conditions[0];
    }
    it('đủ 5 operator', () => {
        const detail = { M: 50 };
        assert.equal(one({ metric: 'M', operator: '>=', threshold: 50 }, { value: 1, value_detail: detail }).passed, true);
        assert.equal(one({ metric: 'M', operator: '>', threshold: 50 }, { value: 1, value_detail: detail }).passed, false);
        assert.equal(one({ metric: 'M', operator: '=', threshold: 50 }, { value: 1, value_detail: detail }).passed, true);
        assert.equal(one({ metric: 'M', operator: '<=', threshold: 49 }, { value: 1, value_detail: detail }).passed, false);
        assert.equal(one({ metric: 'M', operator: 'between', threshold: 40, threshold2: 60 }, { value: 1, value_detail: detail }).passed, true);
        assert.equal(one({ metric: 'M', operator: 'between', threshold: 51, threshold2: 60 }, { value: 1, value_detail: detail }).passed, false);
    });
    it('không khai báo metric → dùng value tổng', () => {
        const c = one({ operator: '>=', threshold: 80 }, { value: 90 });
        assert.equal(c.passed, true);
        assert.equal(c.value, 90);
    });
    it('metric khai báo nhưng thiếu trong value_detail → không đạt + ghi chú', () => {
        const c = one({ metric: 'KHONG_CO', operator: '>=', threshold: 1 }, { value: 99, value_detail: {} });
        assert.equal(c.passed, false);
        assert.equal(c.value, null);
        assert.match(c.text, /chưa có số liệu/);
    });
    it('diễn giải between', () => {
        const c = one({ label: 'Tỷ lệ', operator: 'between', threshold: 80, threshold2: 120 }, { value: 100 });
        assert.equal(c.text, 'Đạt khi: Tỷ lệ từ 80 đến 120');
    });
    it('operator không khai báo → mặc định ≥', () => {
        const c = one({ metric: 'M', threshold: 50 }, { value: 1, value_detail: { M: 50 } });
        assert.equal(c.passed, true);
        assert.match(c.text, /≥/);
    });
});

describe('kpi_eval · điều kiện formula (§5.2)', () => {
    it('biến từ value_detail + target + actual', () => {
        const r = evaluate({
            target: 200,
            conditions: [{ label: 'Tỷ trọng combo', cond_type: 'formula', formula: 'DS_COMBO / actual * 100', operator: '>=', threshold: 20 }],
        }, { value: 1000, value_detail: { DS_COMBO: 250 } });
        assert.equal(r.conditions[0].value, 25);
        assert.equal(r.conditions[0].passed, true);
        assert.match(r.conditions[0].text, /Đạt khi: \(DS_COMBO \/ actual \* 100\) ≥ 20/);
    });
    it('formula dùng target', () => {
        const r = evaluate({
            target: 200,
            conditions: [{ cond_type: 'formula', formula: 'actual / target * 100', operator: '>=', threshold: 100 }],
        }, { value: 250 });
        assert.equal(r.conditions[0].value, 125);
        assert.equal(r.conditions[0].passed, true);
    });
    it('biến lạ trong formula → không đạt + ghi chú lỗi', () => {
        const r = evaluate({
            target: 100,
            conditions: [{ cond_type: 'formula', formula: 'BIEN_LA + 1', operator: '>=', threshold: 0 }],
        }, { value: 50, value_detail: {} });
        assert.equal(r.conditions[0].passed, false);
        assert.match(r.conditions[0].text, /lỗi công thức/);
        assert.match(r.conditions[0].text, /không được khai báo/);
    });
    it('formula chia 0 → không đạt + ghi chú lỗi', () => {
        const r = evaluate({
            target: 0,
            conditions: [{ cond_type: 'formula', formula: 'actual / target', operator: '>=', threshold: 0 }],
        }, { value: 50 });
        assert.equal(r.conditions[0].passed, false);
        assert.match(r.conditions[0].text, /chia cho 0/i);
    });
});

describe('kpi_eval · logic ALL/ANY + pct (§5.3)', () => {
    const conds = [
        { metric: 'A', operator: '>=', threshold: 10 },
        { metric: 'B', operator: '>=', threshold: 10 },
    ];
    const detail = { A: 20, B: 5 }; // A đạt, B fail
    it('ALL → fail khi 1 điều kiện fail', () => {
        assert.equal(evaluate({ target: 100, logic: 'ALL', conditions: conds }, { value: 50, value_detail: detail }).passed, false);
    });
    it('logic mặc định (không khai báo) = ALL', () => {
        assert.equal(evaluate({ target: 100, conditions: conds }, { value: 50, value_detail: detail }).passed, false);
    });
    it('ANY → đạt khi ≥1 điều kiện đạt', () => {
        assert.equal(evaluate({ target: 100, logic: 'ANY', conditions: conds }, { value: 50, value_detail: detail }).passed, true);
    });
    it('không có điều kiện → passed theo pct ≥ 100', () => {
        assert.equal(evaluate({ target: 100 }, { value: 100 }).passed, true);
        assert.equal(evaluate({ target: 100 }, { value: 99 }).passed, false);
    });
    it('target ≤ 0 → pct = 0', () => {
        assert.equal(evaluate({ target: 0 }, { value: 50 }).pct, 0);
        assert.equal(evaluate({ target: -5 }, { value: 50 }).pct, 0);
    });
    it('pct làm tròn 1 chữ số', () => {
        assert.equal(evaluate({ target: 3 }, { value: 1 }).pct, 33.3);
        assert.equal(evaluate({ target: 3 }, { value: 2 }).pct, 66.7);
    });
});

describe('kpi_eval · grade_scale ưu tiên + gradeFor (§5.4)', () => {
    const scale4 = [
        { min: 120, label: 'Xuất sắc', score: 1.2 },
        { min: 100, max: 120, label: 'Vượt', score: 1.1 },
        { min: 80, max: 100, label: 'Đạt', score: 1.0 },
        { max: 80, label: 'Chưa đạt', score: 0.8 },
    ];
    it('assignment.grade_scale ưu tiên hơn definition', () => {
        const r = evaluate(
            { target: 100, grade_scale: scale4, definition: { grade_scale: DEFAULT_GRADE_SCALE } },
            { value: 125 }
        );
        assert.equal(r.grade, 'Xuất sắc');
        assert.equal(r.score, 1.2);
    });
    it('definition.grade_scale khi assignment không có', () => {
        const r = evaluate({ target: 100, definition: { grade_scale: scale4 } }, { value: 85 });
        assert.equal(r.grade, 'Đạt');
        assert.equal(r.score, 1.0);
    });
    it('không cấu hình → thang chuẩn (score null)', () => {
        const r = evaluate({ target: 100 }, { value: 105 });
        assert.equal(r.grade, 'Vượt');
        assert.equal(r.score, null);
    });
    it('grade_scale dạng chuỗi JSON (jsonb trả string) vẫn dùng được', () => {
        const r = evaluate({ target: 100, grade_scale: JSON.stringify(scale4) }, { value: 50 });
        assert.equal(r.grade, 'Chưa đạt');
    });
    it('biên khoảng: min ≤ pct < max', () => {
        assert.equal(gradeFor(100, scale4).label, 'Vượt');     // 100 thuộc [100,120)
        assert.equal(gradeFor(119.9, scale4).label, 'Vượt');
        assert.equal(gradeFor(120, scale4).label, 'Xuất sắc');
        assert.equal(gradeFor(79.9, scale4).label, 'Chưa đạt');
        assert.equal(gradeFor(-5, scale4).label, 'Chưa đạt');  // pct âm coi như 0
    });
});

describe('kpi_eval · eval_method (§5.5)', () => {
    const base = { target: 100, conditions: [{ operator: '>=', threshold: 90 }] };
    const act = { value: 95 };
    it('BINARY: chỉ passed, ẩn pct/grade/score', () => {
        const r = evaluate(Object.assign({ eval_method: 'BINARY' }, base), act);
        assert.equal(r.passed, true);
        assert.equal(r.pct, null);
        assert.equal(r.grade, null);
        assert.equal(r.score, null);
    });
    it('PERCENT: pct + grade, ẩn passed', () => {
        const r = evaluate(Object.assign({ eval_method: 'PERCENT' }, base), act);
        assert.equal(r.passed, null);
        assert.equal(r.pct, 95);
        assert.equal(r.grade, 'Đạt');
    });
    it('BOTH (mặc định): đủ cả', () => {
        const r = evaluate(base, act);
        assert.equal(r.passed, true);
        assert.equal(r.pct, 95);
        assert.equal(r.grade, 'Đạt');
    });
    it('ưu tiên assignment.eval_method > definition.eval_method', () => {
        const r = evaluate(Object.assign({ eval_method: 'BINARY', definition: { eval_method: 'PERCENT' } }, base), act);
        assert.equal(r.pct, null);
        const r2 = evaluate(Object.assign({ definition: { eval_method: 'PERCENT' } }, base), act);
        assert.equal(r2.passed, null);
    });
});

describe('kpi_eval · actual thiếu (§5.6)', () => {
    it('actual null → missing', () => {
        const r = evaluate({ target: 100 }, null);
        assert.equal(r.missing, true);
        assert.equal(r.pct, null);
    });
    it('actual không có value lẫn value_detail → missing', () => {
        assert.equal(evaluate({ target: 100 }, {}).missing, true);
    });
    it('chỉ có value_detail vẫn chấm được (value coi như 0)', () => {
        const r = evaluate(
            { target: 100, conditions: [{ metric: 'M', operator: '>=', threshold: 1 }] },
            { value_detail: { M: 5 } }
        );
        assert.equal(r.missing, false);
        assert.equal(r.passed, true);
        assert.equal(r.pct, 0);
    });
    it('evaluate thiếu assignment → throw', () => {
        assert.throws(() => evaluate(null, {}), /cần assignment/);
    });
});

describe('kpi_eval · validateGradeScale (§5.4)', () => {
    it('thang hợp lệ 4 khoảng (ví dụ thiết kế)', () => {
        assert.equal(validateGradeScale([
            { min: 120, label: 'Xuất sắc', score: 1.2 },
            { min: 100, max: 120, label: 'Vượt', score: 1.1 },
            { min: 80, max: 100, label: 'Đạt', score: 1.0 },
            { max: 80, label: 'Chưa đạt', score: 0.8 },
        ]), true);
    });
    it('thang chuẩn mặc định hợp lệ', () => {
        assert.equal(validateGradeScale(DEFAULT_GRADE_SCALE), true);
    });
    it('không phải mảng / rỗng → throw', () => {
        assert.throws(() => validateGradeScale(null), /phải là mảng/);
        assert.throws(() => validateGradeScale([]), /phải là mảng/);
    });
    it('thiếu label → throw', () => {
        assert.throws(() => validateGradeScale([{ min: 0 }]), /thiếu nhãn/);
    });
    it('không phủ từ 0 → throw', () => {
        assert.throws(() => validateGradeScale([{ min: 50, label: 'A' }]), /phủ từ 0/);
    });
    it('không phủ tới ∞ → throw', () => {
        assert.throws(() => validateGradeScale([{ max: 100, label: 'A' }]), /phủ tới ∞/);
    });
    it('chồng lấn → throw', () => {
        assert.throws(() => validateGradeScale([
            { min: 90, label: 'Cao' },
            { max: 100, label: 'Thấp' },
        ]), /chồng lấn/);
    });
    it('hở khoảng → throw', () => {
        assert.throws(() => validateGradeScale([
            { min: 100, label: 'Cao' },
            { max: 80, label: 'Thấp' },
        ]), /hở khoảng/);
    });
    it('min ≥ max trong 1 khoảng → throw', () => {
        assert.throws(() => validateGradeScale([
            { min: 100, label: 'Cao' },
            { min: 100, max: 100, label: 'Giữa' },
            { max: 100, label: 'Thấp' },
        ]), /nhỏ hơn max/);
    });
    it('min/max không phải số → throw', () => {
        assert.throws(() => validateGradeScale([{ min: 'x', label: 'A' }]), /phải là số/);
    });
});

describe('kpi_eval · summarize (§5.6)', () => {
    it('điểm tổng theo trọng số + xếp loại tổng', () => {
        const s = summarize([
            { missing: false, eval_method: 'BOTH', pct: 120, passed: true, weight: 2 },
            { missing: false, eval_method: 'BOTH', pct: 60, passed: false, weight: 1 },
        ]);
        // (120×2 + 60×1) / 3 = 100
        assert.equal(s.total_pct, 100);
        assert.equal(s.grade, 'Vượt');
        assert.equal(s.passed_count, 1);
        assert.equal(s.missing, 0);
        assert.equal(s.total, 2);
    });
    it('pct chặn trần score_cap mặc định 150', () => {
        const s = summarize([{ missing: false, eval_method: 'BOTH', pct: 500, passed: true, weight: 1 }]);
        assert.equal(s.total_pct, 150);
    });
    it('score_cap tuỳ chỉnh qua opts', () => {
        const s = summarize(
            [{ missing: false, eval_method: 'BOTH', pct: 500, passed: true, weight: 1 }],
            { score_cap: 120 }
        );
        assert.equal(s.total_pct, 120);
    });
    it('BINARY quy đổi 100/0', () => {
        const s = summarize([
            { missing: false, eval_method: 'BINARY', passed: true, weight: 1 },
            { missing: false, eval_method: 'BINARY', passed: false, weight: 1 },
        ]);
        assert.equal(s.total_pct, 50);
        assert.equal(s.passed_count, 1);
    });
    it('KPI missing loại khỏi tổng + đếm missing ("thiếu n/m")', () => {
        const s = summarize([
            { missing: false, eval_method: 'BOTH', pct: 100, passed: true, weight: 1 },
            { missing: true, eval_method: 'BOTH', weight: 5 },
        ]);
        assert.equal(s.total_pct, 100); // missing không kéo tổng
        assert.equal(s.missing, 1);
        assert.equal(s.total, 2);
    });
    it('PERCENT đếm đạt theo pct ≥ 100', () => {
        const s = summarize([
            { missing: false, eval_method: 'PERCENT', pct: 100, passed: null, weight: 1 },
            { missing: false, eval_method: 'PERCENT', pct: 99.9, passed: null, weight: 1 },
        ]);
        assert.equal(s.passed_count, 1);
    });
    it('overall_grade_scale tuỳ chỉnh', () => {
        const s = summarize(
            [{ missing: false, eval_method: 'BOTH', pct: 85, passed: false, weight: 1 }],
            { overall_grade_scale: [{ min: 50, label: 'OK', score: 1 }, { max: 50, label: 'KO' }] }
        );
        assert.equal(s.grade, 'OK');
        assert.equal(s.score, 1);
    });
    it('weight không khai báo → mặc định 1', () => {
        const s = summarize([
            { missing: false, eval_method: 'BOTH', pct: 80, passed: false },
            { missing: false, eval_method: 'BOTH', pct: 120, passed: true },
        ]);
        assert.equal(s.total_pct, 100);
    });
    it('toàn bộ missing / mảng rỗng → total_pct null, grade null', () => {
        assert.equal(summarize([{ missing: true, weight: 1 }]).total_pct, null);
        assert.equal(summarize([]).grade, null);
        assert.equal(summarize(null).total, 0);
    });
    it('chuỗi evaluate → summarize khép kín', () => {
        const a1 = evaluate({ target: 100, weight: 2 }, { value: 110 });        // pct 110, passed true
        const a2 = evaluate({ target: 100, weight: 1, eval_method: 'BINARY', conditions: [{ operator: '>=', threshold: 200 }] }, { value: 50 }); // fail → 0
        const a3 = evaluate({ target: 100, weight: 1 }, null);                  // missing
        const s = summarize([a1, a2, a3]);
        // (110×2 + 0×1) / 3 = 73.3
        assert.equal(s.total_pct, 73.3);
        assert.equal(s.grade, 'Chưa đạt');
        assert.equal(s.passed_count, 1);
        assert.equal(s.missing, 1);
        assert.equal(s.total, 3);
    });
});

describe('kpi_eval · fmt định dạng số Việt Nam', () => {
    it('nhóm hàng nghìn bằng dấu chấm', () => {
        assert.equal(fmt(250000000), '250.000.000');
        assert.equal(fmt(1000), '1.000');
        assert.equal(fmt(999), '999');
    });
    it('số âm + thập phân (phẩy)', () => {
        assert.equal(fmt(-1234.5), '-1.234,5');
    });
    it('giá trị không phải số giữ nguyên chuỗi', () => {
        assert.equal(fmt(null), 'null');
        assert.equal(fmt('abc'), 'abc');
    });
});
