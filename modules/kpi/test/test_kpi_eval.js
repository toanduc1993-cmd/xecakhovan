const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { evaluate, fmt } = require('../lib/kpi_eval');

describe('kpi_eval · evaluate — chỉ còn % đạt (sau khi rút gọn)', () => {
    it('pct = value/target×100 làm tròn 1 chữ số', () => {
        assert.equal(evaluate({ target: 1300000000 }, { value: 1240000000 }).pct, 95.4);
        assert.equal(evaluate({ target: 3 }, { value: 1 }).pct, 33.3);
        assert.equal(evaluate({ target: 3 }, { value: 2 }).pct, 66.7);
    });
    it('đạt/vượt chỉ tiêu → pct ≥ 100', () => {
        assert.equal(evaluate({ target: 100 }, { value: 100 }).pct, 100);
        assert.equal(evaluate({ target: 100 }, { value: 150 }).pct, 150);
    });
    it('target ≤ 0 → pct = 0', () => {
        assert.equal(evaluate({ target: 0 }, { value: 50 }).pct, 0);
        assert.equal(evaluate({ target: -5 }, { value: 50 }).pct, 0);
    });
    it('không trả các field đã bỏ (passed/grade/score/conditions)', () => {
        const r = evaluate({ target: 100 }, { value: 95 });
        assert.deepEqual(r, { missing: false, pct: 95 });
    });
});

describe('kpi_eval · actual thiếu', () => {
    it('actual null → missing, pct null', () => {
        const r = evaluate({ target: 100 }, null);
        assert.equal(r.missing, true);
        assert.equal(r.pct, null);
    });
    it('actual không có value → missing', () => {
        assert.equal(evaluate({ target: 100 }, {}).missing, true);
        assert.equal(evaluate({ target: 100 }, { value: null }).missing, true);
        assert.equal(evaluate({ target: 100 }, { value: undefined }).missing, true);
    });
    it('value = 0 vẫn chấm được (không coi là thiếu)', () => {
        const r = evaluate({ target: 100 }, { value: 0 });
        assert.equal(r.missing, false);
        assert.equal(r.pct, 0);
    });
    it('evaluate thiếu assignment → throw', () => {
        assert.throws(() => evaluate(null, {}), /cần assignment/);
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
