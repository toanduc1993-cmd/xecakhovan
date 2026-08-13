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

describe('metrics · MEMBER_DETAILS (danh sách thành viên đã đếm — phải CÙNG điều kiện với hàm đếm)', () => {
    const { MEMBER_DETAILS, member_details } = require('../lib/auto_metrics');
    it('CUST_REPEAT/NHOM3 dùng chung một hàm; VNPOST có hàm riêng', () => {
        assert.equal(MEMBER_DETAILS.CUST_REPEAT, MEMBER_DETAILS.NHOM3_CUST_REPEAT);
        assert.ok(MEMBER_DETAILS.VNPOST_MEMBER_NEW);
        assert.equal(MEMBER_DETAILS.REVENUE_PAIR1, undefined);
    });
    it('chi tiết KH mua lại: đủ 4 điều kiện của hàm đếm + LIMIT 200 + tổng qua window', async () => {
        const cap = [];
        const r = await MEMBER_DETAILS.CUST_REPEAT(
            queryDb([{ id: 5, code: 'KH1', name: 'A', total: 134 }], cap), Object.assign({ owner: 38 }, BASE_CTX));
        const sql = cap[0].text;
        assert.match(sql, /o\.status NOT IN \(1, 31, 90\)/); // đơn đã xác nhận
        assert.match(sql, /p\.payment_status = 80[\s\S]*p\.created_at < \$3/); // thành viên cũ
        assert.match(sql, /DISTINCT ON \(o\.customer\)/); // đơn ĐẦU TIÊN của kỳ (2026-08-13)
        assert.match(sql, /f\.status IN \(40, 50, 60, 61, 63, 80\) AND f\.payment_status = 80/); // đơn đầu phải hoàn tất
        assert.match(sql, /h2\.category = 'payment\.confirm'/); // hoàn tất theo thời điểm sự kiện
        assert.match(sql, /\) < \$5/); // trước mốc chốt +5 ngày sau kỳ
        assert.match(sql, /AND o\.owner = \$6/); // chủ hàng bản gán (sau cutoff $5)
        assert.match(sql, /JOIN wh_customer c/);
        assert.match(sql, /LIMIT 200/);
        assert.equal(r.total, 134);
        assert.equal(r.limited, true); // 134 tổng nhưng mock chỉ trả 1 dòng
        assert.deepEqual(r.members[0], { id: 5, code: 'KH1', name: 'A' });
    });
    it('chi tiết VNPOST: mã VNP + trả đủ trong kỳ + lần đầu (NOT EXISTS), KHÔNG ràng buộc combo', async () => {
        const cap = [];
        await MEMBER_DETAILS.VNPOST_MEMBER_NEW(
            queryDb([{ id: 9, code: 'VNP1', name: 'hehe', total: 1 }], cap), BASE_CTX);
        const sql = cap[0].text;
        assert.match(sql, /c\.code ILIKE 'VNP%'/);
        assert.match(sql, /NOT EXISTS/);
        assert.ok(!/is_combo|product_combo|sale_order_line/.test(sql));
        assert.match(sql, /LIMIT 200/);
    });
    it('member_details: KPI không hỗ trợ → null (không truy vấn)', async () => {
        const r = await member_details({ }, { definition: { code: 'REVENUE_PAIR1' }, salemanId: 1 });
        assert.equal(r, null);
    });
});
