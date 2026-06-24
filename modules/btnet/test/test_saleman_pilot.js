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
        'res.setting': { readInt: async (id, def) => (fx.settings && fx.settings[id] != null ? fx.settings[id] : def) },
        'bt.saleman.route': { search: async () => fx.routeLines || [] },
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
        'sale.customer.group.member': { search: async () => [] },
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
            routeLines: [{ customer_id: 115, sequence: 1 }, { customer_id: 116, sequence: 2 }],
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
        const m = makeSaleman({ routeLines: [] });
        const r = await m.today_route({ date: '2026-06-01' });
        assert.deepEqual(r.customers, []);
        assert.equal(r.total, 0);
    });
});

describe('R-BE-2 · bt.saleman.routes', () => {
    it('list theo day_of_week + customer_count', async () => {
        const m = makeSaleman({});
        m.db.getModel('bt.saleman.route').search = async () => [
            { day_of_week: 2, customer_count: '32' }, { day_of_week: 3, customer_count: '27' },
        ];
        const r = await m.routes();
        assert.equal(r[0].name, 'T2');
        assert.equal(r[0].customer_count, 32);
        assert.equal(r[1].customer_count, 27);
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
