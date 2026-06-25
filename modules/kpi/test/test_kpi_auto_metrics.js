const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { METRICS, compute, REFERENCES, reference, period_range } = require('../lib/auto_metrics');
const results = require('../lib/results');

const START = new Date('2026-05-01T00:00:00Z');
const END = new Date('2026-05-31T23:59:59Z');

/** db tối giản: pool.query trả rows cố định + ghi lại query đã gọi. */
function queryDb(rows, captured) {
    return {
        pool: {
            query: async (q) => {
                if (captured) captured.push(q);
                return { rows: rows || [{}] };
            },
        },
    };
}

describe('auto_metrics · period_range', () => {
    it('YYYY-MM → đầu/cuối tháng', () => {
        const { start, end } = period_range('2026-05');
        assert.equal(start.getMonth(), 4); // tháng 5 (0-based)
        assert.ok(end.getTime() > start.getTime());
    });
});

describe('auto_metrics · CUST_REPEAT', () => {
    it('thiếu cả username & party_id → 0, không truy vấn', async () => {
        const cap = [];
        const r = await METRICS.CUST_REPEAT(queryDb([{ c: 9 }], cap), { username: null, party_id: null, start: START, end: END });
        assert.equal(r, 0);
        assert.equal(cap.length, 0);
    });
    it('có NVKD → gắn theo created_by OR support, values [username,party_id,start,end]', async () => {
        const cap = [];
        const r = await METRICS.CUST_REPEAT(queryDb([{ c: 7 }], cap), { username: 'nv1', party_id: 12, start: START, end: END });
        assert.equal(r, 7);
        assert.deepEqual(cap[0].values, ['nv1', 12, START, END]);
        assert.match(cap[0].text, /o\.created_by = \$1 OR o\.support = \$2/);
        assert.match(cap[0].text, /COUNT\(DISTINCT o\.customer\)/);
        // đơn trong kỳ + đơn trước kỳ đều phải đã thanh toán
        assert.match(cap[0].text, /o\.payment_status = 80/);
        assert.match(cap[0].text, /p\.payment_status = 80/);
    });
});

describe('auto_metrics · COMBO_KEY', () => {
    it('không có combo cấu hình → 0, không truy vấn', async () => {
        const cap = [];
        const r = await METRICS.COMBO_KEY(queryDb([{ c: 5 }], cap), { username: 'nv1', party_id: 12, assignment: { meta: {} }, start: START, end: END });
        assert.equal(r, 0);
        assert.equal(cap.length, 0);
    });
    it('có combo → mảng id qua $5, values [username,party_id,start,end,ids]', async () => {
        const cap = [];
        const ctx = { username: 'nv1', party_id: 12, assignment: { meta: { combos: [{ product: 101, qty: 3 }, { product: 202, qty: 2 }] } }, start: START, end: END };
        const r = await METRICS.COMBO_KEY(queryDb([{ c: 40 }], cap), ctx);
        assert.equal(r, 40);
        assert.deepEqual(cap[0].values, ['nv1', 12, START, END, [101, 202]]);
        assert.match(cap[0].text, /ANY\(\$5::int\[\]\)/);
        assert.match(cap[0].text, /o\.created_by = \$1 OR o\.support = \$2/);
    });
});

describe('auto_metrics · REVENUE_COLLECTED', () => {
    it('không cấu hình loại hàng → {value:0, lines:[]}', async () => {
        const cap = [];
        const r = await METRICS.REVENUE_COLLECTED(queryDb([{}], cap), { username: 'nv1', party_id: 12, assignment: { meta: {} }, start: START, end: END });
        assert.deepEqual(r, { value: 0, lines: [] });
        assert.equal(cap.length, 0);
    });
    it('JOIN sale_order lọc created_by/support; map thực thu + % từng loại + value tổng', async () => {
        const cap = [];
        const ctx = {
            username: 'nv1', party_id: 12,
            assignment: { meta: { revenue_lines: [{ key: 'combo', target: 2000 }, { key: 'oem', target: 100 }] } },
            start: START, end: END,
        };
        const r = await METRICS.REVENUE_COLLECTED(queryDb([{ combo: 1000, bac_thang: 500, oem: 0, khac: 200 }], cap), ctx);
        assert.equal(r.value, 1000); // chỉ cộng các loại đã chọn: combo 1000 + oem 0
        assert.deepEqual(cap[0].values, ['nv1', 12, START, END]);
        assert.match(cap[0].text, /JOIN sale_order so ON so\.id = v\.sale_order_id/);
        assert.match(cap[0].text, /so\.created_by = \$1 OR so\.support = \$2/);
        assert.deepEqual(r.lines, [
            { key: 'combo', label: 'Combo', target: 2000, actual: 1000, pct: 50 },
            { key: 'oem', label: 'G20', target: 100, actual: 0, pct: 0 },
        ]);
    });
});

describe('auto_metrics · CHANNEL_REVENUE (tham chiếu chỉ tiêu kênh, cả kênh theo owner)', () => {
    function channelDb(ct, rows, cap) {
        return {
            pool: { query: async (q) => { if (cap) cap.push(q); return { rows: rows || [{}] }; } },
            getModel: (name) => {
                assert.equal(name, 'kpi.channel.target');
                return { search: async () => (ct ? [ct] : []) };
            },
        };
    }
    it('không có cfg.channel → {value:0, lines:[]}', async () => {
        const r = await METRICS.CHANNEL_REVENUE({ getModel: () => assert.fail('không nên gọi') }, { assignment: { meta: {} }, start: START, end: END });
        assert.deepEqual(r, { value: 0, lines: [] });
    });
    it('chỉ tiêu kênh không tồn tại → {value:0, lines:[]}', async () => {
        const r = await METRICS.CHANNEL_REVENUE(channelDb(null), { assignment: { meta: { channel: { target_id: 5, ratio: { oem: 20, khac: 80 } } } }, start: START, end: END });
        assert.deepEqual(r, { value: 0, lines: [] });
    });
    it('target loại hàng = amount×tỉ lệ; value = oem+khac; lọc theo owner (KHÔNG support/created_by)', async () => {
        const cap = [];
        const ct = { id: 5, owner: 7, amount: 1000000000 };
        const r = await METRICS.CHANNEL_REVENUE(
            channelDb(ct, [{ oem: 150000000, khac: 700000000 }], cap),
            { assignment: { meta: { channel: { target_id: 5, ratio: { oem: 20, khac: 80 } } } }, start: START, end: END }
        );
        assert.equal(r.value, 850000000);
        assert.deepEqual(r.lines, [
            { key: 'oem', label: 'Hàng G20', target: 200000000, actual: 150000000, pct: 75 },
            { key: 'khac', label: 'Hàng Phân phối', target: 800000000, actual: 700000000, pct: 87.5 },
        ]);
        assert.deepEqual(cap[0].values, [7, START, END]);
        assert.match(cap[0].text, /WHERE owner = \$1/);
        assert.doesNotMatch(cap[0].text, /support|created_by/);
    });
});

describe('auto_metrics · REFERENCES.CUST_NEW_QUALIFIED (số tham chiếu KPI nhập tay)', () => {
    it('thiếu cả username & party_id → {value:0, label}, không truy vấn', async () => {
        const cap = [];
        const r = await REFERENCES.CUST_NEW_QUALIFIED(queryDb([{ c: 4 }], cap), { salemanId: 10, username: null, party_id: null, start: START, end: END });
        assert.deepEqual(r, { value: 0, label: 'Khách hàng mới đã mua combo và thanh toán', input_label: 'Sale đã check-in' });
        assert.equal(cap.length, 0);
    });
    it('đơn combo gắn NVKD theo (support $4 OR created_by $5); values [salemanId,start,end,party_id,username]', async () => {
        const cap = [];
        const r = await REFERENCES.CUST_NEW_QUALIFIED(queryDb([{ c: 6 }], cap), { salemanId: 10, username: 'nv1', party_id: 12, start: START, end: END });
        assert.deepEqual(r, { value: 6, label: 'Khách hàng mới đã mua combo và thanh toán', input_label: 'Sale đã check-in' });
        assert.deepEqual(cap[0].values, [10, START, END, 12, 'nv1']);
        assert.match(cap[0].text, /c\.created_by_saleman = \$1/);
        assert.match(cap[0].text, /o\.support = \$4 OR o\.created_by = \$5/);
        assert.match(cap[0].text, /p\.is_combo = true/);
        assert.match(cap[0].text, /o\.payment_status = 80/);
    });
});

describe('auto_metrics · reference (dispatch)', () => {
    function db({ acc, rows }) {
        return {
            pool: { query: async () => ({ rows: rows || [{ c: 3 }] }) },
            getModel: (name) => {
                assert.equal(name, 'user');
                return { first: async () => acc };
            },
        };
    }
    it('code không có reference → null (không gọi getModel)', async () => {
        const r = await reference({ getModel: () => assert.fail('không nên gọi') }, {
            definition: { code: 'CUST_REPEAT' }, salemanId: 1, start: START, end: END,
        });
        assert.equal(r, null);
    });
    it('không tìm thấy account → {value:0,label:""}', async () => {
        const r = await reference(db({ acc: null }), { definition: { code: 'CUST_NEW_QUALIFIED' }, salemanId: 99, start: START, end: END });
        assert.deepEqual(r, { value: 0, label: '' });
    });
    it('hợp lệ → dispatch đúng hàm reference', async () => {
        const r = await reference(db({ acc: { id: 1, username: 'a', party_id: 12 }, rows: [{ c: 8 }] }), {
            definition: { code: 'CUST_NEW_QUALIFIED' }, salemanId: 1, start: START, end: END,
        });
        assert.equal(r.value, 8);
    });
});

describe('auto_metrics · compute (dispatch)', () => {
    function db({ acc, rows }) {
        return {
            pool: { query: async () => ({ rows: rows || [{ c: 3 }] }) },
            getModel: (name) => {
                assert.equal(name, 'user');
                return { first: async () => acc };
            },
        };
    }
    it('code không có hàm tự động → null (không gọi getModel)', async () => {
        const r = await compute({ getModel: () => assert.fail('không nên gọi') }, {
            definition: { code: 'KHONG_CO' }, salemanId: 1, start: START, end: END,
        });
        assert.equal(r, null);
    });
    it('definition không có code → null', async () => {
        const r = await compute({}, { definition: {}, salemanId: 1, start: START, end: END });
        assert.equal(r, null);
    });
    it('không tìm thấy account → 0', async () => {
        const r = await compute(db({ acc: null }), { definition: { code: 'CUST_REPEAT' }, salemanId: 99, start: START, end: END });
        assert.equal(r, 0);
    });
    it('hợp lệ → dispatch đúng hàm metric (truyền username+party_id)', async () => {
        const r = await compute(db({ acc: { id: 1, username: 'a', party_id: 12 }, rows: [{ c: 5 }] }), {
            definition: { code: 'CUST_REPEAT' }, salemanId: 1, start: START, end: END,
        });
        assert.equal(r, 5);
    });
});

describe('results · compute_period (auto) — bỏ qua khoá/ghi đè, ghi system_compute', () => {
    function makeDb({ assignments, defs, acc, rows, writes }) {
        return {
            pool: { query: async () => ({ rows: rows || [{ c: 7 }] }) },
            getModel(name) {
                if (name === 'kpi.assignment') return { read: async () => assignments };
                if (name === 'kpi.definition') return { search: async () => defs };
                if (name === 'kpi.actual') return { write: async (args, opts) => { writes.push({ args, opts }); } };
                if (name === 'user') return { first: async () => acc };
                throw new Error('model bất ngờ: ' + name);
            },
        };
    }

    it('chỉ tính dòng auto hợp lệ; bỏ qua khoá/ghi đè + KPI không có hàm', async () => {
        const assignments = [
            { id: 1, kpi: 1, saleman: 10, target: 100, source: 'auto', actual: null },                                   // tính
            { id: 2, kpi: 1, saleman: 10, target: 100, source: 'auto', actual: { locked: true } },                        // khoá → skip
            { id: 3, kpi: 1, saleman: 10, target: 100, source: 'auto', actual: { source_type: 'override' } },             // ghi đè → skip
            { id: 4, kpi: 1, saleman: 10, target: 100, source: 'manual', actual: null },                                  // manual → bỏ
            { id: 5, kpi: 9, saleman: 10, target: 100, source: 'auto', actual: null },                                    // không có hàm → skipped
        ];
        const defs = [{ id: 1, code: 'CUST_REPEAT' }, { id: 9, code: 'KHONG_CO_HAM' }];
        const writes = [];
        const db = makeDb({ assignments, defs, acc: { id: 10, username: 'nv', party_id: 12 }, rows: [{ c: 7 }], writes });

        const r = await results.compute_period(db, { period: '2026-05', user: { id: 1 } });
        assert.deepEqual(r, { total: 5, computed: 1, skipped: 1, skipped_override: 2 });

        // chỉ ghi 1 dòng (id=1), source_type=auto, value=7, kèm system_compute:true
        assert.equal(writes.length, 1);
        assert.equal(writes[0].args.assignment, 1);
        assert.equal(writes[0].args.value, 7);
        assert.equal(writes[0].args.source_type, 'auto');
        assert.equal(writes[0].opts.system_compute, true);
    });
});
