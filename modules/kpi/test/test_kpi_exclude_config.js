/**
 * Đợt "loại trừ mã SP theo kỳ" (2026-08): config JSON theo kỳ + áp được cả THỰC THU.
 * - settings: parse (JSON mới / chuỗi cũ), resolve theo kỳ (bản riêng THAY THẾ mặc định),
 *   phạm vi KPI (kpis null = tất cả).
 * - metrics: mệnh đề loại trừ đúng vế — thực thu chỉ khi excludeCollected; các KPI 4 rổ /
 *   Doanh số kênh GĐ đổi nguồn sang view mức SP CHỈ khi bật loại trừ thực thu (dual-source).
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const settings = require('../lib/settings');
const { METRICS } = require('../lib/auto_metrics');

const START = new Date('2026-07-01T00:00:00Z');
const END = new Date('2026-07-31T23:59:59Z');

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

describe('settings · parse_exclude_config (JSON mới + chuỗi cũ)', () => {
    it('chuỗi trơn cũ → chỉ Doanh số sau CK, mọi KPI (đúng hành vi trước nâng cấp)', () => {
        const c = settings.parse_exclude_config('0102003, ABC');
        assert.deepEqual(c.codes, ['0102003', 'ABC']);
        assert.equal(c.revenue, true);
        assert.equal(c.collected, false);
        assert.equal(c.kpis, null);
    });
    it('JSON đủ trường → giữ nguyên cờ + danh sách KPI', () => {
        const c = settings.parse_exclude_config('{"codes":"A B","revenue":false,"collected":true,"kpis":["REVENUE_PAIR1"]}');
        assert.deepEqual(c.codes, ['A', 'B']);
        assert.equal(c.revenue, false);
        assert.equal(c.collected, true);
        assert.deepEqual(c.kpis, ['REVENUE_PAIR1']);
    });
    it('JSON hỏng → rơi về cách hiểu chuỗi trơn, không ném lỗi', () => {
        const c = settings.parse_exclude_config('{codes:hong}');
        assert.deepEqual(c.codes, ['{codes:hong}']);
        assert.equal(c.collected, false);
    });
    it('rỗng → null (chưa cấu hình)', () => {
        assert.equal(settings.parse_exclude_config(''), null);
        assert.equal(settings.parse_exclude_config('  '), null);
        assert.equal(settings.parse_exclude_config(null), null);
    });
});

describe('settings · read_exclude_config (bản kỳ THAY THẾ mặc định)', () => {
    function dbWith(map) {
        return { getModel: () => ({ readStr: async (k) => (k in map ? map[k] : null) }) };
    }
    it('kỳ có bản riêng → dùng nguyên bản riêng, KHÔNG trộn mặc định', async () => {
        const db = dbWith({
            'kpi.revenue.exclude_codes': 'MACHUNG',
            'kpi.revenue.exclude_codes.2026-08': '{"codes":"RIENG","collected":true}',
        });
        const c = await settings.read_exclude_config(db, '2026-08');
        assert.deepEqual(c.codes, ['RIENG']);
        assert.equal(c.collected, true);
        assert.equal(c.source, 'period');
    });
    it('kỳ không có bản riêng → rơi về mặc định chung', async () => {
        const db = dbWith({ 'kpi.revenue.exclude_codes': 'MACHUNG' });
        const c = await settings.read_exclude_config(db, '2026-08');
        assert.deepEqual(c.codes, ['MACHUNG']);
        assert.equal(c.source, 'default');
    });
    it('không cấu hình gì / setting lỗi → không loại trừ', async () => {
        const c1 = await settings.read_exclude_config(dbWith({}), '2026-08');
        assert.deepEqual(c1.codes, []);
        assert.equal(c1.source, 'none');
        const c2 = await settings.read_exclude_config({ getModel: () => { throw new Error('x'); } }, '2026-08');
        assert.deepEqual(c2.codes, []);
    });
    it('exclude_applies_to: kpis null = mọi KPI, có danh sách = đúng KPI đó', () => {
        assert.equal(settings.exclude_applies_to({ kpis: null }, 'BAT_KY'), true);
        assert.equal(settings.exclude_applies_to({ kpis: ['A'] }, 'A'), true);
        assert.equal(settings.exclude_applies_to({ kpis: ['A'] }, 'B'), false);
        assert.equal(settings.exclude_applies_to(null, 'A'), false);
    });
});

const BASE_CTX = { username: 'nv1', party_id: 12, start: START, end: END };

describe('metrics · loại trừ THỰC THU (excludeCollected)', () => {
    it('REVENUE_PAIR1: không bật → SQL không có mệnh đề loại trừ', async () => {
        const cap = [];
        await METRICS.REVENUE_PAIR1(queryDb([{}], cap), Object.assign({
            assignment: { meta: { revenue_lines: [{ key: 'combo', target: 10 }] } },
        }, BASE_CTX));
        assert.ok(!/product_code, ''\) = ANY/.test(cap[0].text));
    });
    it('REVENUE_PAIR1: bật → vế thực thu loại theo v.product_code', async () => {
        const cap = [];
        await METRICS.REVENUE_PAIR1(queryDb([{}], cap), Object.assign({
            assignment: { meta: { revenue_lines: [{ key: 'combo', target: 10 }] } },
            excludeCollected: ['0102003'],
        }, BASE_CTX));
        assert.match(cap[0].text, /NOT \(COALESCE\(v\.product_code, ''\) = ANY/);
        assert.deepEqual(cap[0].values[cap[0].values.length - 1], ['0102003']);
    });
    it('RUOU_NUOC_REVENUE (theo danh mục): bật → cả vế thực thu (v.) lẫn vế doanh số (g.) đều loại', async () => {
        const cap = [];
        await METRICS.RUOU_NUOC_REVENUE(queryDb([{ thu: 0, dt: 0 }], cap), Object.assign({
            assignment: { meta: { categories: [3] } },
            excludeCodes: ['0102003'], excludeCollected: ['0102003'],
        }, BASE_CTX));
        const thuSql = cap[0].text;
        const dtSql = cap[1].text;
        assert.match(thuSql, /vw_bt_collection_product/);
        assert.match(thuSql, /NOT \(COALESCE\(v\.product_code, ''\) = ANY/);
        // vá lỗ hổng cũ: dt_by_categories giờ cũng áp loại trừ vế Doanh số sau CK
        assert.match(dtSql, /vw_sale_report_combo/);
        assert.match(dtSql, /NOT \(COALESCE\(g\.product_code, ''\) = ANY/);
    });
    it('RUOU_NUOC_REVENUE: chỉ bật vế doanh số (hành vi cũ) → thực thu KHÔNG bị loại', async () => {
        const cap = [];
        await METRICS.RUOU_NUOC_REVENUE(queryDb([{ thu: 0, dt: 0 }], cap), Object.assign({
            assignment: { meta: { categories: [3] } },
            excludeCodes: ['0102003'],
        }, BASE_CTX));
        assert.ok(!/COALESCE\(v\.product_code/.test(cap[0].text), 'vế thực thu phải giữ nguyên');
        assert.match(cap[1].text, /COALESCE\(g\.product_code/);
    });
});

describe('metrics · dual-source 4 rổ + Doanh số kênh GĐ (đổi nguồn CHỈ khi bật loại trừ thực thu)', () => {
    const RC_CTX = { assignment: { meta: { revenue_lines: [{ key: 'combo', target: 10 }] } } };
    it('REVENUE_COLLECTED không bật → giữ view MỨC PHIẾU (số đang chạy không xê dịch)', async () => {
        const cap = [];
        await METRICS.REVENUE_COLLECTED(queryDb([{}], cap), Object.assign({}, RC_CTX, BASE_CTX));
        assert.match(cap[0].text, /vw_bt_collection_detail/);
        assert.match(cap[0].text, /thu_combo/);
    });
    it('REVENUE_COLLECTED bật → chuyển view MỨC SP, map cột c1/c2 + mệnh đề loại trừ', async () => {
        const cap = [];
        await METRICS.REVENUE_COLLECTED(queryDb([{}], cap), Object.assign({ excludeCollected: ['X'] }, RC_CTX, BASE_CTX));
        assert.match(cap[0].text, /vw_bt_collection_product/);
        assert.match(cap[0].text, /thu_c1_combo/);
        assert.match(cap[0].text, /thu_c2_g20/);
        assert.match(cap[0].text, /NOT \(COALESCE\(v\.product_code, ''\) = ANY/);
    });
    it('CHANNEL_REVENUE bật → vế thực thu chuyển view mức SP (c2_g20 / c2_phan_phoi + chưa PL)', async () => {
        const cap = [];
        const db = {
            pool: { query: async (q) => { cap.push(q); return { rows: [{}] }; } },
            getModel: () => ({ search: async () => [{ id: 1, owner: 7, amount: 100 }] }),
        };
        await METRICS.CHANNEL_REVENUE(db, Object.assign({
            assignment: { meta: { channel: { target_id: 1, ratio: { oem: 40, khac: 60 } } } },
            excludeCollected: ['X'],
        }, BASE_CTX));
        assert.match(cap[0].text, /vw_bt_collection_product/);
        assert.match(cap[0].text, /thu_c2_g20/);
        assert.match(cap[0].text, /thu_c2_chua_phan_loai/);
        assert.match(cap[0].text, /NOT \(COALESCE\(v\.product_code, ''\) = ANY/);
    });
    it('CHANNEL_REVENUE không bật → giữ view mức phiếu như cũ', async () => {
        const cap = [];
        const db = {
            pool: { query: async (q) => { cap.push(q); return { rows: [{}] }; } },
            getModel: () => ({ search: async () => [{ id: 1, owner: 7, amount: 100 }] }),
        };
        await METRICS.CHANNEL_REVENUE(db, Object.assign({
            assignment: { meta: { channel: { target_id: 1, ratio: { oem: 40, khac: 60 } } } },
        }, BASE_CTX));
        assert.match(cap[0].text, /vw_bt_collection_detail/);
    });
});
