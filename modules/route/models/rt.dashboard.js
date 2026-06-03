const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { metric, ranges, isOnline } = require('../lib/dashboard');

/**
 * rt.dashboard — Dashboard tổng hợp (E-BE-8A). Model service (không bảng).
 * Tái dùng sale.order + wh.customer + rt.track. Chỉ số đơn hàng degrade khi thiếu sale_order.
 */
class RtDashboard extends Model {
    constructor(db) {
        super('rt_dashboard', { id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' } }, db);
        this.name = 'rt.dashboard';
    }
    async _drop() {}
    async _create_table() {}
    async sync() {}
    async init() {}

    permissions() {
        return {
            read: auth.VIEW.id,
            summary: auth.VIEW,
            order_locations: auth.VIEW,
            staff_locations: auth.MONITOR,
        };
    }

    async _safe(fn, fallback) {
        try { return await fn(); } catch (e) {
            if (this.log) this.log.warn({ err: e.message, model: 'rt.dashboard' }, 'soft-fail');
            return fallback;
        }
    }

    /** 6 chỉ số thô trong kỳ [from,to]. Đơn hàng degrade 0 nếu thiếu sale_order. */
    async _metrics(from, to) {
        const m = { orders: 0, doanh_so: 0, doanh_thu: 0, thanh_toan: 0, customers_total: 0, customers_new: 0 };
        await this._safe(async () => {
            const Order = this.db.getModel('sale.order');
            const rs = await Order.search(
                [['created_at', '>=', from], ['created_at', '<=', to], ['status', '<>', Order.STATUS.CANCELED]],
                { fields: [
                    { col: 'id', func: 'COUNT', as: 'orders' },
                    { col: 'total_cost', func: 'SUM', as: 'doanh_so' },
                    { col: 'total_receivable', func: 'SUM', as: 'doanh_thu' },
                    { col: 'received', func: 'SUM', as: 'thanh_toan' },
                ], orderBy: [] });
            if (rs[0]) {
                m.orders = parseInt(rs[0].orders) || 0;
                m.doanh_so = Number(rs[0].doanh_so) || 0;
                m.doanh_thu = Number(rs[0].doanh_thu) || 0;
                m.thanh_toan = Number(rs[0].thanh_toan) || 0;
            }
        });
        await this._safe(async () => {
            const Cust = this.db.getModel('wh.customer');
            m.customers_total = await Cust.count([['created_at', '<=', to]]);
            m.customers_new = await Cust.count([['created_at', '>=', from], ['created_at', '<=', to]]);
        });
        return m;
    }

    async _block(period, prev) {
        const cur = await this._metrics(period.from, period.to);
        const prv = await this._metrics(prev.from, prev.to);
        return {
            orders: metric(cur.orders, prv.orders),
            doanh_so: metric(cur.doanh_so, prv.doanh_so),
            doanh_thu: metric(cur.doanh_thu, prv.doanh_thu),
            thanh_toan: metric(cur.thanh_toan, prv.thanh_toan),
            customers: metric(cur.customers_total, prv.customers_total),
            customers_new: metric(cur.customers_new, prv.customers_new),
        };
    }

    /** §T-8A.1 — 2 khối hôm nay/tháng này × 6 chỉ số + so kỳ trước. */
    async summary(arg) {
        const r = ranges();
        return {
            today: await this._block(r.today, r.yesterday),
            month: await this._block(r.month, r.last_month),
        };
    }

    /** §T-8A.2 — Vị trí đơn hôm nay (toạ độ từ res.address của KH). */
    async order_locations(arg) {
        const r = ranges();
        return this._safe(async () => {
            const Order = this.db.getModel('sale.order');
            const orders = await Order.search(
                [['created_at', '>=', r.today.from], ['created_at', '<=', r.today.to], ['status', '<>', Order.STATUS.CANCELED]],
                { fields: ['id', 'code', 'customer', 'total_cost'], limit: 2000 });
            const custIds = [...new Set(orders.map((o) => o.customer))];
            const Cust = this.db.getModel('wh.customer');
            const custs = custIds.length ? await Cust.search([['id', 'IN', custIds]], { includes: ['address'], fields: ['*', 'address.lat', 'address.lng'] }) : [];
            const byId = {};
            for (const c of custs) byId[c.id] = c;
            const points = [];
            let no_coords = 0;
            for (const o of orders) {
                const c = byId[o.customer] || {};
                const lat = (c.address_lat != null) ? c.address_lat : c.lat;
                const lng = (c.address_lng != null) ? c.address_lng : c.lng;
                if (lat != null && lng != null) points.push({ order_id: o.id, code: o.code, lat, lng, customer_name: c.name, total_cost: o.total_cost });
                else no_coords += 1;
            }
            return { points, total: orders.length, with_coords: points.length, no_coords };
        }, { points: [], total: 0, with_coords: 0, no_coords: 0 });
    }

    /** §T-8A.3 — Vị trí NV real-time (rt.track mới nhất) + online/offline. */
    async staff_locations(arg) {
        const Setting = this.db.getModel('res.setting');
        const thrMin = await Setting.readInt('route.staff_online_threshold_min', 15);
        const Track = this.db.getModel('rt.track');
        const rows = await Track.search([], {
            distinct_on: 'saleman', orderBy: ['saleman', 'at', 'DESC'],
            includes: ['saleman'], fields: ['*', 'saleman.name'],
        });
        const now = new Date();
        let online = 0;
        const staff = rows.map((t) => {
            const on = isOnline(t.at, thrMin * 60, now);
            if (on) online += 1;
            return { saleman: t.saleman, name: t.saleman_name || ('NV ' + t.saleman), lat: t.lat, lng: t.lng, last_at: t.at, online: on, speed: t.speed };
        });
        return { staff, online, offline: staff.length - online, threshold_min: thrMin };
    }
}

module.exports = RtDashboard;
