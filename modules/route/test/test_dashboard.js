const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { pctDelta, metric, isOnline, ranges } = require('../lib/dashboard');
const RtDashboard = require('../models/rt.dashboard');

describe('E-BE-8A · lib/dashboard', () => {
    it('pctDelta + metric', () => {
        assert.deepEqual(pctDelta(120, 100), { delta: 20, pct: 20 });
        assert.deepEqual(pctDelta(5, 0), { delta: 5, pct: 100 });
        assert.deepEqual(pctDelta(0, 0), { delta: 0, pct: 0 });
        const m = metric(150, 100);
        assert.equal(m.value, 150); assert.equal(m.prev, 100); assert.equal(m.pct, 50);
    });
    it('isOnline theo ngưỡng', () => {
        assert.equal(isOnline(new Date(Date.now() - 5 * 60000), 900), true);
        assert.equal(isOnline(new Date(Date.now() - 20 * 60000), 900), false);
        assert.equal(isOnline(null, 900), false);
    });
    it('ranges có đủ today/yesterday/month/last_month', () => {
        const r = ranges('2026-06-03T10:00:00+07:00');
        assert.ok(r.today.from && r.yesterday.from && r.month.from && r.last_month.from);
    });
});

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeDash(fx = {}) {
    const models = {
        'sale.order': {
            STATUS: { CANCELED: 90 },
            search: async (d, o) => {
                if (o && o.fields && o.fields[0] && o.fields[0].func === 'COUNT') {
                    return [{ orders: fx.orders || 0, doanh_so: fx.doanh_so || 0, doanh_thu: fx.doanh_thu || 0, thanh_toan: fx.thanh_toan || 0 }];
                }
                return fx.orderRows || [];
            },
        },
        'wh.customer': { count: async () => fx.cust || 0, search: async () => fx.custRows || [] },
        'res.setting': { readInt: async (id, def) => (id === 'route.staff_online_threshold_min' ? 15 : def) },
        'rt.track': { search: async () => fx.tracks || [] },
    };
    const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; } };
    const m = new RtDashboard(db);
    m.context = { user: { id: 1, admin: true } };
    return m;
}

describe('E-BE-8A · rt.dashboard.summary', () => {
    it('trả 2 khối × 6 chỉ số có value/pct', async () => {
        const m = makeDash({ orders: 10, doanh_so: 5000000, doanh_thu: 4800000, thanh_toan: 3000000, cust: 139 });
        const r = await m.summary({});
        assert.ok(r.today && r.month);
        assert.equal(r.today.orders.value, 10);
        assert.equal(r.today.doanh_so.value, 5000000);
        assert.equal(r.today.customers.value, 139);
        assert.equal(typeof r.today.doanh_so.pct, 'number');
        // 6 chỉ số
        assert.deepEqual(Object.keys(r.month).sort(), ['customers', 'customers_new', 'doanh_so', 'doanh_thu', 'orders', 'thanh_toan'].sort());
    });
    it('thiếu sale.order → đơn=0, vẫn trả KH', async () => {
        const m = makeDash({ cust: 50 });
        m.db.getModel('sale.order').search = async () => { throw new Error('no sale_order'); };
        const r = await m.summary({});
        assert.equal(r.today.orders.value, 0);
        assert.equal(r.today.customers.value, 50);
    });
});

describe('E-BE-8A · rt.dashboard.order_locations', () => {
    it('lọc đơn có toạ độ, đếm có/không', async () => {
        const m = makeDash({
            orderRows: [{ id: 1, code: 'DH1', customer: 5, total_cost: 100 }, { id: 2, code: 'DH2', customer: 6, total_cost: 200 }],
            custRows: [{ id: 5, name: 'KH A', address_lat: 21, address_lng: 105 }, { id: 6, name: 'KH B' }],
        });
        const r = await m.order_locations({});
        assert.equal(r.total, 2);
        assert.equal(r.with_coords, 1);
        assert.equal(r.no_coords, 1);
        assert.equal(r.points[0].code, 'DH1');
    });
});

describe('E-BE-8A · rt.dashboard.staff_locations', () => {
    it('đếm online/offline theo ngưỡng 15 phút', async () => {
        const m = makeDash({
            tracks: [
                { saleman: 7, saleman_name: 'NV A', lat: 21, lng: 105, at: new Date(), speed: 3 },
                { saleman: 8, saleman_name: 'NV B', lat: 21.1, lng: 105.1, at: new Date(Date.now() - 60 * 60000), speed: 0 },
            ],
        });
        const r = await m.staff_locations({});
        assert.equal(r.staff.length, 2);
        assert.equal(r.online, 1);
        assert.equal(r.offline, 1);
        assert.equal(r.threshold_min, 15);
    });
});
