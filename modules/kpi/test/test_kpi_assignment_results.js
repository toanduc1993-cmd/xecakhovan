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

describe('kpi.assignment · print_overview/print_results (mẫu in → DỮ LIỆU đổ vào file mẫu)', () => {
    it('thiếu kỳ → lỗi', async () => {
        await assert.rejects(() => makeModel().print_overview({}), /period/);
        await assert.rejects(() => makeModel().print_results({}), /period/);
    });
    it('bản dự phòng dựng bằng code vẫn còn (đường lùi) và cũng đòi kỳ', async () => {
        await assert.rejects(() => makeModel().print_overview_code({}), /period/);
        await assert.rejects(() => makeModel().print_results_code({}), /period/);
    });
});

describe('results.by_saleman · số tính sẵn mặc định, LIVE khi refresh/from-to (đổi 2026-08-13)', () => {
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
    it('MẶC ĐỊNH đọc số tính sẵn (job 2h sáng ghi kpi_actual) — KHÔNG tính live, kèm computed_at', async () => {
        const at = new Date('2026-06-10T02:00:00Z');
        const d = db({
            assignments: [{ id: 1, saleman: 7, saleman_name: 'A', kpi: 10, kpi_name: 'Combo', target: 10, source: 'auto', actual: { value: 8, computed_at: at }, meta: { combos: [{ product: 101, qty: 1 }] } }],
            defs: [{ id: 10, code: 'COMBO_KEY', source: 'auto' }],
            rows: [{ product: 101, qty: 6 }],
        });
        const r = await results.by_saleman(d, { period: '2026-06' });
        assert.equal(r.live, false);
        assert.equal(r.rows[0].actual_value, 8); // số tính sẵn, không bị live 6 đè
        assert.equal(r.rows[0].live, false);
        assert.equal(r.rows[0].computed_at, at);
    });
    it('refresh (nút Làm mới) → tính LIVE + live=true + pct đúng, chưa có actual vẫn ra số', async () => {
        const d = db({
            assignments: [{ id: 1, saleman: 7, saleman_name: 'A', kpi: 10, kpi_name: 'Combo', target: 10, source: 'auto', actual: null, meta: { combos: [{ product: 101, qty: 1 }] } }],
            defs: [{ id: 10, code: 'COMBO_KEY', source: 'auto' }],
            rows: [{ product: 101, qty: 6 }], // COMBO_KEY GROUP BY product → SL bán của combo 101
        });
        const r = await results.by_saleman(d, { period: '2026-06', refresh: true });
        assert.equal(r.live, true);
        assert.equal(r.rows[0].actual_value, 6);
        assert.equal(r.rows[0].live, true);
        assert.equal(r.rows[0].missing, false);
        assert.equal(r.rows[0].pct, 60);
    });
    it('auto ĐÃ KHOÁ (hoặc ghi đè) → giữ số chốt kể cả khi refresh (kỳ khoá = bất biến)', async () => {
        const d = db({
            assignments: [{ id: 1, saleman: 7, saleman_name: 'A', kpi: 10, kpi_name: 'Combo', target: 10, source: 'auto', actual: { value: 8, locked: true } }],
            defs: [{ id: 10, code: 'COMBO_KEY', source: 'auto' }],
            rows: [{ c: 6 }],
        });
        const r = await results.by_saleman(d, { period: '2026-06', refresh: true });
        assert.equal(r.rows[0].actual_value, 8);
        assert.equal(r.rows[0].live, false);
        assert.equal(r.rows[0].locked, true);
    });
    it('cửa sổ Từ/Đến ngày tuỳ chỉnh → tính LIVE (số lưu sẵn là số trọn kỳ, không cắt được)', async () => {
        const d = db({
            assignments: [{ id: 1, saleman: 7, saleman_name: 'A', kpi: 10, kpi_name: 'Combo', target: 10, source: 'auto', actual: { value: 8 }, meta: { combos: [{ product: 101, qty: 1 }] } }],
            defs: [{ id: 10, code: 'COMBO_KEY', source: 'auto' }],
            rows: [{ product: 101, qty: 6 }],
        });
        const r = await results.by_saleman(d, { period: '2026-06', from: '2026-06-01', to: '2026-06-15' });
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
    it('saleman_scorecard (App Đi tuyến): items kèm code + target/actual/pct + computed_at MỚI NHẤT', async () => {
        const t1 = new Date('2026-06-10T02:00:00Z');
        const t2 = new Date('2026-06-11T02:00:00Z');
        const d = db({
            assignments: [
                { id: 1, saleman: 7, saleman_name: 'Lanh', kpi: 10, kpi_name: 'KH mua lại', kpi_unit: 'khách', target: 130, source: 'manual', actual: { value: 90, computed_at: t1 } },
                { id: 2, saleman: 7, saleman_name: 'Lanh', kpi: 11, kpi_name: 'Combo', kpi_unit: 'combo', target: 25, source: 'manual', actual: { value: 20, computed_at: t2 } },
            ],
            defs: [{ id: 10, code: 'CUST_REPEAT', object: 'member' }, { id: 11, code: 'COMBO_KEY', object: 'combo' }],
        });
        const r = await results.saleman_scorecard(d, { period: '2026-06', saleman: 7 });
        assert.equal(r.saleman, 7);
        assert.equal(r.saleman_name, 'Lanh');
        assert.equal(r.live, false); // mặc định đọc số tính sẵn
        assert.equal(r.computed_at, t2); // mốc tính mới nhất trong các dòng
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

// ── Dòng NHẬP TAY trong KPI kết hợp tay + máy (vd VNPOST của "Chỉ tiêu toàn kênh (GĐ)").
// Số nằm ở kpi_assignment.meta nên phải đọc–sửa–ghi ở server; client chỉ gửi (assignment,key,value).
function manualDb(state) {
    const models = {
        'kpi.assignment': {
            first: async () => state.assignment,
            write: async (args) => { state.written = args; return args; },
        },
        'kpi.definition': { first: async () => state.definition },
        'kpi.actual': { first: async () => state.actual || null },
    };
    return { getModel: (name) => models[name] };
}

function gdState(over) {
    return Object.assign({
        assignment: {
            id: 9, kpi: 40, period: '2026-07', source: 'auto',
            meta: { gd: { categories: [3, 4], targets: { cat: 100, rest: 200, vnpost: 50 }, vnpost_actual: null } },
        },
        definition: { id: 40, code: 'GD_CHANNEL_REVENUE', source: 'auto' },
        actual: null,
    }, over || {});
}

describe('results.set_manual_line · dòng nhập tay trong KPI auto', () => {
    it('ghi số vào đúng ô meta, GIỮ nguyên cấu hình khác', async () => {
        const st = gdState();
        const r = await results.set_manual_line(manualDb(st), { assignment: 9, key: 'vnpost', value: 902072029 });
        assert.equal(r.value, 902072029);
        assert.equal(st.written.meta.gd.vnpost_actual, 902072029);
        assert.deepEqual(st.written.meta.gd.categories, [3, 4]);
        assert.equal(st.written.meta.gd.targets.vnpost, 50);
    });
    it('giữ nguyên nguồn "auto" (không biến bản gán thành nhập tay)', async () => {
        const st = gdState();
        await results.set_manual_line(manualDb(st), { assignment: 9, key: 'vnpost', value: 1 });
        assert.equal(st.written.source, 'auto');
        assert.equal(st.written.period, '2026-07');
    });
    it('xoá trắng ô → null (chưa nhập), không phải 0', async () => {
        const st = gdState();
        await results.set_manual_line(manualDb(st), { assignment: 9, key: 'vnpost', value: '' });
        assert.equal(st.written.meta.gd.vnpost_actual, null);
    });
    it('KPI không có dòng nhập tay → lỗi', async () => {
        const st = gdState({ definition: { id: 40, code: 'CUST_REPEAT', source: 'auto' } });
        await assert.rejects(() => results.set_manual_line(manualDb(st), { assignment: 9, key: 'vnpost', value: 1 }), /không có dòng nhập tay/);
    });
    it('sai key → lỗi', async () => {
        const st = gdState();
        await assert.rejects(() => results.set_manual_line(manualDb(st), { assignment: 9, key: 'abc', value: 1 }), /không có dòng nhập tay/);
    });
    it('kỳ đã khoá → chặn như thực đạt thường', async () => {
        const st = gdState({ actual: { assignment: 9, locked: true } });
        await assert.rejects(() => results.set_manual_line(manualDb(st), { assignment: 9, key: 'vnpost', value: 1 }), /đã khoá/);
    });
    it('bản gán không tồn tại / thiếu assignment → lỗi', async () => {
        await assert.rejects(() => results.set_manual_line(manualDb(gdState()), { key: 'vnpost', value: 1 }), /Thiếu phân công/);
        const st = gdState({ assignment: null });
        await assert.rejects(() => results.set_manual_line(manualDb(st), { assignment: 9, key: 'vnpost', value: 1 }), /không tồn tại/);
    });
    it('giá trị không phải số → lỗi', async () => {
        const st = gdState();
        await assert.rejects(() => results.set_manual_line(manualDb(st), { assignment: 9, key: 'vnpost', value: 'abc' }), /không hợp lệ/);
    });
});

// ── Xuất danh sách KHÁCH ĐẠT (Actions → "Xuất DS khách đạt KPI") — dùng chung member_details
// với nút "Xem chi tiết" nên số dòng phải khớp số đếm; KPI không phải loại đếm bị bỏ qua.
describe('results.members_export · xuất DS khách đạt các KPI đếm thành viên', () => {
    function exportDb({ assignments, defs, memberRows }) {
        return {
            getModel: (n) => {
                if (n === 'kpi.assignment') return { read: async () => assignments };
                if (n === 'kpi.definition') return { search: async () => defs };
                if (n === 'user') return { first: async () => ({ id: 7, username: 'nv1', party_id: 12 }), search: async () => [{ id: 7, username: 'nv1', party_id: 12 }] };
                if (n === 'res.setting') return { readStr: async () => '' };
                return { search: async () => [] };
            },
            pool: { query: async (q) => ({ rows: /wh_customer/.test(q.text) ? (memberRows || []) : [{}] }) },
        };
    }
    it('mỗi khách một dòng kèm NVKD/KPI; limit xuất file 10000 (không cắt 200); KPI thường bị bỏ qua', async () => {
        const d = exportDb({
            assignments: [
                { id: 1, saleman: 7, saleman_name: 'Hòa', kpi: 10, kpi_name: 'Thành viên mua lại (Nhóm 3)', kpi_unit: 'khách hàng', target: 15, source: 'auto', actual: null },
                { id: 2, saleman: 7, saleman_name: 'Hòa', kpi: 11, kpi_name: 'Doanh số', target: 5, source: 'auto', actual: null }, // không phải KPI đếm → bỏ qua
            ],
            defs: [{ id: 10, code: 'NHOM3_CUST_REPEAT', source: 'auto' }, { id: 11, code: 'REVENUE_PAIR1', source: 'auto' }],
            memberRows: [{ id: 5, code: 'VNP2', name: 'huhu', total: 1 }],
        });
        const rows = await results.members_export(d, { period: '2026-08' });
        assert.equal(rows.length, 1);
        assert.equal(rows[0].saleman_name, 'Hòa');
        assert.equal(rows[0].kpi_name, 'Thành viên mua lại (Nhóm 3)');
        assert.equal(rows[0].member_code, 'VNP2');
        assert.equal(rows[0].member_name, 'huhu');
        assert.equal(rows[0].total, 1);
    });
    it('limit truyền xuống SQL: xuất file dùng LIMIT 10000 thay vì 200', async () => {
        const cap = [];
        const d = exportDb({
            assignments: [{ id: 1, saleman: 7, saleman_name: 'Hòa', kpi: 10, kpi_name: 'KH mua lại', target: 15, source: 'auto', actual: null }],
            defs: [{ id: 10, code: 'CUST_REPEAT', source: 'auto' }],
            memberRows: [],
        });
        const q0 = d.pool.query;
        d.pool.query = async (q) => { cap.push(q); return q0(q); };
        await results.members_export(d, { period: '2026-08' });
        const detailSql = cap.find((q) => /wh_customer/.test(q.text));
        assert.match(detailSql.text, /LIMIT 10000/);
    });
    it('lọc chủ hàng: chỉ xuất bản gán đúng owner', async () => {
        const d = exportDb({
            assignments: [
                { id: 1, saleman: 7, saleman_name: 'Hòa', owner: 3, owner_name: 'BTNET', kpi: 10, kpi_name: 'KH mua lại', target: 15, source: 'auto', actual: null },
                { id: 2, saleman: 7, saleman_name: 'Hòa', owner: 9, owner_name: 'Khác', kpi: 10, kpi_name: 'KH mua lại', target: 15, source: 'auto', actual: null },
            ],
            defs: [{ id: 10, code: 'CUST_REPEAT', source: 'auto' }],
            memberRows: [{ id: 5, code: 'KH1', name: 'A', total: 1 }],
        });
        const rows = await results.members_export(d, { period: '2026-08', owner: 3 });
        assert.equal(rows.length, 1);
        assert.equal(rows[0].owner_name, 'BTNET');
    });
});
