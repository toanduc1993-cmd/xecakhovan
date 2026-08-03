const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const KpiAssignment = require('../models/kpi.assignment');
const results = require('../lib/results');

// db tối giản cho model: getModel trả stub có columns/tableName (base Model resolve quan hệ).
function makeModel(cap) {
    const stub = { columns: ['id'], tableName: 't', first: async () => null, search: async () => [] };
    const logger = { warn() {}, error() {}, info() {}, debug() {} };
    const db = { getModel: () => stub, app: { logger }, log() {} };
    const m = new KpiAssignment(db);
    m._write = async (args) => { if (cap) cap.w = args; return args; };
    return m;
}

describe('kpi.assignment.write · combo 2 chế độ', () => {
    it('per_combo: target = TỔNG số lượng từng combo', async () => {
        const cap = {};
        await makeModel(cap).write({ source: 'auto', meta: { combo_mode: 'per_combo', combos: [{ product: 1, qty: 3 }, { product: 2, qty: 2 }] } });
        assert.equal(cap.w.target, 5);
    });
    it('total: target = combo_total (bỏ qua qty từng combo)', async () => {
        const cap = {};
        await makeModel(cap).write({ source: 'auto', meta: { combo_mode: 'total', combo_total: 100, combos: [{ product: 1 }, { product: 2 }] } });
        assert.equal(cap.w.target, 100);
        assert.equal(cap.w.meta.combo_mode, 'total');
    });
    it('all: target = combo_total, combos về rỗng (không cần danh sách)', async () => {
        const cap = {};
        await makeModel(cap).write({ source: 'auto', meta: { combo_mode: 'all', combo_total: 50 } });
        assert.equal(cap.w.target, 50);
        assert.equal(cap.w.meta.combo_mode, 'all');
        assert.deepEqual(cap.w.meta.combos, []);
    });
    it('all: combo_total ≤ 0 → lỗi', async () => {
        await assert.rejects(() => makeModel().write({ source: 'auto', meta: { combo_mode: 'all', combo_total: 0 } }), /Tổng số lượng/);
    });
    it('mặc định không khai mode → per_combo', async () => {
        const cap = {};
        await makeModel(cap).write({ source: 'auto', meta: { combos: [{ product: 1, qty: 4 }] } });
        assert.equal(cap.w.meta.combo_mode, 'per_combo');
        assert.equal(cap.w.target, 4);
    });
    it('per_combo qty ≤ 0 → lỗi', async () => {
        await assert.rejects(() => makeModel().write({ source: 'auto', meta: { combo_mode: 'per_combo', combos: [{ product: 1, qty: 0 }] } }), /số lượng từng combo/);
    });
    it('total combo_total ≤ 0 → lỗi', async () => {
        await assert.rejects(() => makeModel().write({ source: 'auto', meta: { combo_mode: 'total', combo_total: 0, combos: [{ product: 1 }] } }), /Tổng số lượng/);
    });
    it('combo trùng → lỗi', async () => {
        await assert.rejects(() => makeModel().write({ source: 'auto', meta: { combo_mode: 'total', combo_total: 10, combos: [{ product: 1 }, { product: 1 }] } }), /trùng/);
    });
    it('danh sách combo rỗng → lỗi', async () => {
        await assert.rejects(() => makeModel().write({ source: 'auto', meta: { combo_mode: 'per_combo', combos: [] } }), /ít nhất 1 combo/);
    });
});

describe('kpi.assignment · print_overview/print_results (mẫu in code→Buffer)', () => {
    it('thiếu kỳ → lỗi', async () => {
        await assert.rejects(() => makeModel().print_overview({}), /period/);
        await assert.rejects(() => makeModel().print_results({}), /period/);
    });
});

describe('results.by_saleman · tính LIVE cho KPI auto chưa có số chốt', () => {
    function db({ assignments, defs, rows }) {
        return {
            getModel: (n) => {
                if (n === 'kpi.assignment') return { read: async () => assignments };
                if (n === 'kpi.definition') return { search: async () => defs };
                if (n === 'user') return { first: async () => ({ id: 7, username: 'nv1', party_id: 12 }), search: async () => [{ id: 7, username: 'nv1', party_id: 12 }] };
                return { search: async () => [] };
            },
            pool: { query: async () => ({ rows: rows || [{}] }) },
        };
    }
    it('auto + chưa có actual → actual_value LIVE + live=true + pct đúng', async () => {
        const d = db({
            assignments: [{ id: 1, saleman: 7, saleman_name: 'A', kpi: 10, kpi_name: 'Combo', target: 10, source: 'auto', actual: null, meta: { combos: [{ product: 101, qty: 1 }] } }],
            defs: [{ id: 10, code: 'COMBO_KEY', source: 'auto' }],
            rows: [{ product: 101, qty: 6 }], // COMBO_KEY GROUP BY product → SL bán của combo 101
        });
        const r = await results.by_saleman(d, { period: '2026-06' });
        assert.equal(r.rows[0].actual_value, 6);
        assert.equal(r.rows[0].live, true);
        assert.equal(r.rows[0].missing, false);
        assert.equal(r.rows[0].pct, 60);
    });
    it('auto ĐÃ KHOÁ (hoặc ghi đè) → giữ số chốt, KHÔNG live', async () => {
        const d = db({
            assignments: [{ id: 1, saleman: 7, saleman_name: 'A', kpi: 10, kpi_name: 'Combo', target: 10, source: 'auto', actual: { value: 8, locked: true } }],
            defs: [{ id: 10, code: 'COMBO_KEY', source: 'auto' }],
            rows: [{ c: 6 }],
        });
        const r = await results.by_saleman(d, { period: '2026-06' });
        assert.equal(r.rows[0].actual_value, 8);
        assert.equal(r.rows[0].live, false);
    });
    it('REALTIME: auto đã chốt nhưng CHƯA khoá → vẫn tính live (không giữ số cũ)', async () => {
        const d = db({
            assignments: [{ id: 1, saleman: 7, saleman_name: 'A', kpi: 10, kpi_name: 'Combo', target: 10, source: 'auto', actual: { value: 8 }, meta: { combos: [{ product: 101, qty: 1 }] } }],
            defs: [{ id: 10, code: 'COMBO_KEY', source: 'auto' }],
            rows: [{ product: 101, qty: 6 }],
        });
        const r = await results.by_saleman(d, { period: '2026-06' });
        assert.equal(r.rows[0].actual_value, 6); // live ghi đè số chốt 8
        assert.equal(r.rows[0].live, true);
    });
    it('lọc chủ hàng → chỉ bản gán đúng owner; bản "Tất cả" (owner null) bị loại', async () => {
        const d = db({
            assignments: [
                { id: 1, saleman: 7, saleman_name: 'A', owner: 7, owner_name: 'CH A', kpi: 5, kpi_name: 'KPI thường', target: 10, source: 'manual', actual: { value: 5 } },
                { id: 2, saleman: 7, saleman_name: 'A', owner: 9, owner_name: 'CH B', kpi: 5, kpi_name: 'KPI thường', target: 10, source: 'manual', actual: { value: 3 } },
                { id: 3, saleman: 7, saleman_name: 'A', owner: null, kpi: 5, kpi_name: 'KPI thường', target: 10, source: 'manual', actual: { value: 1 } },
            ],
            defs: [{ id: 5, code: 'MANUAL_X', source: 'manual' }],
        });
        const r = await results.by_saleman(d, { period: '2026-06', owner: 7 });
        assert.equal(r.rows.length, 1);
        assert.equal(r.rows[0].owner, 7);
        assert.equal(r.rows[0].owner_name, 'CH A');
    });
    it('saleman_scorecard (App Đi tuyến): items kèm code + target/actual/pct của 1 sale', async () => {
        const d = db({
            assignments: [
                { id: 1, saleman: 7, saleman_name: 'Lanh', kpi: 10, kpi_name: 'KH mua lại', kpi_unit: 'khách', target: 130, source: 'manual', actual: { value: 90 } },
                { id: 2, saleman: 7, saleman_name: 'Lanh', kpi: 11, kpi_name: 'Combo', kpi_unit: 'combo', target: 25, source: 'manual', actual: { value: 20 } },
            ],
            defs: [{ id: 10, code: 'CUST_REPEAT', object: 'member' }, { id: 11, code: 'COMBO_KEY', object: 'combo' }],
        });
        const r = await results.saleman_scorecard(d, { period: '2026-06', saleman: 7 });
        assert.equal(r.saleman, 7);
        assert.equal(r.saleman_name, 'Lanh');
        assert.equal(r.items.length, 2);
        const k1 = r.items.find((x) => x.code === 'CUST_REPEAT');
        assert.equal(k1.kpi, 'KH mua lại');
        assert.equal(k1.target, 130);
        assert.equal(k1.actual, 90);
        assert.equal(k1.pct, 69.2);
    });
    it('saleman_scorecard thiếu period/saleman → lỗi', async () => {
        await assert.rejects(() => results.saleman_scorecard(db({ assignments: [], defs: [] }), { saleman: 7 }), /period/);
        await assert.rejects(() => results.saleman_scorecard(db({ assignments: [], defs: [] }), { period: '2026-06' }), /nhân viên/);
    });
    it('owner rỗng (Tất cả) → giữ mọi dòng; echo from/to trong kết quả', async () => {
        const d = db({
            assignments: [{ id: 1, saleman: 7, saleman_name: 'A', owner: null, kpi: 5, kpi_name: 'X', target: 10, source: 'manual', actual: { value: 2 } }],
            defs: [{ id: 5, code: 'MANUAL_X', source: 'manual' }],
        });
        const r = await results.by_saleman(d, { period: '2026-06', from: '2026-06-01', to: '2026-06-15' });
        assert.equal(r.rows.length, 1);
        assert.equal(r.from, '2026-06-01');
        assert.equal(r.to, '2026-06-15');
    });
});
