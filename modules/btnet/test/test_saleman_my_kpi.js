const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const moment = require('moment');

const BtnetSaleman = require('../models/bt.saleman');
const kpiResults = require('../../kpi/lib/results');
const rtauth = require('../../route/auth');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeSaleman(userId) {
    const m = new BtnetSaleman({ pool: {}, app: { logger }, getModel: () => { throw new Error('không được chạm model — phải qua saleman_scorecard'); } });
    m.context = { user: { id: userId || 7, username: 'sale7' } };
    return m;
}
// stub saleman_scorecard (my_kpi gọi qua module object → patch export ăn ngay)
const realScorecard = kpiResults.saleman_scorecard;
let calls;
function stubScorecard(fn) {
    calls = [];
    kpiResults.saleman_scorecard = async (db, params) => { calls.push(params); return fn(params); };
}
const SAMPLE = (saleman) => ({
    period: '2026-07', saleman, saleman_name: 'Hoàng Thị Lanh', role: 'NVKD',
    items: [
        { code: 'REVENUE_COLLECTED', kpi: 1, kpi_name: 'Doanh số', unit: 'VNĐ', target: 100, actual: 40, revenue: 45, pct: 40, missing: false, source: 'auto', live: true, owner: null, owner_name: null, lines: null },
        { code: 'COMBO_KEY', kpi: 2, unit: 'combo', target: 10, actual: null, pct: null, missing: true, source: 'auto', live: false, lines: null },
    ],
});

describe('44A · bt.saleman.my_kpi — phơi module KPI thật cho App (chỉ đọc)', () => {
    beforeEach(() => { kpiResults.saleman_scorecard = realScorecard; });

    it('trả items từ saleman_scorecard + computed_at + nhãn cách tính (basis)', async () => {
        stubScorecard((p) => SAMPLE(p.saleman));
        const m = makeSaleman(7);
        const r = await m.my_kpi({ period: '2026-07' });
        assert.equal(r.items.length, 2);
        assert.equal(r.items[0].code, 'REVENUE_COLLECTED');
        assert.equal(r.items[0].target, 100);
        assert.equal(r.items[0].basis, 'collected'); // sale hiểu vì sao chốt đơn mà số chưa nhảy
        assert.match(r.items[0].basis_label, /tiền ĐÃ THU/);
        assert.equal(r.items[1].missing, true);      // 1 KPI lỗi/chưa có số KHÔNG làm mất KPI khác
        assert.ok(!Number.isNaN(Date.parse(r.computed_at)));
        assert.equal(m.permissions().my_kpi, rtauth.MOBILE);
    });

    it('🔺 GUARD: App truyền saleman người khác → BỎ QUA, luôn dùng this.user.id', async () => {
        stubScorecard((p) => SAMPLE(p.saleman));
        const m = makeSaleman(7);
        await m.my_kpi({ period: '2026-06', saleman: 999 });
        assert.equal(calls[0].saleman, 7); // không phải 999
    });

    it('chưa được gán KPI → items [] + message thân thiện, KHÔNG ném lỗi', async () => {
        stubScorecard((p) => ({ period: p.period, saleman: p.saleman, saleman_name: '', role: null, items: [] }));
        const m = makeSaleman(11);
        const r = await m.my_kpi({ period: '2026-05' });
        assert.deepEqual(r.items, []);
        assert.match(r.message, /chưa được gán KPI/);
    });

    it('period mặc định = tháng hiện tại (giờ VN); sai định dạng / kỳ tương lai → chặn', async () => {
        stubScorecard((p) => SAMPLE(p.saleman));
        const m = makeSaleman(12);
        await m.my_kpi({});
        assert.equal(calls[0].period, moment().format('YYYY-MM'));
        await assert.rejects(() => m.my_kpi({ period: '07-2026' }), /định dạng YYYY-MM/);
        await assert.rejects(() => m.my_kpi({ period: '2026-13' }), /định dạng YYYY-MM/);
        const future = moment().add(1, 'month').format('YYYY-MM');
        await assert.rejects(() => m.my_kpi({ period: future }), /kỳ tương lai/);
    });

    it('cache 90s theo (saleman, period): gọi 2 lần → tính 1 lần; refresh:true → tính lại; khác sale không dính nhau', async () => {
        stubScorecard((p) => SAMPLE(p.saleman));
        const a = makeSaleman(21);
        await a.my_kpi({ period: '2026-04' });
        await a.my_kpi({ period: '2026-04' });
        assert.equal(calls.length, 1); // lần 2 ăn cache
        await a.my_kpi({ period: '2026-04', refresh: true });
        assert.equal(calls.length, 2); // refresh bỏ cache
        const b = makeSaleman(22);
        await b.my_kpi({ period: '2026-04' });
        assert.equal(calls.length, 3); // sale khác → khoá cache khác
    });
});

/* ===================== Resilience mức lib: 1 KPI auto lỗi SQL → missing, KPI khác vẫn trả ===================== */

describe('44A · results.by_saleman — 1 KPI lỗi nguồn KHÔNG làm sập cả bảng', () => {
    it('KPI auto ném lỗi SQL → missing:true; KPI manual cùng kỳ vẫn có số', async () => {
        kpiResults.saleman_scorecard = realScorecard; // describe trước có stub — trả về hàm thật
        const models = {
            'kpi.assignment': { read: async () => [
                { id: 1, saleman: 7, saleman_name: 'Lanh', kpi: 100, kpi_name: 'Doanh số', kpi_unit: 'VNĐ', period: '2026-07', target: 100, actual: null, source: null, meta: { revenue_lines: [{ key: 'combo', label: 'Combo', target: 50 }] } },
                { id: 2, saleman: 7, saleman_name: 'Lanh', kpi: 200, kpi_name: 'KPI tay', kpi_unit: 'lần', period: '2026-07', target: 10, actual: { value: 5 }, source: 'manual' },
            ] },
            'kpi.definition': { search: async () => [
                { id: 100, code: 'REVENUE_COLLECTED', unit: 'VNĐ', source: 'auto' },
                { id: 200, code: null, unit: 'lần', source: 'manual' },
            ] },
            'kpi.saleman.role': { search: async () => [] },
            'res.setting': { readStr: async () => null },
            // build_sale_context cần resolve user — có user thì mới đi tới SQL (nơi ta ép lỗi)
            'user': { first: async () => ({ id: 7, username: 'sale7', party_id: 70 }), search: async () => [{ id: 7, username: 'sale7', party_id: 70 }] },
        };
        const db = {
            pool: { query: async () => { throw new Error('vw_bt_collection_detail không tồn tại'); } },
            app: { logger, getContext: () => ({}) },
            getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; },
        };
        const r = await kpiResults.saleman_scorecard(db, { period: '2026-07', saleman: 7 });
        assert.equal(r.items.length, 2); // KHÔNG sập cả bảng
        const auto = r.items.find((i) => i.code === 'REVENUE_COLLECTED');
        assert.equal(auto.missing, true); // KPI lỗi → chưa có số
        const manual = r.items.find((i) => i.kpi === 'KPI tay' || i.code === null);
        assert.equal(manual.actual, 5);   // KPI khác vẫn bình thường
    });
});
