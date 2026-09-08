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
            first: async (dom) => {
                const flat = (dom || []).filter(Array.isArray);
                const rIn = (flat.find((x) => x[0] === 'route' && x[1] === 'IN') || [])[2];
                const cEq = (flat.find((x) => x[0] === 'customer' && x[1] === '=') || [])[2];
                return (fx.lines || []).find((l) => l.active !== false && (!rIn || rIn.includes(l.route)) && (cEq == null || l.customer === cEq)) || null;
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
        // 64H — nguồn trạng thái lượt viếng thăm DMS cho cờ checkout_today/đang thăm
        'rt.visit': { search: async () => fx.visits || [] },
        'sale.customer.group.member': {
            // Lọc theo customer_group IN (dùng cho _segment_customer_ids); call per-customer (group_list)
            // không có filter này → trả toàn bộ groupMembers (giữ hành vi test cũ).
            search: async (dom) => {
                const cgIn = ((dom || []).filter(Array.isArray).find((x) => x[0] === 'customer_group' && x[1] === 'IN') || [])[2];
                let rows = fx.groupMembers || [];
                if (cgIn) rows = rows.filter((m) => cgIn.includes(m.customer_group));
                return rows;
            },
            write: async (a) => { (fx._memberWrites = fx._memberWrites || []).push(a); return a; },
            remove: async (d) => { (fx._memberRemoves = fx._memberRemoves || []).push(d); return 1; },
        },
        // columns/tableName cần cho base Model resolve quan hệ field customer_group → sale.customer.group.
        // search tôn trọng filter id IN / code IN (resolve ref phân khúc → group id).
        'sale.customer.group': {
            first: async (d) => {
                const [field, , value] = d[0];
                return (fx.groups || []).find((g) => String(g[field]) === String(value)) || null;
            },
            search: async (dom) => {
                const flat = (dom || []).filter(Array.isArray);
                const codes = (flat.find((x) => x[0] === 'code' && x[1] === 'IN') || [])[2];
                const ids = (flat.find((x) => x[0] === 'id' && x[1] === 'IN') || [])[2];
                return (fx.groups || []).filter((g) => {
                    if (!codes && !ids) return true;
                    return (codes && codes.includes(g.code)) || (ids && ids.includes(g.id));
                });
            },
            columns: ['id', 'code', 'name'], tableName: 'sale_customer_group',
        },
        'res.address': {
            find_or_create: async (a) => { fx._addr = a; return { id: 99 }; },
            write: async (a) => { fx._addrWrite = a; return a; },
        },
        'res.sequence': {
            // Mô phỏng đúng numeral: chỉ pad zero khi format spec chứa '0'; '#' KHÔNG pad.
            // (Bug trước đây: dùng {sequence:#####} → thực tế sinh 'VNP1' thay vì 'VNP00001'.)
            generate: async (def, _data) => {
                fx._seqDef = def;
                const n = (fx._seqCounter = (fx._seqCounter || 0) + 1);
                return def.format.replace(/\{sequence:([^}]+)\}/, (_, spec) => {
                    const zeros = (spec.match(/0/g) || []).length;
                    return zeros > 0 ? String(n).padStart(zeros, '0') : String(n);
                });
            },
        },
        'rt.customer.ext': {
            first: async () => fx.extExisting || null,
            write: async (a) => { fx._extWrite = a; return Object.assign({ id: 1 }, a); },
            upsert_by_customer: async (customer, fields) => {
                const d = Object.assign({}, fields, { customer });
                if (fx.extExisting) d.id = fx.extExisting.id;
                else { if (d.status == null) d.status = 'active'; if (d.coords_untrusted == null) d.coords_untrusted = false; }
                fx._extWrite = d; return Object.assign({ id: 1 }, d);
            },
            search: async () => fx.extRows || [],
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
        // 64H — pilot-only check-in (không có rt_visit) không có khái niệm check-out → coi ĐÃ thăm
        assert.equal(c115.checkout_today, true);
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
        const m = makeSaleman({
            newCode: 'KH001850', newName: 'Tạp hoá Minh Hiền',
            groups: [{ id: 2, code: 'BTNETSIBUON', name: 'Sỉ buôn' }],
            settingsStr: { 'bt.saleman.segments': JSON.stringify({ N2: ['BTNETSIBUON'] }) },
        });
        const r = await m.create_customer({ name: 'Tạp hoá Minh Hiền', contact_number: '0979578211', ward_id: 4567, address_raw: 'Mạn Lạn', contact_name: 'Chị Hiền', segment: 'N2' });
        assert.equal(r.id, 1850);
        assert.equal(m._fx._written.created_by_saleman, 7);
        assert.equal(m._fx._written.address, 99);            // gắn res.address
        assert.equal(m._fx._addr.ward_id, 4567);             // dựng địa chỉ từ ward_id
        assert.ok(!('nhom_member' in m._fx._written));        // realign: KHÔNG còn set nhom_member
        assert.ok(!('lat' in m._fx._written));                // toạ độ ở res.address, không ở customer
    });
    it('toạ độ GPS ghi vào rt_customer_ext (per-KH, nguồn sale_gps), TUYỆT ĐỐI không ghi res_address', async () => {
        const m = makeSaleman({
            newCode: 'KH001850',
            groups: [{ id: 2, code: 'BTNETSIBUON', name: 'Sỉ buôn' }],
            settingsStr: { 'bt.saleman.segments': JSON.stringify({ N2: ['BTNETSIBUON'] }) },
        });
        const r = await m.create_customer({ name: 'A', contact_number: '0912', ward_id: 4567, address_raw: 'X', lat: 21.5, lng: 105.5, contact_name: 'Chị Hiền', segment: 'N2' });
        assert.equal(r.lat, 21.5);
        // res_address DÙNG CHUNG nhiều KH — ghi lat/lng vào đây là đè toạ độ cả loạt KH khác
        assert.equal(m._fx._addrWrite, undefined);
        assert.equal(m._fx._extWrite.customer, 1850);
        assert.equal(m._fx._extWrite.lat, 21.5);
        assert.equal(m._fx._extWrite.lng, 105.5);
        assert.equal(m._fx._extWrite.coords_source, 'sale_gps');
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
    it("08/09 · member_source='vnpost' → Mã KH = Mã điểm VNPOST App gửi (external_code); thiếu/sai/trùng → lỗi rõ; KHÔNG sinh VNP#####", async () => {
        const mk = () => makeSaleman({
            groups: [{ id: 2, code: 'BTNETSIBUON', name: 'Sỉ buôn' }],
            settingsStr: { 'bt.saleman.segments': JSON.stringify({ N2: ['BTNETSIBUON'] }) },
        });
        const base = { name: 'KH VNP', contact_number: '0900000001', ward_id: 1, address_raw: 'X', contact_name: 'Anh A', segment: 'N2', member_source: 'vnpost' };
        await assert.rejects(() => mk().create_customer(base), /bắt buộc có Mã điểm VNPOST/);
        await assert.rejects(() => mk().create_customer(Object.assign({}, base, { external_code: '12' })), /6 chữ số/);
        const m = mk();
        const r = await m.create_customer(Object.assign({}, base, { external_code: '445250.ha' }));
        assert.equal(m._fx._written.code, '445250.HA'); // Mã KH = mã điểm (in hoa), không qua res.sequence
        assert.equal(m._fx._seqDef, undefined);
        assert.equal(m._fx._extWrite.pos_type, 'vnpost');
        assert.equal(m._fx._extWrite.external_code, '445250.HA');
        assert.equal(r.id, 1850);
        // pos_type='vnpost' (không member_source) cũng theo quy tắc này; mã đã là Mã KH của KH khác → lỗi
        const m2 = mk();
        m2.db.getModel('wh.customer').first = async (d) => (d[0][0] === 'code' ? { code: d[0][2], name: 'Đã có' } : null);
        await assert.rejects(() => m2.create_customer(Object.assign({}, base, { member_source: undefined, pos_type: 'vnpost', external_code: '445250' })), /đã dùng cho KH/);
    });
    it("member_source='regular' → KHÔNG truyền code, wh.customer tự sinh theo rule mặc định", async () => {
        const m = makeSaleman({
            groups: [{ id: 2, code: 'BTNETSIBUON', name: 'Sỉ buôn' }],
            settingsStr: { 'bt.saleman.segments': JSON.stringify({ N2: ['BTNETSIBUON'] }) },
        });
        m.db.getModel('wh.customer').count = async () => 0;
        await m.create_customer({
            name: 'KH Thường', contact_number: '0900000002', ward_id: 1, address_raw: 'X',
            contact_name: 'Anh B', segment: 'N2', member_source: 'regular',
        });
        assert.ok(!('code' in m._fx._written), 'regular: code KHÔNG được truyền vào wh.customer.write');
        assert.equal(m._fx._seqDef, undefined, 'regular: KHÔNG gọi res.sequence.generate');
    });
    it('thiếu member_source → coi như regular (mặc định), KHÔNG truyền code', async () => {
        const m = makeSaleman({
            groups: [{ id: 2, code: 'BTNETSIBUON', name: 'Sỉ buôn' }],
            settingsStr: { 'bt.saleman.segments': JSON.stringify({ N2: ['BTNETSIBUON'] }) },
        });
        m.db.getModel('wh.customer').count = async () => 0;
        await m.create_customer({
            name: 'KH X', contact_number: '0900000003', ward_id: 1, address_raw: 'X',
            contact_name: 'Anh C', segment: 'N2',
        });
        assert.ok(!('code' in m._fx._written));
        assert.equal(m._fx._seqDef, undefined);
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

describe('R-BE-4 · bt.saleman.customer_groups (4 rổ N1–N4 + Khác)', () => {
    it('luôn trả 5 chip cố định N1/N2/N3/N4 + Khác (KHÔNG đổ nhóm thực)', async () => {
        const m = makeSaleman({});
        const r = await m.customer_groups();
        assert.deepEqual(r.map((g) => g.id), ['N1', 'N2', 'N3', 'N4', 'KHAC']);
        assert.equal(r[4].name, 'Khác');
    });
});

describe('R-BE-4 · bt.saleman.customers — lọc theo PHÂN KHÚC (segment N1–N4 / Khác)', () => {
    // cfg: N1 = {KA}, N2 = {GT, GT_TTH}. Thành viên: KH thuộc nhóm nào.
    const groups = [
        { id: 1, code: 'GT', name: 'GT' }, { id: 2, code: 'GT_TTH', name: 'GT_TTH' },
        { id: 3, code: 'KA', name: 'KA' }, { id: 4, code: 'MT', name: 'MT' },
    ];
    const groupMembers = [
        { customer: 100, customer_group: 3 }, // KH100 ∈ KA → N1
        { customer: 101, customer_group: 1 }, // KH101 ∈ GT → N2
        { customer: 102, customer_group: 2 }, // KH102 ∈ GT_TTH → N2
        { customer: 103, customer_group: 4 }, // KH103 ∈ MT → không thuộc N1/N2 → Khác
    ];
    const cfg = { settingsStr: { 'bt.saleman.segments': JSON.stringify({ N1: ['KA'], N2: ['GT', 'GT_TTH'], N3: [], N4: [] }) } };
    function setup(segment) {
        const m = makeSaleman(Object.assign({ groups, groupMembers }, cfg));
        let captured = null;
        m.first = async () => null;
        m.db.getModel('wh.customer').search = async (d, o) => { captured = { d, o }; return []; };
        return { m, cap: () => captured, run: () => m.customers([], { segment }) };
    }
    it('segment N1 → lọc id IN [KH thuộc nhóm KA]', async () => {
        const { run, cap } = setup('N1');
        await run();
        const f = cap().d.find((x) => Array.isArray(x) && x[0] === 'wh_customer.id' && x[1] === 'IN');
        assert.ok(f, 'có domain id IN');
        assert.deepEqual(f[2], [100]); // chỉ KH100 ∈ KA
    });
    it('segment N2 → id IN [KH thuộc GT hoặc GT_TTH]', async () => {
        const { run, cap } = setup('N2');
        await run();
        const f = cap().d.find((x) => Array.isArray(x) && x[0] === 'wh_customer.id' && x[1] === 'IN');
        assert.deepEqual(f[2].sort(), [101, 102]);
    });
    it('segment KHAC → NOT (id IN [KH thuộc N1∪N2]) qua toán tử "!" (ORM không có NOT IN)', async () => {
        const { run, cap } = setup('KHAC');
        await run();
        const d = cap().d;
        assert.ok(d.includes('!'), 'có toán tử phủ định !');
        const f = d.find((x) => Array.isArray(x) && x[0] === 'wh_customer.id' && x[1] === 'IN');
        assert.ok(f, 'có domain id IN (bị ! bọc → NOT IN)');
        assert.deepEqual(f[2].sort(), [100, 101, 102]); // loại KH của N1+N2, còn lại (KH103) = Khác
    });
    it('segment N3 (rổ rỗng) → không KH nào khớp (id = -1)', async () => {
        const { run, cap } = setup('N3');
        await run();
        assert.ok(cap().d.some((x) => Array.isArray(x) && x[0] === 'wh_customer.id' && x[1] === '=' && x[2] === -1));
    });
});

describe('34A · bt.saleman.create_customer — trường mới + phân khúc N1–N4', () => {
    const GROUPS_SEG = [{ id: 2, code: 'BTNETSIBUON', name: 'Sỉ buôn' }];
    const SEG_CFG = JSON.stringify({ N1: ['KA'], N2: ['BTNETSIBUON'], N3: ['BTNETSHOP'], N4: ['BTNETMC'] });

    it('gửi segment N2 + đủ trường mới → KH vào nhóm thực BTNETSIBUON; trường vào ĐÚNG bảng', async () => {
        const m = makeSaleman({
            newCode: 'KH001850',
            groups: GROUPS_SEG,
            settingsStr: { 'bt.saleman.segments': SEG_CFG },
        });
        const r = await m.create_customer({
            name: 'Tạp hoá Minh Hiền', contact_number: '0979578211', ward_id: 4567, address_raw: 'Mạn Lạn',
            segment: 'N2', email: 'shop@x.vn', tax_code: '0101234567',
            contact_name: 'Chị Hiền', zalo_phone: '0979 578 211', zalo_account: 'minhhien', facebook_url: 'fb.com/minhhien',
        });
        assert.equal(r.id, 1850);
        // wh.customer: trường CHUNG
        assert.equal(m._fx._written.email, 'shop@x.vn');
        assert.equal(m._fx._written.tax_code, '0101234567');
        assert.ok(!('segment' in m._fx._written), 'segment không phải cột wh.customer');
        assert.ok(!('zalo_phone' in m._fx._written), 'trường ext không lọt vào wh.customer');
        // rt_customer_ext: trường ĐI TUYẾN (chủ cửa hàng + zalo + fb, đã chuẩn hoá)
        const ext = m._fx._extWrite;
        assert.equal(ext.contact_name, 'Chị Hiền');
        assert.equal(ext.zalo_phone, '0979578211');
        assert.equal(ext.zalo_account, 'minhhien');
        assert.equal(ext.facebook_url, 'https://fb.com/minhhien');
        // nhóm thực: HOÁN ĐỔI qua member (KH mới → chỉ thêm)
        assert.deepEqual(m._fx._memberWrites, [{ customer: 1850, customer_group: 2 }]);
    });

    it('gói gộp C: thiếu Chủ cửa hàng / Nhóm KH → LỖI RÕ (App cũ không gửi 2 trường này sẽ bị chặn — chủ đích)', async () => {
        const m = makeSaleman({ newCode: 'KH001851' });
        await assert.rejects(
            () => m.create_customer({ name: 'A', contact_number: '0912', ward_id: 1, address_raw: 'X', segment: 'N2' }),
            /Vui lòng nhập Chủ cửa hàng/
        );
        await assert.rejects(
            () => m.create_customer({ name: 'A', contact_number: '0912', ward_id: 1, address_raw: 'X', contact_name: 'Chị Hiền' }),
            /Vui lòng chọn Nhóm KH \(N1–N4\)/
        );
        assert.equal(m._fx._written, undefined); // KHÔNG tạo KH
    });

    it('segment N2 nhưng rổ NHIỀU nhóm chưa đánh dấu mặc định → lỗi RÕ RÀNG, KHÔNG tạo KH', async () => {
        const m = makeSaleman({
            groups: GROUPS_SEG,
            settingsStr: { 'bt.saleman.segments': JSON.stringify({ N2: ['BTNETSIBUON', 'GT2023'] }) },
        });
        await assert.rejects(
            () => m.create_customer({ name: 'A', contact_number: '0912', ward_id: 1, segment: 'N2', contact_name: 'Chị Hiền' }),
            /Phân khúc N2 chưa gán nhóm khách hàng mặc định/
        );
        assert.equal(m._fx._written, undefined, 'lỗi phải chặn TRƯỚC khi tạo KH');
    });

    it('email sai định dạng → lỗi (validate nhẹ, chỉ khi có nhập)', async () => {
        const m = makeSaleman({});
        await assert.rejects(
            () => m.create_customer({ name: 'A', contact_number: '0912', ward_id: 1, email: 'sai' }),
            /Email không đúng định dạng/
        );
    });
});

describe('34A · bt.saleman.segments_for_create — danh mục Ô CHỌN (khác chip lọc)', () => {
    it('trả đúng N1–N4, KHÔNG có "Khác"; quyền MOBILE; chip lọc customer_groups giữ nguyên', async () => {
        const m = makeSaleman({});
        const r = await m.segments_for_create();
        assert.deepEqual(r.map((x) => x.id), ['N1', 'N2', 'N3', 'N4']);
        const rtauth = require('../../route/auth');
        assert.equal(m.permissions().segments_for_create, rtauth.MOBILE);
        const chips = await m.customer_groups();
        assert.equal(chips[chips.length - 1].id, 'KHAC'); // chip lọc vẫn có Khác
    });
});

describe('35A · bt.saleman.orders + orders_summary — lọc from/to + tổng khớp danh sách', () => {
    function makeOrders(fx) {
        const spy = {};
        const m = makeSaleman(fx);
        // ghi lại domain + opts gửi vào sale.order.search để kiểm điều kiện lọc
        const base = m.db.getModel('sale.order');
        const origSearch = base.search;
        base.search = async (d, o) => { spy.domains = d; spy.opts = o; return origSearch(d, o); };
        m._spyOrders = spy;
        return m;
    }

    it('orders nhận from/to (yyyy-MM-dd, inclusive) trong options', async () => {
        const m = makeOrders({ orders: [] });
        await m.orders([], { q: '', from: '2026-07-01', to: '2026-07-13' });
        const s = JSON.stringify(m._spyOrders.domains);
        assert.ok(s.includes('created_at",">="'), 'phải có chặn dưới created_at');
        assert.ok(s.includes('created_at","<="'), 'phải có chặn trên created_at');
        // inclusive: chặn trên là CUỐI ngày to
        const upper = m._spyOrders.domains.find((d) => Array.isArray(d) && d[0] === 'created_at' && d[1] === '<=');
        assert.ok(new Date(upper[2]).getHours() === 23, 'to phải là cuối ngày (inclusive)');
    });

    it('orders_summary: cùng bộ lọc (domain + q + from/to), LOẠI đơn huỷ, trả {count, total_value} dạng số', async () => {
        const m = makeOrders({ tierRows: [{ count: '3', total_value: '1500000.500' }] });
        const r = await m.orders_summary([], { q: 'KH00', from: '2026-07-01', to: '2026-07-13' });
        assert.deepEqual(r, { count: 3, total_value: 1500000.5 }); // NUMERIC chuỗi → ép số
        const s = JSON.stringify(m._spyOrders.domains);
        assert.ok(s.includes('created_by'), 'chỉ đơn của chính sale');
        assert.ok(s.includes('"status","<>",31'), 'LOẠI đơn huỷ (QĐ #1)');
        assert.ok(s.includes('created_at'), 'áp from/to như danh sách');
        assert.ok(s.includes('ilike'), 'áp q như danh sách');
    });

    it('orders_summary không có đơn → {count: 0, total_value: 0}; quyền MOBILE', async () => {
        const m = makeOrders({ tierRows: [{ count: null, total_value: null }] });
        const r = await m.orders_summary([], {});
        assert.deepEqual(r, { count: 0, total_value: 0 });
        const rtauth = require('../../route/auth');
        assert.equal(m.permissions().orders_summary, rtauth.MOBILE);
    });
});

describe('35A · bt.saleman.today_route — tổng đơn hôm nay ở CẤP ROUTE', () => {
    it('trả orders_today (số đơn) + orders_value_today (tổng giá trị, loại huỷ); cờ order_today từng KH giữ nguyên', async () => {
        const m = makeSaleman({
            assigns: [{ route: 10, from_date: null, to_date: null }],
            routes: [{ id: 10, unlimited: true, visit_weekdays: [], active: true }],
            lines: [
                { route: 10, customer: 201, weekdays: [], sequence: 1, active: true },
                { route: 10, customer: 202, weekdays: [], sequence: 2, active: true },
            ],
            customers: [{ id: 201, name: 'A', code: 'K201' }, { id: 202, name: 'B', code: 'K202' }],
            // 2 đơn hôm nay của sale: 1 cho KH trong tuyến (201), 1 cho KH ngoài tuyến (999)
            orders: [
                { id: 1, customer: 201, total_cost: 500000, created_at: new Date().toISOString() },
                { id: 2, customer: 999, total_cost: 250000, created_at: new Date().toISOString() },
            ],
        });
        const r = await m.today_route({});
        assert.equal(r.orders_today, 2);                 // TẤT CẢ đơn hôm nay của sale (kể cả ngoài tuyến)
        assert.equal(r.orders_value_today, 750000);
        const byId = {};
        for (const c of r.customers) byId[c.id] = c;
        assert.equal(byId[201].order_today, true);
        assert.equal(byId[202].order_today, false);
    });
});

describe('PHẦN C · bt.saleman.read_order — hết "Exception: Thành công!"', () => {
    function makeRead(fx) {
        const m = makeSaleman(fx);
        m.db.getModel('sale.order').read = async () => fx.orderRows || [];
        m.db.getModel('res.address').findById = async () => ({ id: 1 });
        m.db.getModel('res.address').format_display_text = () => 'Địa chỉ X';
        return m;
    }
    it('đơn không tồn tại → NÉM LỖI RÕ (không trả undefined lặng lẽ)', async () => {
        const m = makeRead({ orderRows: [] });
        await assert.rejects(() => m.read_order(999), /Không tìm thấy đơn hàng/);
    });
    it('đơn của KH THUỘC TUYẾN mình nhưng do NGƯỜI KHÁC tạo → XEM ĐƯỢC', async () => {
        const m = makeRead({
            assigns: [{ saleman: 7, route: 10, from_date: null, to_date: null }],
            lines: [{ route: 10, customer: 201, weekdays: [], active: true }],
            orderRows: [{ id: 55, customer: 201, created_by: 'admin_khac', shipping_address: null }],
        });
        const r = await m.read_order(55);
        assert.equal(r.id, 55);
        assert.equal(r.shipping_address_text, '');
    });
    it('đơn của KH NGOÀI tuyến + người khác tạo → chặn (giữ kiểm soát dữ liệu)', async () => {
        const m = makeRead({
            assigns: [{ saleman: 7, route: 10, from_date: null, to_date: null }],
            lines: [{ route: 10, customer: 201, weekdays: [], active: true }],
            orderRows: [{ id: 56, customer: 999, created_by: 'admin_khac' }],
        });
        await assert.rejects(() => m.read_order(56), /Không tìm thấy đơn hàng/);
    });
    it('đơn do CHÍNH mình tạo → xem được như cũ (không cần kiểm tuyến)', async () => {
        const m = makeRead({ orderRows: [{ id: 57, customer: 999, created_by: 'sale7', shipping_address: null }] });
        const r = await m.read_order(57);
        assert.equal(r.id, 57);
    });
});


describe('64H · bt.saleman.today_route cờ checkout_today — lượt ĐÃ ĐÓNG (mọi outcome) phải hết "đang thăm"', () => {
    function fx(visits, checkins) {
        return {
            assigns: [{ route: 10, from_date: null, to_date: null }],
            routes: [{ id: 10, unlimited: false, visit_weekdays: [], active: true }],
            lines: [
                { route: 10, customer: 115, weekdays: [], sequence: 1, active: true },
                { route: 10, customer: 116, weekdays: [], sequence: 2, active: true },
                { route: 10, customer: 117, weekdays: [], sequence: 3, active: true },
                { route: 10, customer: 118, weekdays: [], sequence: 4, active: true },
            ],
            customers: [{ id: 115 }, { id: 116 }, { id: 117 }, { id: 118 }],
            visits,
            checkins,
        };
    }

    it('visit DONE mọi outcome (normal/auto_closed/store_closed) → checkin+checkout=true, đếm vào visited', async () => {
        const m = makeSaleman(fx([
            { customer: 115, status: 2, outcome: 'normal' },
            { customer: 116, status: 2, outcome: 'auto_closed' },
            { customer: 117, status: 2, outcome: 'store_closed' },
        ], [{ customer_id: 115 }, { customer_id: 116 }, { customer_id: 117 }]));
        const r = await m.today_route({ date: '2026-06-01' });
        for (const id of [115, 116, 117]) {
            const c = r.customers.find((x) => x.id === id);
            assert.equal(c.checkin_today, true, `KH ${id} checkin`);
            assert.equal(c.checkout_today, true, `KH ${id} checkout (outcome không ảnh hưởng)`);
        }
        assert.equal(r.visited, 3, 'visited = số KH đã đóng lượt');
    });

    it('visit IN_PROGRESS thật → checkin=true, checkout=false (đang thăm), KHÔNG đếm visited', async () => {
        const m = makeSaleman(fx(
            [{ customer: 115, status: 1 }],
            [{ customer_id: 115 }]
        ));
        const r = await m.today_route({ date: '2026-06-01' });
        const c = r.customers.find((x) => x.id === 115);
        assert.equal(c.checkin_today, true);
        assert.equal(c.checkout_today, false);
        assert.equal(r.visited, 0);
    });

    it('visit từ rt_visit nhưng bridge checkin thiếu → checkin_today vẫn true (hợp nhất 2 nguồn)', async () => {
        const m = makeSaleman(fx([{ customer: 115, status: 2, outcome: 'normal' }], []));
        const r = await m.today_route({ date: '2026-06-01' });
        const c = r.customers.find((x) => x.id === 115);
        assert.equal(c.checkin_today, true);
        assert.equal(c.checkout_today, true);
        assert.equal(r.visited, 1);
    });

    it('visit HỦY (status 9) → không tính checkin từ rt_visit (giữ nguyên nghĩa cũ)', async () => {
        const m = makeSaleman(fx([{ customer: 118, status: 9 }], []));
        const r = await m.today_route({ date: '2026-06-01' });
        const c = r.customers.find((x) => x.id === 118);
        assert.equal(c.checkin_today, false);
        assert.equal(c.checkout_today, false);
    });

    it('soft-fail: không có model rt.visit (deploy thiếu module route) → hành vi cũ, checkout = checkin', async () => {
        const m = makeSaleman(fx(undefined, [{ customer_id: 115 }]));
        // makeSaleman luôn có mock rt.visit → giả lập thiếu bằng cách ném lỗi
        const origin = m.db.getModel;
        m.db.getModel = (n) => { if (n === 'rt.visit') throw new Error('no model'); return origin(n); };
        const r = await m.today_route({ date: '2026-06-01' });
        const c = r.customers.find((x) => x.id === 115);
        assert.equal(c.checkin_today, true);
        assert.equal(c.checkout_today, true);
        assert.equal(r.visited, 1);
    });
});
