const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { isCustomerInSalemanRoute, customersOfSaleman, routeCustomersByDay, routesOfCustomer } = require('../lib/route_membership');
const RtMobile = require('../models/rt.mobile');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function makeDb(fx) {
    const models = {
        'rt.route.assignment': { search: async () => fx.assigns || [] },
        'rt.route': { search: async () => fx.routes || [] },
        'rt.route.line': {
            search: async (d) => {
                const flat = (d || []).filter(Array.isArray);
                const rIn = (flat.find((x) => x[0] === 'route' && x[1] === 'IN') || [])[2];
                const cEq = (flat.find((x) => x[0] === 'customer' && x[1] === '=') || [])[2];
                return (fx.lines || []).filter((l) => l.active !== false
                    && (!rIn || rIn.includes(l.route))
                    && (cEq == null || l.customer === cEq));
            },
            first: async (d) => {
                const flat = (d || []).filter(Array.isArray);
                const rIn = (flat.find((x) => x[0] === 'route' && x[1] === 'IN') || [])[2];
                const cEq = (flat.find((x) => x[0] === 'customer' && x[1] === '=') || [])[2];
                return (fx.lines || []).find((l) => l.active !== false
                    && (!rIn || rIn.includes(l.route))
                    && (cEq == null || l.customer === cEq)) || null;
            },
        },
        'user': { search: async () => fx.users || [] },
    };
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; },
    };
}

describe('PHẦN A · route_membership — nguồn sự thật rt.* (KHÔNG đọc bt_saleman_route)', () => {
    const fx = {
        assigns: [{ saleman: 7, route: 10, from_date: null, to_date: null }],
        routes: [{ id: 10, unlimited: false, visit_weekdays: [], active: true }],
        lines: [
            { route: 10, customer: 201, weekdays: [2], sequence: 1, active: true },
            { route: 10, customer: 202, weekdays: [3], sequence: 2, active: true },
            { route: 10, customer: 203, weekdays: [], sequence: 3, active: false }, // line tắt → không tính
        ],
    };

    it('TÁI HIỆN BUG: KH có trong rt_route_line nhưng KHÔNG có trong bt_saleman_route → guard PHẢI true', async () => {
        // makeDb KHÔNG có model bt.saleman.route — nếu helper lỡ gọi bảng cũ sẽ throw 'no bt.saleman.route'
        assert.equal(await isCustomerInSalemanRoute(makeDb(fx), 7, 201), true);
    });
    it('guard KHÔNG giới hạn theo THỨ: KH lịch T3 (202) hôm nay vẫn hợp lệ', async () => {
        assert.equal(await isCustomerInSalemanRoute(makeDb(fx), 7, 202), true);
    });
    it('KH không thuộc tuyến nào của sale → false (guard vẫn chặn đúng)', async () => {
        assert.equal(await isCustomerInSalemanRoute(makeDb(fx), 7, 999), false);
    });
    it('assignment HẾT hiệu lực → false', async () => {
        const fx2 = Object.assign({}, fx, { assigns: [{ saleman: 7, route: 10, from_date: null, to_date: '2020-01-01' }] });
        assert.equal(await isCustomerInSalemanRoute(makeDb(fx2), 7, 201), false);
    });
    it('customersOfSaleman (K2): distinct KH mọi ngày, chỉ line active', async () => {
        assert.deepEqual((await customersOfSaleman(makeDb(fx), 7)).sort(), [201, 202]);
    });
    it('routeCustomersByDay (dashboard): đếm đúng theo thứ + khớp cách chiếu của today_route', async () => {
        const c2 = await routeCustomersByDay(makeDb(fx), 2);
        assert.equal(c2[7], 1); // T2: chỉ KH 201
        const c3 = await routeCustomersByDay(makeDb(fx), 3);
        assert.equal(c3[7], 1); // T3: chỉ KH 202
    });
    it('routesOfCustomer (panel): mã tuyến + NV phụ trách + thứ', async () => {
        const fx2 = Object.assign({}, fx, {
            routes: [{ id: 10, code: 'T01', name: 'Tuyến 1', unlimited: false, visit_weekdays: [], active: true }],
            users: [{ id: 7, name: 'CVKD Bình' }],
        });
        const r = await routesOfCustomer(makeDb(fx2), 201);
        assert.equal(r[0].code, 'T01');
        assert.equal(r[0].staff, 'CVKD Bình');
        assert.equal(r[0].day_of_week, 2);
    });
});

describe('PHẦN A · guard customer_request_edit đọc rt.* — hàng đợi duyệt không còn rỗng', () => {
    function makeMobile(fx) {
        const spy = { draftWrites: [] };
        const models = {
            'rt.customer.draft': {
                first: async () => null,
                write: async (a) => { spy.draftWrites.push(a); return Object.assign({ id: 88 }, a); },
            },
            'rt.route.assignment': { search: async () => fx.assigns || [] },
            'rt.route.line': {
                first: async (d) => {
                    const flat = (d || []).filter(Array.isArray);
                    const rIn = (flat.find((x) => x[0] === 'route' && x[1] === 'IN') || [])[2];
                    const cEq = (flat.find((x) => x[0] === 'customer' && x[1] === '=') || [])[2];
                    return (fx.lines || []).find((l) => l.active !== false && (!rIn || rIn.includes(l.route)) && l.customer === cEq) || null;
                },
            },
            'rt.customer.ext': {
                first: async () => fx.ext !== undefined ? fx.ext : { id: 4, customer: 115, contact_name: 'Chị Hiền' },
                _customer_segment: async () => (fx.segment !== undefined ? fx.segment : 'N3'),
            },
        };
        const m = new RtMobile({
            pool: {}, app: { logger, getContext: () => ({}) },
            getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; },
        });
        m.context = { user: { id: 7 } };
        m._spy = spy;
        return m;
    }
    const IN_ROUTE = {
        assigns: [{ saleman: 7, route: 10, from_date: null, to_date: null }],
        lines: [{ route: 10, customer: 115, weekdays: [2], active: true }],
    };

    it('TÁI HIỆN BUG: KH trong rt.* (bt_saleman_route rỗng) → draft PHẢI được tạo', async () => {
        const m = makeMobile(IN_ROUTE);
        const r = await m.customer_request_edit({ client_uuid: 'e1', customer: 115, changes: { contact_number: '0911' } });
        assert.equal(r.status, 0);
        assert.equal(m._spy.draftWrites.length, 1); // hàng đợi duyệt CÓ yêu cầu
    });
    it('KH ngoài tuyến → vẫn chặn', async () => {
        const m = makeMobile({ assigns: IN_ROUTE.assigns, lines: [] });
        await assert.rejects(() => m.customer_request_edit({ client_uuid: 'e2', customer: 115, changes: {} }), /không thuộc tuyến/);
    });
});
