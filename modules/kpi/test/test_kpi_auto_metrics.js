const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { METRICS, compute, REFERENCES, reference, period_range, period_cutoff } = require('../lib/auto_metrics');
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

describe('auto_metrics · period_cutoff (mốc chốt +5 ngày sau kỳ — 2026-08-13)', () => {
    it('kỳ 2026-07 → 0h ngày 6 tháng 8 (giờ local)', () => {
        const c = period_cutoff('2026-07');
        assert.equal(c.getFullYear(), 2026);
        assert.equal(c.getMonth(), 7); // tháng 8 (0-based)
        assert.equal(c.getDate(), 6);
        assert.equal(c.getHours(), 0);
        assert.equal(c.getMinutes(), 0);
    });
    it('kỳ 2026-12 vắt năm → 0h ngày 6 tháng 1 năm sau', () => {
        const c = period_cutoff('2026-12');
        assert.equal(c.getFullYear(), 2027);
        assert.equal(c.getMonth(), 0);
        assert.equal(c.getDate(), 6);
    });
    it('compute() truyền cutoff theo KỲ bản gán xuống metric (không theo cửa sổ xem)', async () => {
        const cap = [];
        const db = {
            pool: { query: async (q) => { cap.push(q); return { rows: [{ c: 0 }] }; } },
            getModel: (name) => {
                if (name === 'user') return { first: async () => ({ id: 1, username: 'nv1', party_id: 12 }) };
                if (name === 'res.setting') return { readStr: async () => '' };
                return { search: async () => [] };
            },
        };
        await compute(db, {
            definition: { code: 'CUST_REPEAT' }, assignment: { period: '2026-05' },
            salemanId: 1, start: START, end: END,
        });
        // values: $1 usernames, $2 party_ids, $3 start, $4 end, $5 cutoff = 0h 06/06/2026
        const cutoff = cap[cap.length - 1].values[4];
        assert.deepEqual(cutoff, period_cutoff('2026-05'));
        assert.ok(cutoff.getTime() > END.getTime()); // nới 5 ngày qua cuối kỳ
    });
});

describe('auto_metrics · CUST_REPEAT', () => {
    it('thiếu cả username & party_id → 0, không truy vấn', async () => {
        const cap = [];
        const r = await METRICS.CUST_REPEAT(queryDb([{ c: 9 }], cap), { username: null, party_id: null, start: START, end: END });
        assert.equal(r, 0);
        assert.equal(cap.length, 0);
    });
    it('có NVKD → gắn theo created_by OR support, values [username,party_id,start,end,cutoff]', async () => {
        const cap = [];
        const r = await METRICS.CUST_REPEAT(queryDb([{ c: 7 }], cap), { username: 'nv1', party_id: 12, start: START, end: END });
        assert.equal(r, 7);
        // gọi lẻ không có cutoff → fallback cuối cửa sổ (compute() mới đặt cutoff theo kỳ)
        assert.deepEqual(cap[0].values, [['nv1'], [12], START, END, END]);
        assert.match(cap[0].text, /o\.created_by = ANY\(\$1::text\[\]\)/);
        // đơn trước kỳ (tư cách thành viên) phải đã thanh toán ĐỦ
        assert.match(cap[0].text, /p\.payment_status = 80/);
    });
    it('đổi 2026-08-13: chỉ xét đơn ĐẦU TIÊN của kỳ — DISTINCT ON lấy đơn sớm nhất, hết rule 100% đơn', async () => {
        const cap = [];
        await METRICS.CUST_REPEAT(queryDb([{ c: 1 }], cap), { username: 'nv1', party_id: 12, start: START, end: END });
        const sql = cap[0].text;
        // tập đơn xét = đơn ĐÃ XÁC NHẬN (loại nháp/đã tách/huỷ — cùng quy ước combo_all)
        assert.match(sql, /o\.status NOT IN \(1, 31, 90\)/);
        // đơn ĐẦU TIÊN của KH trong kỳ (tie-break theo id) — điều kiện hoàn tất soi RIÊNG đơn đó
        assert.match(sql, /DISTINCT ON \(o\.customer\)/);
        assert.match(sql, /ORDER BY o\.customer, o\.created_at, o\.id/);
        // hết rule 100% đơn: không còn GROUP BY + HAVING đếm đơn treo
        assert.ok(!/HAVING/.test(sql));
        // lọc hoàn tất nằm NGOÀI subquery: đơn đầu chưa hoàn tất → KH rớt hẳn, không rơi xuống đơn sau
        assert.match(sql, /\) f\s*WHERE f\.status IN \(50, 60, 61, 63, 80\) AND f\.payment_status = 80/);
    });
    it('đổi 2026-08-27: LOẠI đơn 0 đồng (đơn trả thưởng) khỏi tập đơn xét — không bị bắt nhầm làm đơn đầu tiên', async () => {
        const cap = [];
        await METRICS.CUST_REPEAT(queryDb([{ c: 1 }], cap), { username: 'nv1', party_id: 12, start: START, end: END });
        const sql = cap[0].text;
        // đơn trả thưởng: total_cost = 0, không bao giờ thanh toán → nếu không loại, DISTINCT ON
        // chọn nó làm "đơn đầu tiên" và KH rớt oan dù đơn thật sau đó đã hoàn tất
        assert.match(sql, /o\.total_cost > 0/);
    });
    it('đổi 2026-08-27: XUẤT KHO phải TRONG KỲ (≤ $4); chỉ THANH TOÁN được +5 ngày (< $5 cutoff)', async () => {
        const cap = [];
        await METRICS.CUST_REPEAT(queryDb([{ c: 1 }], cap), { username: 'nv1', party_id: 12, start: START, end: END });
        const sql = cap[0].text;
        // ngưỡng XUẤT KHO TRỌN ĐƠN: 50/60/61/63/80 — LOẠI 40 xuất một phần, 62 trả lại, 64 giao thất bại
        assert.match(sql, /f\.status IN \(50, 60, 61, 63, 80\) AND f\.payment_status = 80/);
        assert.match(sql, /h1\.category = 'update-status'/);
        assert.match(sql, /\(h1\.info->>'to'\) IN \('50', '60', '61', '63', '80'\)/);
        assert.match(sql, /h2\.category = 'payment\.confirm'/);
        // thiếu log → fallback created_at của đơn (giữ hành vi cũ cho dữ liệu lịch sử)
        assert.match(sql, /COALESCE\(\(SELECT MIN\(h1\.created_at\)[\s\S]*?\), f\.created_at\)/);
        // đơn PHÁT SINH trong kỳ
        assert.match(sql, /o\.created_at >= \$3 AND o\.created_at <= \$4/);
        // mốc XUẤT KHO (h1) ≤ cuối kỳ $4 — KHÔNG hưởng ân hạn
        assert.match(sql, /update-status'[\s\S]*?\), f\.created_at\) <= \$4/);
        // mốc THU ĐỦ (h2) < mốc chốt $5 (+5 ngày)
        assert.match(sql, /payment\.confirm'[\s\S]*?\), f\.created_at\) < \$5/);
        // hết GREATEST gộp 2 mốc ở điều kiện trong kỳ (GREATEST còn lại thuộc vế thành viên)
        assert.ok(!/GREATEST\(\s*COALESCE\(\(SELECT MIN\(h1[\s\S]*?f\.created_at\)\s*\) < \$5/.test(sql));
    });
    it('tư cách thành viên theo KỲ GHI NHẬN: đơn phát sinh trước kỳ + hoàn tất trước hạn ân hạn của tháng phát sinh', async () => {
        const cap = [];
        await METRICS.CUST_REPEAT(queryDb([{ c: 1 }], cap), { username: 'nv1', party_id: 12, start: START, end: END });
        const sql = cap[0].text;
        assert.match(sql, /p\.status IN \(50, 60, 61, 63, 80\) AND p\.payment_status = 80/);
        // đơn phải PHÁT SINH trước kỳ đang xét (nay là điều kiện nghiệp vụ)
        assert.match(sql, /p\.created_at < \$3/);
        // đổi 2026-08-27 — tách 2 mốc như điều kiện trong kỳ:
        // XUẤT KHO < GREATEST(đầu kỳ, hết tháng phát sinh) — không ân hạn;
        // THU ĐỦ < GREATEST(đầu kỳ, hết tháng phát sinh + 5 ngày) — chỉ thanh toán được ân hạn
        assert.match(sql, /update-status'[\s\S]*?p\.created_at\) < GREATEST\(\s*\$3::timestamptz,\s*date_trunc\('month', p\.created_at\) \+ interval '1 month'\)/);
        assert.match(sql, /payment\.confirm'[\s\S]*?p\.created_at\) < GREATEST\(\s*\$3::timestamptz,\s*date_trunc\('month', p\.created_at\) \+ interval '1 month' \+ interval '5 days'\)/);
    });
});

describe('auto_metrics · COMBO_KEY', () => {
    // db: pool.query trả rows GROUP BY product; getModel('product').search trả tên combo.
    function comboDb(rows, prods, cap) {
        return {
            pool: { query: async (q) => { if (cap) cap.push(q); return { rows: rows || [] }; } },
            getModel: (name) => {
                assert.equal(name, 'product');
                return { search: async () => prods || [] };
            },
        };
    }
    it('không có combo cấu hình → {value:0, lines:[]}, không truy vấn', async () => {
        const cap = [];
        const r = await METRICS.COMBO_KEY(comboDb([], [], cap), { username: 'nv1', party_id: 12, assignment: { meta: {} }, start: START, end: END });
        assert.deepEqual(r, { value: 0, lines: [] });
        assert.equal(cap.length, 0);
    });
    it('per_combo → breakdown từng combo (target=qty, % riêng) + value tổng; values [username,party_id,start,end,ids]', async () => {
        const cap = [];
        const ctx = { username: 'nv1', party_id: 12, assignment: { meta: { combos: [{ product: 101, qty: 3 }, { product: 202, qty: 2 }] } }, start: START, end: END };
        const rows = [{ product: 101, qty: 3 }, { product: 202, qty: 1 }];
        const prods = [{ id: 101, code: 'C1', name: 'Combo 1' }, { id: 202, code: 'C2', name: 'Combo 2' }];
        const r = await METRICS.COMBO_KEY(comboDb(rows, prods, cap), ctx);
        assert.equal(r.value, 4); // 3 + 1
        assert.deepEqual(cap[0].values, [['nv1'], [12], START, END, [101, 202]]);
        assert.match(cap[0].text, /ANY\(\$5::int\[\]\)/);
        assert.match(cap[0].text, /GROUP BY l\.product/);
        // Đơn đã xác nhận (loại nháp/tách/huỷ) + thanh toán ÍT NHẤT 1 phần (>= 20) là tính.
        assert.match(cap[0].text, /o\.status NOT IN \(1, 31, 90\)/);
        assert.match(cap[0].text, /o\.payment_status >= 20/);
        assert.deepEqual(r.lines, [
            { key: 'combo:101', label: 'C1 — Combo 1', target: 3, actual: 3, pct: 100 },
            { key: 'combo:202', label: 'C2 — Combo 2', target: 2, actual: 1, pct: 50 },
        ]);
    });
    it('total mode → target từng combo = null (chỉ xem thực đạt), value tổng', async () => {
        const ctx = { username: 'nv1', party_id: 12, assignment: { meta: { combo_mode: 'total', combos: [{ product: 101 }] } }, start: START, end: END };
        const r = await METRICS.COMBO_KEY(comboDb([{ product: 101, qty: 5 }], [{ id: 101, code: 'C1', name: 'Combo 1' }]), ctx);
        assert.equal(r.value, 5);
        assert.equal(r.lines[0].target, null);
        assert.equal(r.lines[0].pct, null);
    });
    it("mode 'all' → đếm MỌI combo (p.is_combo), không theo danh sách; values [user,party,start,end]", async () => {
        const cap = [];
        const ctx = { username: 'nv1', party_id: 12, assignment: { meta: { combo_mode: 'all', combo_total: 50 } }, start: START, end: END };
        const rows = [{ product: 101, qty: 8 }, { product: 303, qty: 4 }];
        const prods = [{ id: 101, code: 'C1', name: 'Combo 1' }, { id: 303, code: 'C3', name: 'Combo 3' }];
        const r = await METRICS.COMBO_KEY(comboDb(rows, prods, cap), ctx);
        assert.equal(r.value, 12);
        assert.match(cap[0].text, /p\.is_combo = true/);
        assert.doesNotMatch(cap[0].text, /ANY\(\$5/);
        // Đơn đã xác nhận (loại nháp/tách/huỷ) + thanh toán ÍT NHẤT 1 phần (>= 20) là tính.
        assert.match(cap[0].text, /o\.status NOT IN \(1, 31, 90\)/);
        assert.match(cap[0].text, /o\.payment_status >= 20/);
        assert.deepEqual(cap[0].values, [['nv1'], [12], START, END]);
        assert.equal(r.lines.length, 2);
        assert.equal(r.lines[0].target, null);
        assert.equal(r.lines[0].label, 'C1 — Combo 1');
    });
    it("mode 'all' + chủ hàng → thêm AND o.owner = $5", async () => {
        const cap = [];
        const ctx = { username: 'nv1', party_id: 12, owner: 7, assignment: { meta: { combo_mode: 'all', combo_total: 10 } }, start: START, end: END };
        await METRICS.COMBO_KEY(comboDb([], [], cap), ctx);
        assert.deepEqual(cap[0].values, [['nv1'], [12], START, END, 7]);
        assert.match(cap[0].text, /AND o\.owner = \$5/);
    });
    it('lọc chủ hàng → thêm AND o.owner = $6 khi ctx.owner có giá trị', async () => {
        const cap = [];
        const ctx = { username: 'nv1', party_id: 12, owner: 7, assignment: { meta: { combos: [{ product: 101, qty: 1 }] } }, start: START, end: END };
        await METRICS.COMBO_KEY(comboDb([{ product: 101, qty: 1 }], [{ id: 101, code: 'C1', name: 'Combo 1' }], cap), ctx);
        assert.deepEqual(cap[0].values, [['nv1'], [12], START, END, [101], 7]);
        assert.match(cap[0].text, /AND o\.owner = \$6/);
    });
});

describe('auto_metrics · REVENUE_COLLECTED', () => {
    // Thực thu (thu_*) từ collection; Doanh số sau CK (dt) từ vw_sale_report_combo (grp/dt).
    function revDb(thuRow, gtRows, cap) {
        return {
            pool: {
                query: async (q) => {
                    if (cap) cap.push(q);
                    return { rows: /vw_sale_report_combo/.test(q.text) ? (gtRows || []) : [thuRow || {}] };
                },
            },
        };
    }
    it('không cấu hình loại hàng → {value:0, revenue:0, lines:[]}', async () => {
        const cap = [];
        const r = await METRICS.REVENUE_COLLECTED(revDb({}, [], cap), { username: 'nv1', party_id: 12, assignment: { meta: {} }, start: START, end: END });
        assert.deepEqual(r, { value: 0, revenue: 0, lines: [] });
        assert.equal(cap.length, 0);
    });
    it('thực thu (value) từ collection; doanh số sau CK (revenue) từ vw_sale_report_combo', async () => {
        const cap = [];
        const ctx = {
            username: 'nv1', party_id: 12,
            assignment: { meta: { revenue_lines: [{ key: 'combo', target: 2000 }, { key: 'oem', target: 100 }] } },
            start: START, end: END,
        };
        const thu = { thu_combo: 1000, thu_bac_thang: 500, thu_oem: 0, thu_khac: 200 };
        const gt = [{ grp: 'combo', dt: 1200 }, { grp: 'oem', dt: 0 }, { grp: 'bac_thang', dt: 600 }];
        const r = await METRICS.REVENUE_COLLECTED(revDb(thu, gt, cap), ctx);
        assert.equal(r.value, 1000); // thực thu: combo 1000 + oem 0
        assert.equal(r.revenue, 1200); // doanh số sau CK (gt): combo 1200 + oem 0
        // cap[0] = collection (thu), cap[1] = gt
        assert.match(cap[0].text, /vw_bt_collection_detail/);
        assert.match(cap[1].text, /vw_sale_report_combo/);
        assert.match(cap[1].text, /product_combo/);
        // COMBO phải xét TRƯỚC cờ is_oem/is_other — SP cha combo bị gắn cờ sẽ nuốt
        // doanh số combo vào 'khac' (bug T06/2026: dòng Combo của mọi NVBH đều 0).
        assert.match(cap[1].text, /CASE WHEN EXISTS \(SELECT 1 FROM product_combo/);
        // BẬC THANG phải xét TRƯỚC is_other — SP bậc thang gắn cả 2 cờ (Redbull/Coke/mì...),
        // xét is_other trước thì dòng Bậc thang của NVKD về 0.
        assert.match(cap[1].text, /is_bac_thang THEN 'bac_thang'[\s\S]*is_other THEN 'khac'/);
        assert.deepEqual(r.lines, [
            { key: 'combo', label: 'Combo', target: 2000, actual: 1000, revenue: 1200, pct: 50 },
            { key: 'oem', label: 'G20', target: 100, actual: 0, revenue: 0, pct: 0 },
        ]);
    });
    it('loại trừ mã SP → gt query có NOT (product_code = ANY(...))', async () => {
        const cap = [];
        const ctx = {
            usernames: ['nv1'], party_ids: [12], excludeCodes: ['SP001', 'SP002'],
            assignment: { meta: { revenue_lines: [{ key: 'combo', target: 100 }] } },
            start: START, end: END,
        };
        await METRICS.REVENUE_COLLECTED(revDb({ thu_combo: 0 }, [], cap), ctx);
        assert.match(cap[1].text, /NOT \(COALESCE\(g\.product_code/);
        assert.ok(cap[1].values.some((v) => Array.isArray(v) && v.includes('SP001')));
    });
});

describe('auto_metrics · CHANNEL_REVENUE (tham chiếu chỉ tiêu kênh, cả kênh theo owner)', () => {
    function channelDb(ct, thuRow, gtRows, cap) {
        return {
            pool: {
                query: async (q) => {
                    if (cap) cap.push(q);
                    return { rows: /vw_sale_report_combo/.test(q.text) ? (gtRows || []) : [thuRow || {}] };
                },
            },
            getModel: (name) => {
                assert.equal(name, 'kpi.channel.target');
                return { search: async () => (ct ? [ct] : []) };
            },
        };
    }
    it('không có cfg.channel → {value:0, revenue:0, lines:[]}', async () => {
        const r = await METRICS.CHANNEL_REVENUE({ getModel: () => assert.fail('không nên gọi') }, { assignment: { meta: {} }, start: START, end: END });
        assert.deepEqual(r, { value: 0, revenue: 0, lines: [] });
    });
    it('chỉ tiêu kênh không tồn tại → {value:0, revenue:0, lines:[]}', async () => {
        const r = await METRICS.CHANNEL_REVENUE(channelDb(null), { assignment: { meta: { channel: { target_id: 5, ratio: { oem: 20, khac: 80 } } } }, start: START, end: END });
        assert.deepEqual(r, { value: 0, revenue: 0, lines: [] });
    });
    it('target = amount×tỉ lệ; value = thực thu (collection); revenue = doanh số sau CK (gt); Phân phối = khac+other+combo; lọc owner', async () => {
        const cap = [];
        const ct = { id: 5, owner: 7, amount: 1000000000 };
        // thu_khac ở đây là SỐ SQL ĐÃ CỘNG SẴN thu_chua_phan_loai (alias trong query).
        const thu = { thu_oem: 150000000, thu_khac: 700000000 };
        // 'other' (nhóm chưa gán + phí/CK đơn trả), 'combo' và 'bac_thang' (nay tách nhóm riêng
        // khỏi 'khac' cho KPI NVKD) đều phải gộp vào Hàng Phân phối → tổng kênh không hụt.
        const gt = [{ grp: 'oem', dt: 160000000 }, { grp: 'khac', dt: 690000000 }, { grp: 'other', dt: 30000000 }, { grp: 'combo', dt: 20000000 }, { grp: 'bac_thang', dt: 10000000 }];
        const r = await METRICS.CHANNEL_REVENUE(
            channelDb(ct, thu, gt, cap),
            { assignment: { meta: { channel: { target_id: 5, ratio: { oem: 20, khac: 80 } } } }, start: START, end: END }
        );
        assert.equal(r.value, 850000000); // thực thu (không đổi)
        assert.equal(r.revenue, 910000000); // doanh số sau CK = oem 160tr + (khac 690tr + other 30tr + combo 20tr + bac_thang 10tr)
        assert.deepEqual(r.lines, [
            { key: 'oem', label: 'Hàng G20', target: 200000000, actual: 150000000, revenue: 160000000, pct: 75 },
            { key: 'khac', label: 'Hàng Phân phối', target: 800000000, actual: 700000000, revenue: 750000000, pct: 87.5 },
        ]);
        // cap[0] = collection thu (owner), cap[1] = gt (byOwnerOnly)
        assert.match(cap[0].text, /vw_bt_collection_detail/);
        // Thực thu Phân phối phải gộp thu_chua_phan_loai ('other' phía collection) — đối xứng vế doanh số.
        assert.match(cap[0].text, /SUM\(thu_khac\).*\+.*SUM\(thu_chua_phan_loai\)/s);
        assert.deepEqual(cap[0].values, [7, START, END]);
        assert.match(cap[1].text, /vw_sale_report_combo/);
        assert.match(cap[1].text, /g\.owner = \$3/); // byOwnerOnly: owner = $3 (sau start,end)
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
        assert.deepEqual(cap[0].values, [[10], START, END, [12], ['nv1']]);
        assert.match(cap[0].text, /c\.created_by_saleman = ANY\(\$1::int\[\]\)/);
        assert.match(cap[0].text, /o\.support = ANY\(\$4::int\[\]\) OR o\.created_by = ANY\(\$5::text\[\]\)/);
        assert.match(cap[0].text, /p\.is_combo = true/);
        assert.match(cap[0].text, /o\.payment_status = 80/);
    });
});

describe('auto_metrics · reference (dispatch)', () => {
    function db({ acc, rows }) {
        return {
            pool: { query: async () => ({ rows: rows || [{ c: 3 }] }) },
            getModel: (name) => {
                if (name === 'kpi.saleman.role') return { search: async () => [] };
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
                if (name === 'kpi.saleman.role') return { search: async () => [] };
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

describe('auto_metrics · compute GSBH (Cách B) — cuộn tập đơn {GSBH + đội}', () => {
    // GSBH (id 1, role tường minh GSBH); đội = NVKD chủ hàng owner=7 (id 2,3).
    function db(cap) {
        const userModel = {
            first: async () => ({ id: 1, username: 'gs', party_id: 100 }),
            search: async () => [{ id: 2, username: 'nv2', party_id: 200 }, { id: 3, username: 'nv3', party_id: 201 }],
        };
        return {
            pool: { query: async (q) => { cap.push(q); return { rows: [{ c: 5 }] }; } },
            getModel: (name) => {
                if (name === 'user') return userModel;
                if (name === 'kpi.saleman.role') return { search: async () => [{ saleman: 1, role: 'GSBH' }] };
                if (name === 'wh.storer.user') return { search: async () => [{ party: 200 }, { party: 201 }] };
                throw new Error('unexpected ' + name);
            },
        };
    }
    it('usernames/party_ids gồm cả GSBH lẫn đội (owner cụ thể)', async () => {
        const cap = [];
        await compute(db(cap), { definition: { code: 'CUST_REPEAT' }, assignment: { owner: 7 }, salemanId: 1, start: START, end: END });
        assert.deepEqual(cap[0].values[0], ['gs', 'nv2', 'nv3']); // ANY($1) = GSBH + đội
        assert.deepEqual(cap[0].values[1], [100, 200, 201]);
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
                if (name === 'kpi.saleman.role') return { search: async () => [] };
                if (name === 'user') return { first: async () => acc, search: async () => (acc ? [acc] : []) };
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

describe('auto_metrics · VNPOST_MEMBER_NEW (phát triển thành viên VNPOST)', () => {
    it('thiếu cả username & party_id → 0, không truy vấn', async () => {
        const cap = [];
        const r = await METRICS.VNPOST_MEMBER_NEW(queryDb([{ c: 9 }], cap), { username: null, party_id: null, start: START, end: END });
        assert.equal(r, 0);
        assert.equal(cap.length, 0);
    });
    it('lọc mã KH đầu VNP + đơn trả đủ trong kỳ gắn NVKD + LẦN ĐẦU (NOT EXISTS trước kỳ)', async () => {
        const cap = [];
        const r = await METRICS.VNPOST_MEMBER_NEW(queryDb([{ c: 3 }], cap), { username: 'nv1', party_id: 12, start: START, end: END });
        assert.equal(r, 3);
        const sql = cap[0].text;
        assert.deepEqual(cap[0].values, [['nv1'], [12], START, END, END]);
        // nguồn VNPOST = mã KH bắt đầu VNP
        assert.match(sql, /c\.code ILIKE 'VNP%'/);
        // trong kỳ: đơn trả đủ, gắn NVKD (created_by/support)
        assert.match(sql, /o\.created_by = ANY\(\$1::text\[\]\) OR o\.support = ANY\(\$2::int\[\]\)/);
        assert.match(sql, /o\.payment_status = 80/);
        // lần đầu: chưa từng có đơn HOÀN TẤT trước kỳ (toàn hệ thống — NOT EXISTS không lọc NVKD)
        assert.match(sql, /AND NOT EXISTS/);
        assert.match(sql, /p\.created_at < \$3/);
        assert.ok(!/p\.created_by/.test(sql));
    });
    it('đạt chuẩn = đơn phát sinh trong kỳ + xuất kho (50/60/61/63/80) + thu đủ trước MỐC CHỐT ($5)', async () => {
        const cap = [];
        await METRICS.VNPOST_MEMBER_NEW(queryDb([{ c: 1 }], cap), { username: 'nv1', party_id: 12, start: START, end: END });
        const sql = cap[0].text;
        assert.match(sql, /o\.status IN \(50, 60, 61, 63, 80\) AND o\.payment_status = 80/);
        assert.match(sql, /h1\.category = 'update-status'/);
        assert.match(sql, /h2\.category = 'payment\.confirm'/);
        // vế loại trừ (thành viên cũ) dùng CÙNG mốc hoàn tất < đầu kỳ
        assert.match(sql, /p\.status IN \(50, 60, 61, 63, 80\) AND p\.payment_status = 80/);
        assert.match(sql, /o\.created_at >= \$3 AND o\.created_at <= \$4/);
        // đổi 2026-08-27: XUẤT KHO ≤ cuối kỳ $4; THU ĐỦ < mốc chốt $5 (+5 ngày)
        assert.match(sql, /update-status'[\s\S]*?\), o\.created_at\) <= \$4/);
        assert.match(sql, /payment\.confirm'[\s\S]*?\), o\.created_at\) < \$5/);
    });
    it('KHÔNG còn ràng buộc combo ở CẢ HAI vế (mặt hàng nào cũng tính) — đổi 2026-08-05', async () => {
        const cap = [];
        await METRICS.VNPOST_MEMBER_NEW(queryDb([{ c: 1 }], cap), { username: 'nv1', party_id: 12, start: START, end: END });
        const sql = cap[0].text;
        assert.ok(!/is_combo/.test(sql), 'không được lọc theo product.is_combo nữa');
        assert.ok(!/product_combo/.test(sql), 'cũng không lọc theo bảng thành phần combo');
        // bỏ combo thì hết cần join dòng hàng + sản phẩm ở cả hai vế
        assert.ok(!/sale_order_line/.test(sql));
    });
    it('bản gán gắn chủ hàng → thêm AND o.owner vào vế trong kỳ (sau cutoff → $6)', async () => {
        const cap = [];
        await METRICS.VNPOST_MEMBER_NEW(queryDb([{ c: 1 }], cap), { username: 'nv1', party_id: 12, owner: 7, start: START, end: END });
        assert.match(cap[0].text, /AND o\.owner = \$6/);
        assert.equal(cap[0].values[5], 7);
    });
});

describe('auto_metrics · NHOM3_CUST_REPEAT (alias CUST_REPEAT)', () => {
    it('dùng CHUNG hàm với CUST_REPEAT (đơn ĐẦU TIÊN của kỳ giao + thu đủ trước mốc chốt)', () => {
        assert.equal(METRICS.NHOM3_CUST_REPEAT, METRICS.CUST_REPEAT);
    });
});

describe('auto_metrics · RUOU_COVERAGE (độ phủ điểm bán — SL tối thiểu theo mã SP)', () => {
    // db: pool.query trả rows (customer, product, qty base); res.unit.search trả units; product.search trả tên.
    function covDb(rows, units, prods, cap) {
        return {
            pool: { query: async (q) => { if (cap) cap.push(q); return { rows: rows || [] }; } },
            getModel: (name) => {
                if (name === 'res.unit') {
                    return {
                        search: async () => units || [],
                        // bản rút gọn của res.unit.to_base_quantity (factor>1 → nhân, rate>1 → chia)
                        to_base_quantity: (u, q) => (u.factor > 1 ? q * u.factor : (u.rate > 1 ? q / u.rate : q)),
                    };
                }
                assert.equal(name, 'product');
                return { search: async () => prods || [] };
            },
        };
    }
    const CFG = { meta: { coverage_lines: [{ product: 11, min_qty: 2, unit: 5 }, { product: 22, min_qty: 10 }] } };
    const PRODS = [{ id: 11, code: 'R1', name: 'Rượu A' }, { id: 22, code: 'R2', name: 'Rượu B' }];

    it('không cấu hình mã SP → {value:0, lines:[]}, không truy vấn', async () => {
        const cap = [];
        const r = await METRICS.RUOU_COVERAGE(covDb([], [], [], cap), { username: 'nv1', party_id: 12, assignment: { meta: {} }, start: START, end: END });
        assert.deepEqual(r, { value: 0, lines: [] });
        assert.equal(cap.length, 0);
    });
    it('SQL: đơn phát sinh trong kỳ + xuất kho (50/60/61/63/80) + thu đủ trước MỐC CHỐT + thành viên cũ + SUM(qty_base) GROUP BY KH,SP', async () => {
        const cap = [];
        await METRICS.RUOU_COVERAGE(covDb([], [], PRODS, cap), { username: 'nv1', party_id: 12, assignment: CFG, start: START, end: END });
        const sql = cap[0].text;
        assert.deepEqual(cap[0].values, [['nv1'], [12], START, END, [11, 22], END]);
        assert.match(sql, /o\.status IN \(50, 60, 61, 63, 80\) AND o\.payment_status = 80/);
        assert.match(sql, /SUM\(l\.qty_base\)/);
        // GROUP BY thêm o.id (2026-08-13): ngưỡng SL tối thiểu phải đạt TRONG MỘT ĐƠN,
        // không cộng dồn nhiều đơn nhỏ trong kỳ.
        assert.match(sql, /GROUP BY o\.customer, l\.product, o\.id/);
        // kỳ xét theo THỜI ĐIỂM hoàn tất, không theo ngày tạo đơn
        assert.match(sql, /h1\.category = 'update-status'/);
        assert.match(sql, /h2\.category = 'payment\.confirm'/);
        assert.match(sql, /o\.created_at >= \$3 AND o\.created_at <= \$4/);
        // đổi 2026-08-27: XUẤT KHO ≤ cuối kỳ $4; THU ĐỦ < mốc chốt $6 (+5 ngày)
        assert.match(sql, /update-status'[\s\S]*?\), o\.created_at\) <= \$4/);
        assert.match(sql, /payment\.confirm'[\s\S]*?\), o\.created_at\) < \$6/);
        // thành viên cũ: đơn HOÀN TẤT trước kỳ (cùng helper với KPI thành viên Nhóm 3)
        assert.match(sql, /p\.status IN \(50, 60, 61, 63, 80\) AND p\.payment_status = 80/);
        assert.match(sql, /p\.created_at < \$3/);
    });
    it('đạt khi đủ min TRONG MỘT ĐƠN ở ≥1 mã (quy đổi đơn vị: min 2 thùng × factor 24 = 48 base); breakdown từng mã', async () => {
        // Mỗi dòng mock = một (KH, mã, ĐƠN). KH 1: đơn SP11 = 50 base (≥48 → đạt), đơn SP22 = 3 (<10).
        // KH 2: đơn SP22 = 12 (≥10 → đạt). KH 3: đơn SP11 = 40 (<48 → trượt).
        const rows = [
            { customer: 1, product: 11, qty: 50 }, { customer: 1, product: 22, qty: 3 },
            { customer: 2, product: 22, qty: 12 },
            { customer: 3, product: 11, qty: 40 },
        ];
        const units = [{ id: 5, name: 'Thùng', display_name: 'Thùng 24', factor: 24, rate: 1 }];
        const r = await METRICS.RUOU_COVERAGE(covDb(rows, units, PRODS), { username: 'nv1', party_id: 12, assignment: CFG, start: START, end: END });
        assert.equal(r.value, 2); // KH 1 + KH 2
        assert.deepEqual(r.lines, [
            { key: 'coverage:11', label: 'R1 — Rượu A (≥ 2 Thùng 24)', target: null, actual: 1, pct: null },
            { key: 'coverage:22', label: 'R2 — Rượu B (≥ 10)', target: null, actual: 1, pct: null },
        ]);
    });
    it('KHÔNG cộng dồn nhiều đơn nhỏ (chốt 2026-08-13): 2 đơn × 30 base < min 48 → trượt', async () => {
        // KH 7 mua SP11 hai đơn, mỗi đơn 30 base — tổng 60 ≥ 48 nhưng KHÔNG đơn nào tự đủ min.
        const rows = [
            { customer: 7, product: 11, qty: 30 }, { customer: 7, product: 11, qty: 30 },
        ];
        const units = [{ id: 5, name: 'Thùng', display_name: 'Thùng 24', factor: 24, rate: 1 }];
        const r = await METRICS.RUOU_COVERAGE(covDb(rows, units, PRODS), { username: 'nv1', party_id: 12, assignment: CFG, start: START, end: END });
        assert.equal(r.value, 0);
    });
    it('nhiều đơn CÙNG đạt min ở một mã → KH vẫn chỉ đếm MỘT lần (khử trùng theo Set)', async () => {
        const rows = [
            { customer: 7, product: 11, qty: 50 }, { customer: 7, product: 11, qty: 60 },
        ];
        const units = [{ id: 5, name: 'Thùng', display_name: 'Thùng 24', factor: 24, rate: 1 }];
        const r = await METRICS.RUOU_COVERAGE(covDb(rows, units, PRODS), { username: 'nv1', party_id: 12, assignment: CFG, start: START, end: END });
        assert.equal(r.value, 1);
        assert.equal(r.lines[0].actual, 1); // breakdown mã SP11 cũng chỉ 1 KH
    });
    it('min_qty ≤ 0 → mã đó không ai đạt (bỏ qua dòng cấu hình hỏng)', async () => {
        const cfg = { meta: { coverage_lines: [{ product: 11, min_qty: 0 }] } };
        const r = await METRICS.RUOU_COVERAGE(covDb([{ customer: 1, product: 11, qty: 99 }], [], PRODS), { username: 'nv1', party_id: 12, assignment: cfg, start: START, end: END });
        assert.equal(r.value, 0);
    });
    it('MEMBER_DETAILS: danh sách ĐIỂM BÁN đạt — cùng bộ ngưỡng với hàm đếm, LIMIT 200', async () => {
        const { MEMBER_DETAILS } = require('../lib/auto_metrics');
        // KH 1 đạt (SP11 50 ≥ 48), KH 3 trượt (40 < 48) → danh sách chỉ có KH 1.
        const rows = [{ customer: 1, product: 11, qty: 50 }, { customer: 3, product: 11, qty: 40 }];
        const units = [{ id: 5, name: 'Thùng', display_name: 'Thùng 24', factor: 24, rate: 1 }];
        const cap = [];
        const base = covDb(rows, units, PRODS, cap);
        // truy vấn 1 = quét sản lượng (rows), truy vấn 2 = tra mã/tên khách
        let n = 0;
        const db = Object.assign({}, base, {
            pool: { query: async (q) => { cap.push(q); n += 1; return { rows: n === 1 ? rows : [{ id: 1, code: 'KH1', name: 'Khach 1' }] }; } },
        });
        const ctx = { username: 'nv1', party_id: 12, assignment: CFG, start: START, end: END };
        const d = await MEMBER_DETAILS.RUOU_COVERAGE(db, ctx);
        assert.equal(d.total, 1);
        assert.deepEqual(d.members, [{ id: 1, code: 'KH1', name: 'Khach 1' }]);
        assert.match(cap[1].text, /LIMIT 200/);
        assert.deepEqual(cap[1].values, [[1]]);
    });
    it('MEMBER_DETAILS: không ai đạt → total 0, KHÔNG truy vấn danh sách khách', async () => {
        const { MEMBER_DETAILS } = require('../lib/auto_metrics');
        const cap = [];
        const d = await MEMBER_DETAILS.RUOU_COVERAGE(covDb([], [], PRODS, cap), { username: 'nv1', party_id: 12, assignment: CFG, start: START, end: END });
        assert.deepEqual(d, { total: 0, members: [] });
        assert.equal(cap.length, 1);
    });
    it('bản gán gắn chủ hàng → thêm AND o.owner = $7 (sau ids + cutoff)', async () => {
        const cap = [];
        await METRICS.RUOU_COVERAGE(covDb([], [], PRODS, cap), { username: 'nv1', party_id: 12, owner: 7, assignment: CFG, start: START, end: END });
        assert.match(cap[0].text, /AND o\.owner = \$7/);
        assert.equal(cap[0].values[6], 7);
    });
});

describe('auto_metrics · RUOU_NUOC_REVENUE / NHOM3_REVENUE (thực thu theo danh mục SP)', () => {
    it('không cấu hình danh mục → 0, không truy vấn', async () => {
        const cap = [];
        const r1 = await METRICS.RUOU_NUOC_REVENUE(queryDb([{ thu: 99 }], cap), { username: 'nv1', party_id: 12, assignment: { meta: {} }, start: START, end: END });
        const r2 = await METRICS.NHOM3_REVENUE(queryDb([{ thu: 99 }], cap), { username: 'nv1', party_id: 12, assignment: { meta: {} }, start: START, end: END });
        assert.equal(r1.value, 0);
        assert.equal(r2.value, 0);
        assert.equal(cap.length, 0);
    });
    it('include: cộng collected_amount của view SẢN PHẨM, lọc danh mục qua product.category_id', async () => {
        const cap = [];
        const ctx = { username: 'nv1', party_id: 12, assignment: { meta: { categories: [3, 4] } }, start: START, end: END };
        const r = await METRICS.RUOU_NUOC_REVENUE(queryDb([{ thu: 1234 }], cap), ctx);
        assert.equal(r.value, 1234);
        // query 2 = doanh số sau CK tham khảo (vw_sale_report_combo theo danh mục)
        assert.equal(cap.length, 2);
        assert.match(cap[1].text, /vw_sale_report_combo/);
        assert.match(cap[1].text, /COALESCE\(pr\.category_id IN \(SELECT id FROM cat_tree\), false\)/);
        const sql = cap[0].text;
        assert.deepEqual(cap[0].values, [['nv1'], [12], START, END, [3, 4]]);
        // NGUỒN MỚI: view đã bổ tiền thu xuống từng dòng hàng → cộng thẳng, không tự dựng tỉ lệ.
        assert.match(sql, /vw_bt_collection_product/);
        assert.match(sql, /SUM\(v\.collected_amount\)/);
        assert.match(sql, /LEFT JOIN product pr ON pr\.id = v\.product/);
        // Danh mục là CÂY: chọn nhánh cha phải gom cả con cháu (trước đây khớp tuyệt đối theo
        // id nên chọn cha ra 0 đồng — lỗi phát hiện trên prod 2026-08).
        assert.match(sql, /WITH RECURSIVE cat_tree\(id\) AS/);
        assert.match(sql, /SELECT id FROM product_category WHERE id = ANY\(\$5::int\[\]\)/);
        assert.match(sql, /JOIN cat_tree t ON c\.parent_id = t\.id/);
        assert.match(sql, /COALESCE\(pr\.category_id IN \(SELECT id FROM cat_tree\), false\)/);
        // UNION (không phải UNION ALL) để tự dừng nếu dữ liệu có vòng cha-con
        assert.ok(!/UNION ALL/.test(sql));
        // hết tự phân bổ tay: không còn phép chia tỉ lệ / trừ hàng trả thủ công
        assert.ok(!/lia_customer_payment_detail/.test(sql));
        assert.ok(!/LEAST\(1, GREATEST/.test(sql));
        assert.ok(!/sale_order_return_line/.test(sql));
        // ngày ghi nhận của view + gắn NVKD qua đơn của phiếu công nợ
        assert.match(sql, /v\.effective_date >= \$3 AND v\.effective_date <= \$4/);
        assert.match(sql, /so\.created_by = ANY\(\$1::text\[\]\) OR so\.support = ANY\(\$2::int\[\]\)/);
        // include: KHÔNG phủ định điều kiện danh mục
        assert.ok(!/WHERE NOT COALESCE/.test(sql));
    });
    it('exclude (Nhóm 3): phần còn lại = NOT(danh mục) — gồm cả dòng không gắn SP và SP chưa gắn danh mục', async () => {
        const cap = [];
        const ctx = { username: 'nv1', party_id: 12, assignment: { meta: { exclude_categories: [7] } }, start: START, end: END };
        const r = await METRICS.NHOM3_REVENUE(queryDb([{ thu: 500 }], cap), ctx);
        assert.equal(r.value, 500);
        // COALESCE(..., false) → product NULL / category_id NULL đều rơi vào phần còn lại;
        // loại trừ cũng theo CÂY: loại nhánh cha là loại luôn con cháu của nó.
        assert.match(cap[0].text, /WHERE NOT COALESCE\(pr\.category_id IN \(SELECT id FROM cat_tree\), false\)/);
        assert.match(cap[0].text, /WITH RECURSIVE cat_tree\(id\) AS/);
        assert.deepEqual(cap[0].values, [['nv1'], [12], START, END, [7]]);
        // vế doanh số sau CK: phần còn lại GỒM SP chưa gắn danh mục (NOT COALESCE(...))
        assert.match(cap[1].text, /NOT COALESCE\(pr\.category_id IN \(SELECT id FROM cat_tree\), false\)/);
    });
    it('bản gán gắn chủ hàng → lọc v.owner = $6 (chủ hàng trên view)', async () => {
        const cap = [];
        await METRICS.RUOU_NUOC_REVENUE(queryDb([{ thu: 0 }], cap), { username: 'nv1', party_id: 12, owner: 7, assignment: { meta: { categories: [3] } }, start: START, end: END });
        assert.match(cap[0].text, /AND v\.owner = \$6/);
        assert.equal(cap[0].values[5], 7);
    });
});

describe('auto_metrics · REVENUE_PAIR1 / REVENUE_PAIR2 (doanh số theo cặp nhóm loại trừ)', () => {
    function pairDb(thuRow, dtRow, cap) {
        return {
            pool: {
                query: async (q) => {
                    if (cap) cap.push(q);
                    return { rows: [/vw_sale_report_combo/.test(q.text) ? (dtRow || {}) : (thuRow || {})] };
                },
            },
        };
    }
    it('không cấu hình loại hàng → {value:0, revenue:0, lines:[]}, không truy vấn', async () => {
        const cap = [];
        const r = await METRICS.REVENUE_PAIR1(pairDb({}, {}, cap), { username: 'nv1', party_id: 12, assignment: { meta: {} }, start: START, end: END });
        assert.deepEqual(r, { value: 0, revenue: 0, lines: [] });
        assert.equal(cap.length, 0);
    });
    it('cặp 1: thực thu đọc thu_c1_* của view SẢN PHẨM; doanh số sau CK phân loại combo > bậc thang', async () => {
        const cap = [];
        const ctx = {
            username: 'nv1', party_id: 12,
            assignment: { meta: { revenue_lines: [{ key: 'combo', target: 2000 }, { key: 'bac_thang', target: 1000 }] } },
            start: START, end: END,
        };
        const r = await METRICS.REVENUE_PAIR1(pairDb({ combo: 1000, bac_thang: 400, chua_phan_loai: 7 }, { combo: 1200, bac_thang: 500 }, cap), ctx);
        assert.equal(r.value, 1400); // chỉ cộng dòng đã cấu hình, KHÔNG cộng chua_phan_loai
        assert.equal(r.revenue, 1700);
        assert.deepEqual(r.lines, [
            { key: 'combo', label: 'Combo', target: 2000, actual: 1000, revenue: 1200, pct: 50 },
            { key: 'bac_thang', label: 'Bậc thang', target: 1000, actual: 400, revenue: 500, pct: 40 },
        ]);
        assert.match(cap[0].text, /vw_bt_collection_product/);
        assert.match(cap[0].text, /SUM\(v\.thu_c1_combo\)/);
        assert.match(cap[0].text, /SUM\(v\.thu_c1_bac_thang\)/);
        // combo phải thắng bậc thang ở vế doanh số — đúng như CASE của view
        assert.match(cap[1].text, /vw_sale_report_combo/);
        assert.match(cap[1].text, /is_bac_thang, false\) AND NOT EXISTS \(SELECT 1 FROM product_combo/);
    });
    it('cặp 2: đọc thu_c2_*; G20/Phân phối KHÔNG áp ưu tiên ngầm (loại trừ chặn ở cấu hình SP)', async () => {
        const cap = [];
        const ctx = {
            usernames: ['nv1'], party_ids: [12],
            assignment: { meta: { revenue_lines: [{ key: 'g20', target: 100 }, { key: 'phan_phoi', target: 300 }] } },
            start: START, end: END,
        };
        const r = await METRICS.REVENUE_PAIR2(pairDb({ g20: 50, phan_phoi: 300 }, { g20: 60, phan_phoi: 280 }, cap), ctx);
        assert.equal(r.value, 350);
        assert.match(cap[0].text, /SUM\(v\.thu_c2_g20\)/);
        assert.match(cap[0].text, /SUM\(v\.thu_c2_phan_phoi\)/);
        assert.match(cap[1].text, /COALESCE\(cat\.is_oem, false\)/);
        assert.match(cap[1].text, /COALESCE\(cat\.is_other, false\)/);
        // không có chuỗi ưu tiên kiểu "is_oem ... WHEN is_other" của phân loại 4 rổ cũ
        assert.ok(!/THEN 'oem'/.test(cap[1].text));
    });
    it('bỏ qua dòng cấu hình có key KHÔNG thuộc cặp (vd gán key cặp 2 cho KPI cặp 1)', async () => {
        const ctx = {
            username: 'nv1', party_id: 12,
            assignment: { meta: { revenue_lines: [{ key: 'g20', target: 500 }] } },
            start: START, end: END,
        };
        const r = await METRICS.REVENUE_PAIR1(pairDb({ combo: 9 }, {}), ctx);
        assert.deepEqual(r, { value: 0, revenue: 0, lines: [] });
    });
    it('loại trừ mã SP áp cho vế doanh số sau CK', async () => {
        const cap = [];
        const ctx = {
            usernames: ['nv1'], party_ids: [12], excludeCodes: ['SP001'],
            assignment: { meta: { revenue_lines: [{ key: 'combo', target: 10 }] } },
            start: START, end: END,
        };
        await METRICS.REVENUE_PAIR1(pairDb({ combo: 0 }, {}, cap), ctx);
        assert.match(cap[1].text, /NOT \(COALESCE\(g\.product_code/);
        assert.ok(cap[1].values.some((v) => Array.isArray(v) && v.includes('SP001')));
    });
});

describe('auto_metrics · GD_CHANNEL_REVENUE (chỉ tiêu toàn kênh GĐ — 1 KPI, 3 thành phần)', () => {
    const GD = { meta: { gd: { categories: [3], targets: { cat: 100, rest: 200, vnpost: 50 }, vnpost_actual: 40 } } };

    it('không cấu hình danh mục → {value:0, lines:[]}, không truy vấn', async () => {
        const cap = [];
        const r = await METRICS.GD_CHANNEL_REVENUE(queryDb([{ thu: 9 }], cap), { username: 'gd1', assignment: { meta: {} }, start: START, end: END });
        assert.equal(r.value, 0);
        assert.equal(cap.length, 0);
    });
    it('4 query TOÀN KÊNH (không lọc created_by): thu cat/rest + doanh số sau CK cat/rest; values [start,end,ids]', async () => {
        const cap = [];
        await METRICS.GD_CHANNEL_REVENUE(queryDb([{ thu: 0, dt: 0 }], cap), { username: 'gd1', party_id: 9, assignment: GD, start: START, end: END });
        assert.equal(cap.length, 4);
        for (const q of cap) {
            assert.ok(!/created_by/.test(q.text));
            assert.deepEqual(q.values, [START, END, [3]]);
        }
        // thứ tự: thu include → thu exclude → dt include → dt exclude
        assert.match(cap[0].text, /vw_bt_collection_product/);
        assert.ok(!/WHERE NOT COALESCE/.test(cap[0].text));
        assert.match(cap[1].text, /WHERE NOT COALESCE/);
        assert.match(cap[2].text, /vw_sale_report_combo/);
        assert.match(cap[3].text, /NOT COALESCE/);
    });
    it('3 dòng breakdown % riêng + SỐ TỔNG: value = cat+rest+vnpost, target dòng, % tổng do engine tính', async () => {
        // mock: mọi query thu trả 120, dt trả undefined→0 (queryDb 1 bộ rows dùng chung)
        const r = await METRICS.GD_CHANNEL_REVENUE(queryDb([{ thu: 120 }]), { username: 'gd1', assignment: GD, start: START, end: END });
        // cat thu=120 (tgt 100 → 120%), rest thu=120 (tgt 200 → 60%), vnpost nhập tay 40 (tgt 50 → 80%)
        assert.equal(r.value, 120 + 120 + 40); // số tổng cả 3 thành phần
        assert.deepEqual(r.lines.map((l) => [l.key, l.target, l.actual, l.pct]), [
            ['cat', 100, 120, 120],
            ['rest', 200, 120, 60],
            ['vnpost', 50, 40, 80],
        ]);
    });
    it('VNPOST chưa nhập tay → actual null, % null, KHÔNG cộng vào tổng', async () => {
        const gd = { meta: { gd: { categories: [3], targets: { cat: 0, rest: 0, vnpost: 50 }, vnpost_actual: null } } };
        const r = await METRICS.GD_CHANNEL_REVENUE(queryDb([{ thu: 10 }]), { username: 'gd1', assignment: gd, start: START, end: END });
        assert.equal(r.value, 20); // chỉ cat 10 + rest 10
        assert.equal(r.lines[2].actual, null);
        assert.equal(r.lines[2].pct, null);
    });
    it('chủ hàng bản gán → cả 4 query lọc owner ($4)', async () => {
        const cap = [];
        await METRICS.GD_CHANNEL_REVENUE(queryDb([{ thu: 0 }], cap), { username: 'gd1', owner: 5, assignment: GD, start: START, end: END });
        assert.match(cap[0].text, /AND v\.owner = \$4/); // thu: owner nằm trên view sản phẩm
        assert.match(cap[2].text, /AND g\.owner = \$4/);
        for (const q of cap) assert.equal(q.values[3], 5);
    });
});

describe('auto_metrics · MANUAL_LINES (dòng nhập tay trong KPI auto)', () => {
    const { MANUAL_LINES, meta_at, set_meta_at } = require('../lib/auto_metrics');
    it('GD_CHANNEL_REVENUE khai đúng ô meta của dòng VNPOST', () => {
        const spec = MANUAL_LINES.GD_CHANNEL_REVENUE.find((s) => s.key === 'vnpost');
        assert.deepEqual(spec.path, ['gd', 'vnpost_actual']);
        assert.deepEqual(spec.target_path, ['gd', 'targets', 'vnpost']);
    });
    it('meta_at đọc lồng nhau; thiếu nhánh hoặc rỗng → null', () => {
        const meta = { gd: { targets: { vnpost: 50 }, vnpost_actual: '' } };
        assert.equal(meta_at(meta, ['gd', 'targets', 'vnpost']), 50);
        assert.equal(meta_at(meta, ['gd', 'vnpost_actual']), null);
        assert.equal(meta_at(meta, ['gd', 'khong', 'co']), null);
        assert.equal(meta_at(null, ['gd']), null);
    });
    it('set_meta_at tạo nhánh còn thiếu, không đụng nhánh khác', () => {
        const meta = set_meta_at({ gd: { categories: [1] } }, ['gd', 'vnpost_actual'], 7);
        assert.equal(meta.gd.vnpost_actual, 7);
        assert.deepEqual(meta.gd.categories, [1]);
        assert.equal(set_meta_at({}, ['gd', 'targets', 'vnpost'], 3).gd.targets.vnpost, 3);
    });
});
