const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');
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
            monitor_board: auth.MONITOR,
            checkin_points: auth.MONITOR,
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
            // Toạ độ per-KH (rt_customer_ext) phủ lên address — marker đơn hàng trên bản đồ.
            try {
                await this.db.getModel('rt.customer.ext').overlay_coords(custs);
            } catch (e) { /* thiếu model → dùng address */ }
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

    /**
     * §Phase 1 — Bảng giám sát CVKD theo ngày: vị trí + online + viếng thăm (KH/TH) + đơn (TH) + doanh số (TH).
     * KH (kế hoạch) = số điểm bán trong tuyến hôm nay (bt_saleman_route theo thứ).
     * TH (thực hiện) = check-in DISTINCT KH hôm nay (bt_saleman_checkin). Đơn/Doanh số = sale.order hôm nay.
     * Phase 1: chỉ liệt kê CVKD ĐÃ có vị trí (rt_track). Danh sách đầy đủ + pin = Phase 2.
     */
    async monitor_board() {
        const r = ranges();
        const start = r.today.from;
        const end = r.today.to;
        const dow = moment().isoWeekday() + 1; // 2..8 (T2..CN), khớp bt_saleman_route

        const Setting = this.db.getModel('res.setting');
        const thrMin = await this._safe(() => Setting.readInt('route.staff_online_threshold_min', 15), 15);

        const Track = this.db.getModel('rt.track');
        const tracks = await this._safe(() => Track.search([], {
            distinct_on: 'saleman', orderBy: ['saleman', 'at', 'DESC'],
            includes: ['saleman'], fields: ['*', 'saleman.name'],
        }), []);
        const ids = [...new Set(tracks.map((t) => t.saleman))];

        // TH viếng thăm: check-in distinct KH hôm nay / CVKD
        const Checkin = this.db.getModel('bt.saleman.checkin');
        const checkins = await this._safe(() => Checkin.search(
            [['checkin_at', '>=', start], ['checkin_at', '<=', end]], { fields: ['saleman_id', 'customer_id'] }), []);
        const visitDone = {};
        for (const c of checkins) { (visitDone[c.saleman_id] = visitDone[c.saleman_id] || new Set()).add(c.customer_id); }

        // KH viếng thăm: số điểm bán trong tuyến hôm nay / CVKD
        const Route = this.db.getModel('bt.saleman.route');
        const routes = await this._safe(() => Route.search([['day_of_week', '=', dow]], { fields: ['saleman_id', 'customer_id'] }), []);
        const visitPlan = {};
        for (const rt of routes) { visitPlan[rt.saleman_id] = (visitPlan[rt.saleman_id] || 0) + 1; }

        // Đơn + doanh số hôm nay: sale.order theo created_by (username) → map id↔username
        const User = this.db.getModel('user');
        const users = ids.length ? await this._safe(() => User.search([['id', 'IN', ids]], { fields: ['id', 'username'] }), []) : [];
        const id2user = {};
        for (const u of users) id2user[u.id] = u.username;
        const orderByUser = {};
        await this._safe(async () => {
            const Order = this.db.getModel('sale.order');
            const usernames = Object.values(id2user);
            if (!usernames.length) return;
            const rows = await Order.search([
                ['created_by', 'IN', usernames],
                ['created_at', '>=', start], ['created_at', '<=', end],
                ['status', '<>', Order.STATUS.CANCELED],
            ], { fields: [{ col: 'created_by', as: 'created_by' }, { col: 'id', func: 'COUNT', as: 'orders' }, { col: 'total_cost', func: 'SUM', as: 'revenue' }], groupby: 'created_by', orderBy: [] });
            for (const o of rows) orderByUser[o.created_by] = { orders: parseInt(o.orders) || 0, revenue: Number(o.revenue) || 0 };
        });

        const now = new Date();
        let online = 0;
        const staff = tracks.map((t) => {
            const on = isOnline(t.at, thrMin * 60, now);
            if (on) online += 1;
            const ord = orderByUser[id2user[t.saleman]] || { orders: 0, revenue: 0 };
            return {
                saleman: t.saleman,
                name: t.saleman_name || ('NV ' + t.saleman),
                lat: t.lat, lng: t.lng, last_at: t.at, speed: t.speed, online: on,
                visit_plan: visitPlan[t.saleman] || 0,
                visit_done: visitDone[t.saleman] ? visitDone[t.saleman].size : 0,
                order_done: ord.orders,
                revenue_done: ord.revenue,
            };
        });
        return { staff, online, offline: staff.length - online, threshold_min: thrMin };
    }

    /**
     * §Phase 1 — Điểm check-in điểm bán hôm nay (cho marker/cluster bản đồ giám sát).
     * Trả [{ lat, lng, saleman, name, customer, checkin_type, at }].
     */
    async checkin_points() {
        const r = ranges();
        return this._safe(async () => {
            const Checkin = this.db.getModel('bt.saleman.checkin');
            const rows = await Checkin.search(
                [['checkin_at', '>=', r.today.from], ['checkin_at', '<=', r.today.to]],
                { includes: ['saleman_id', 'customer_id'], fields: ['*', 'saleman_id.name', 'customer_id.name'], limit: 5000 });
            return rows
                .filter((x) => x.lat != null && x.lng != null)
                .map((x) => ({
                    lat: x.lat, lng: x.lng, saleman: x.saleman_id, name: x.saleman_id_name,
                    customer: x.customer_id_name, checkin_type: x.checkin_type, at: x.checkin_at,
                }));
        }, []);
    }
}

module.exports = RtDashboard;
