const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { dowOf, dowLabel, classifyTier } = require('../lib/pilot');
const BtnetSaleman = require('../models/bt.saleman');

describe('R-BE-2 · lib/pilot', () => {
    it('dowOf: T2=Mon→2 ... CN=Sun→8; dowLabel', () => {
        assert.equal(dowOf('2026-06-01'), 2); // Monday
        assert.equal(dowOf('2026-06-07'), 8); // Sunday
        assert.equal(dowLabel(2), 'T2');
        assert.equal(dowLabel(7), 'T7');
        assert.equal(dowLabel(8), 'CN');
    });
    it('classifyTier theo doanh số TB tháng (cửa sổ 90 ngày)', () => {
        assert.equal(classifyTier(18000000, 90, 5000000, 1000000), 'A'); // 6tr/th
        assert.equal(classifyTier(9000000, 90, 5000000, 1000000), 'B');  // 3tr/th
        assert.equal(classifyTier(1500000, 90, 5000000, 1000000), 'C');  // 0.5tr/th
        assert.equal(classifyTier(0, 90, 5000000, 1000000), 'C');
        // ranh giới: đúng 5tr/th → A
        assert.equal(classifyTier(15000000, 90, 5000000, 1000000), 'A');
    });
});

const logger = { warn() {}, debug() {}, info() {}, error() {} };
function makeSaleman(fx = {}) {
    const ORDER_STATUS = { CONFIRMED: 2, CANCELED: 31 };
    const models = {
        'res.setting': {
            readInt: async (id, def) => (fx.settings && fx.settings[id] != null ? fx.settings[id] : def),
            readStr: async (id) => (fx.settingsStr && fx.settingsStr[id] != null ? fx.settingsStr[id] : null),
        },
        // Nguồn tuyến: đọc thẳng rt.* (assignment hiệu lực × route × line).
        // Mock tôn trọng filter route IN [ids] + active để mô phỏng query thật.
        'rt.route.assignment': { search: async () => fx.assigns || [] },
        'rt.route': {
            search: async (dom) => {
                const ids = ((dom || []).find((d) => d[0] === 'id' && d[1] === 'IN') || [])[2];
                return (fx.routes || []).filter((r) => !ids || ids.includes(r.id));
            },
        },
        'rt.route.line': {
            search: async (dom) => {
                const ids = ((dom || []).find((d) => d[0] === 'route' && d[1] === 'IN') || [])[2];
                return (fx.lines || []).filter((l) => (!ids || ids.includes(l.route)) && l.active !== false);
            },
        },
        'wh.customer': {
            search: async () => fx.customers || [],
            first: async (d) => (fx.existingPhone && d[0][2] === fx.existingPhone) ? { code: 'KH0001', name: 'Trùng' } : null,
            findById: async (id) => ({ id, code: fx.newCode || 'KH001850', name: fx.newName || 'KH mới' }),
            write: async (a) => { fx._written = a; return Object.assign({ id: 1850 }, a, { code: a.code || fx.newCode }); },
        },
        'sale.order': {
            STATUS: ORDER_STATUS,
            search: async (d, o) => {
                if (o && o.fields && o.fields.some && o.fields.some((f) => f && f.func === 'SUM')) return fx.tierRows || [];
                return fx.orders || [];
            },
        },
        'bt.saleman.checkin': { search: async () => fx.checkins || [] },
        'sale.customer.group.member': { search: async () => fx.groupMembers || [] },
        // columns/tableName cần cho base Model resolve quan hệ field customer_group → sale.customer.group.
        // search tôn trọng filter ['code','IN',codes] để mô phỏng lọc phân khúc.
        'sale.customer.group': {
            search: async (dom) => {
                const codes = ((dom || []).find((x) => x[0] === 'code' && x[1] === 'IN') || [])[2];
                return (fx.groups || []).filter((g) => !codes || codes.includes(g.code));
            },
            columns: ['id', 'code', 'name'], tableName: 'sale_customer_group',
        },
        'res.address': {
            find_or_create: async (a) => { fx._addr = a; return { id: 99 }; },
            write: async (a) => { fx._addrWrite = a; return a; },
        },
    };
    const db = {
        pool: {}, app: { logger },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; },
    };
    const m = new BtnetSaleman(db);
    m.context = { user: { id: 7, username: 'sale7', name: 'Hoàng Thị Lanh' } };
    m._fx = fx;
    return m;
}

describe('R-BE-2 · bt.saleman.today_route', () => {
    it('trả shape spec: route_name, day_of_week, customers[tier/checkin_today/order_today/sequence], total, visited', async () => {
        const m = makeSaleman({
            assigns: [{ route: 10, from_date: null, to_date: null }],
            routes: [{ id: 10, unlimited: false, visit_weekdays: [], active: true }],
            lines: [
                { route: 10, customer: 115, weekdays: [], sequence: 1, active: true },
                { route: 10, customer: 116, weekdays: [], sequence: 2, active: true },
            ],
            customers: [
                { id: 115, name: 'Yến Linh', code: 'KH100014', address_raw: 'Hạ Hòa', contact_number: '097', address_lat: 21, address_lng: 105 },
                { id: 116, name: 'Minh Hiền', code: 'KH100015', address_raw: 'Thanh Ba' },
            ],
            tierRows: [{ customer: 115, revenue: 18000000 }], // 115 → A
            checkins: [{ customer_id: 115 }], // 115 đã check-in hôm nay
        });
        const r = await m.today_route({ date: '2026-06-01' }); // Monday → dow 2
        assert.equal(r.day_of_week, 2);
        assert.match(r.route_name, /T2$/);
        assert.equal(r.total, 2);
        assert.equal(r.visited, 1);
        const c115 = r.customers.find((c) => c.id === 115);
        assert.equal(c115.tier, 'A');
        assert.equal(c115.checkin_today, true);
        assert.equal(c115.sequence, 1);
        const c116 = r.customers.find((c) => c.id === 116);
        assert.equal(c116.tier, 'C');
        assert.equal(c116.checkin_today, false);
    });
    it('không có tuyến hôm nay → rỗng', async () => {
        const m = makeSaleman({ assigns: [] });
        const r = await m.today_route({ date: '2026-06-01' });
        assert.deepEqual(r.customers, []);
        assert.equal(r.total, 0);
    });
    it('chiếu ngày + khử trùng + tôn trọng from/to_date (đọc thẳng rt.*)', async () => {
        const m = makeSaleman({
            assigns: [
                { route: 10, from_date: null, to_date: null },
                { route: 11, from_date: '2026-07-01', to_date: null }, // chưa hiệu lực 2026-06-01 → bỏ
            ],
            routes: [
                { id: 10, unlimited: false, visit_weekdays: [], active: true },
                { id: 11, unlimited: false, visit_weekdays: [], active: true },
            ],
            lines: [
                { route: 10, customer: 201, weekdays: [2, 4], sequence: 5, active: true }, // T2 áp dụng
                { route: 10, customer: 202, weekdays: [3], sequence: 2, active: true },     // chỉ T3 → bỏ
                { route: 10, customer: 201, weekdays: [2], sequence: 1, active: true },     // trùng 201 → giữ seq nhỏ (1)
                { route: 11, customer: 999, weekdays: [], sequence: 1, active: true },      // tuyến chưa hiệu lực → bỏ
            ],
            customers: [{ id: 201, name: 'A', code: 'KH201' }],
        });
        const r = await m.today_route({ date: '2026-06-01' }); // Monday → dow 2
        assert.deepEqual(r.customers.map((c) => c.id), [201]); // 202 (chỉ T3) + 999 (chưa hiệu lực) bị loại
        assert.equal(r.customers[0].sequence, 1);              // khử trùng giữ sequence nhỏ nhất
    });
});

describe('R-BE-2 · bt.saleman.routes', () => {
    it('đếm KH distinct theo từng ngày từ rt.* (chỉ ngày có KH), shape id ${user}-${dow}', async () => {
        const m = makeSaleman({
            assigns: [{ route: 10, from_date: null, to_date: null }],
            routes: [{ id: 10, unlimited: false, visit_weekdays: [], active: true }],
            lines: [
                { route: 10, customer: 1, weekdays: [2, 4], sequence: 1, active: true },
                { route: 10, customer: 2, weekdays: [2], sequence: 2, active: true },
                { route: 10, customer: 3, weekdays: [3], sequence: 3, active: true },
            ],
        });
        const r = await m.routes();
        const byDay = {};
        for (const x of r) byDay[x.day_of_week] = x;
        assert.equal(byDay[2].customer_count, 2); // KH 1,2
        assert.equal(byDay[2].name, 'T2');
        assert.equal(byDay[2].id, '7-2');
        assert.equal(byDay[3].customer_count, 1); // KH 3
        assert.equal(byDay[4].customer_count, 1); // KH 1
        assert.ok(!byDay[5]); // ngày không có KH → không xuất hiện
    });
});

describe('R-BE-4 · bt.saleman.create_customer', () => {
    it('tạo trực tiếp: set created_by_saleman + gắn res.address (từ ward_id); KHÔNG set nhom_member', async () => {
        const m = makeSaleman({ newCode: 'KH001850', newName: 'Tạp hoá Minh Hiền' });
        const r = await m.create_customer({ name: 'Tạp hoá Minh Hiền', contact_number: '0979578211', ward_id: 4567, address_raw: 'Mạn Lạn' });
        assert.equal(r.id, 1850);
        assert.equal(m._fx._written.created_by_saleman, 7);
        assert.equal(m._fx._written.address, 99);            // gắn res.address
        assert.equal(m._fx._addr.ward_id, 4567);             // dựng địa chỉ từ ward_id
        assert.ok(!('nhom_member' in m._fx._written));        // realign: KHÔNG còn set nhom_member
        assert.ok(!('lat' in m._fx._written));                // toạ độ ở res.address, không ở customer
    });
    it('thiếu ward_id → lỗi (theo core res.address)', async () => {
        const m = makeSaleman({});
        await assert.rejects(() => m.create_customer({ name: 'A', contact_number: '09' }), /ward_id|phường/);
    });
    it('thiếu name/phone → lỗi', async () => {
        const m = makeSaleman({});
        await assert.rejects(() => m.create_customer({ contact_number: '09' }), /tên/);
        await assert.rejects(() => m.create_customer({ name: 'A' }), /điện thoại/);
    });
    it('trùng SĐT → chặn', async () => {
        const m = makeSaleman({ existingPhone: '0979578211' });
        await assert.rejects(() => m.create_customer({ name: 'A', contact_number: '0979578211' }), /đã tồn tại/);
    });
});

describe('R-BE-4 · bt.saleman.customers — lọc nhóm KH + group_list', () => {
    function withCapture(m, custs = []) {
        let captured = null;
        m.first = async () => null; // saleman không có nhóm riêng (mặc định)
        m.db.getModel('wh.customer').search = async (d, o) => { captured = { d, o }; return custs; };
        return () => captured;
    }
    it('opts.group_id → join sale.customer.group.member (alias gm0) + domain; trả group_list [{id,name}]', async () => {
        const m = makeSaleman({
            groupMembers: [
                { customer_group: 5, customer_group_name: 'GT - Tiệm tạp hóa' },
                { customer_group: 9, customer_group_name: 'Kênh truyền thống' },
            ],
        });
        const cap = withCapture(m, [{ id: 100, name: 'KH A', code: 'KHA' }]);
        const res = await m.customers([], { group_id: 5 });
        const c = cap();
        assert.ok(c.o.joins.some((j) => j.to === 'sale.customer.group.member' && j.as === 'gm0'));
        assert.ok(c.d.some((x) => Array.isArray(x) && x[0] === 'gm0.customer_group' && x[2] === 5));
        assert.ok(!('group_id' in c.o)); // không lọt xuống wh.customer.search
        assert.deepEqual(res[0].groups, ['GT - Tiệm tạp hóa', 'Kênh truyền thống']);
        assert.deepEqual(res[0].group_list, [{ id: 5, name: 'GT - Tiệm tạp hóa' }, { id: 9, name: 'Kênh truyền thống' }]);
    });
    it('không group_id + không nhóm toàn cục → KHÔNG thêm join nhóm', async () => {
        const m = makeSaleman({});
        const cap = withCapture(m);
        await m.customers([], {});
        assert.equal(cap().o.joins.filter((j) => j.to === 'sale.customer.group.member').length, 0);
    });
    it('chip_group + nhóm toàn cục (saleman.customer_group) → AND 2 join alias riêng gm0/gm1', async () => {
        const m = makeSaleman({});
        let captured = null;
        m.first = async () => ({ id: 7, customer_group: 3 }); // saleman có nhóm toàn cục 3
        m.db.getModel('wh.customer').search = async (d, o) => { captured = { d, o }; return []; };
        await m.customers([], { group_id: 5 });
        const gm = captured.o.joins.filter((j) => j.to === 'sale.customer.group.member');
        assert.equal(gm.length, 2);
        assert.ok(captured.d.some((x) => x[0] === 'gm0.customer_group' && x[2] === 5));
        assert.ok(captured.d.some((x) => x[0] === 'gm1.customer_group' && x[2] === 3));
    });
    it('chip_group TRÙNG nhóm toàn cục → chỉ 1 join (không nhân đôi)', async () => {
        const m = makeSaleman({});
        let captured = null;
        m.first = async () => ({ id: 7, customer_group: 5 });
        m.db.getModel('wh.customer').search = async (d, o) => { captured = { d, o }; return []; };
        await m.customers([], { group_id: 5 });
        assert.equal(captured.o.joins.filter((j) => j.to === 'sale.customer.group.member').length, 1);
    });
});

describe('R-BE-4 · bt.saleman.customer_groups (chỉ phân khúc, KHÔNG đổ hết)', () => {
    // Rổ trộn: kênh GT/MT/KA/NB + sỉ BTNET + BĐT tỉnh (000010) + NPP con (GT_NPP_DNI).
    const allGroups = [
        { id: 1, code: 'GT', name: 'Kênh truyền thống' },
        { id: 2, code: 'MT', name: 'Kênh siêu thị' },
        { id: 3, code: 'KA', name: 'Key Account' },
        { id: 4, code: 'NB', name: 'Kênh nội bộ' },
        { id: 5, code: 'BTNETMC', name: 'BTNET- Sỉ cá nhân' },
        { id: 6, code: 'BTNETSIBUON', name: 'BTNET- Sỉ Buôn' },
        { id: 7, code: '000010', name: 'BĐTP Hà Nội' },     // tỉnh — KHÔNG phải chip
        { id: 8, code: 'GT_NPP_DNI', name: 'GT_NPP_Đồng Nai' }, // NPP con — KHÔNG phải chip
    ];
    it('mặc định: chỉ trả kênh cấp 1 + sỉ (GT/MT/KA/NB/BTNETMC/BTNETSIBUON), loại BĐT tỉnh/NPP con', async () => {
        const m = makeSaleman({ groups: allGroups });
        const r = await m.customer_groups();
        assert.deepEqual(r.map((g) => g.code), ['GT', 'MT', 'KA', 'NB', 'BTNETMC', 'BTNETSIBUON']);
        assert.ok(!r.some((g) => g.code === '000010' || g.code === 'GT_NPP_DNI')); // loại nhóm tỉnh/NPP
    });
    it('theo cấu hình res.setting bt.saleman.segment_groups + giữ ĐÚNG thứ tự cấu hình', async () => {
        const m = makeSaleman({ groups: allGroups, settingsStr: { 'bt.saleman.segment_groups': 'KA, GT' } });
        const r = await m.customer_groups();
        assert.deepEqual(r.map((g) => g.code), ['KA', 'GT']); // đúng thứ tự cấu hình, không phải id/name
    });
});
