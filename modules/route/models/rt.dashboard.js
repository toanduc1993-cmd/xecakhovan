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
            // C4 — tổng hợp đội cho tab Giám sát trên App (lọc theo chủ hàng)
            team_overview: auth.MONITOR,
            team_sales: auth.MONITOR,
        };
    }

    /* ===================== C4 — lọc theo CHỦ HÀNG (owner) ===================== */

    /**
     * Tập user id "thuộc chủ hàng" = user có party gán vào wh_storer_user(storer=owner).
     * Không truyền owner → null (KHÔNG lọc). owner không hợp lệ / không ai gán → [] (rỗng, không lộ).
     * 2 truy vấn gộp (storer_user → user), không N+1.
     */
    /** owner từ arg: không truyền/rỗng → null (không lọc); truyền mà không phải số dương → NaN (rác → rỗng). */
    static _parseOwner(v) {
        if (v == null || v === '') return null;
        const o = Number(v);
        return Number.isFinite(o) && o > 0 ? o : NaN;
    }

    async _owner_saleman_ids(owner) {
        const o = RtDashboard._parseOwner(owner);
        if (o === null) return null;
        if (Number.isNaN(o)) return []; // owner rác → KHÔNG lộ dữ liệu của ai
        const StorerUser = this.db.getModel('wh.storer.user');
        const links = await StorerUser.search([['storer', '=', o]], { fields: ['party'], limit: 100000 });
        const parties = [...new Set(links.map((l) => l.party).filter((x) => x != null))];
        if (!parties.length) return [];
        const User = this.db.getModel('user');
        const users = await User.search([['party_id', 'IN', parties]], { fields: ['id'], limit: 100000 });
        return [...new Set(users.map((u) => u.id))];
    }

    /** Lọc danh sách theo tập id sale (null = không lọc). */
    static _inScope(scopeIds, id) {
        return scopeIds == null || scopeIds.includes(id);
    }

    /**
     * C4 — Phạm vi + số liệu từng sale trong ngày (dùng chung team_overview / team_sales).
     * Nguồn Y HỆT monitor_board (số khớp Dashboard web cùng kỳ): kế hoạch = routeCustomersByDay
     * (rt.*), đã thăm = check-in DISTINCT KH (bt_saleman_checkin), đơn/doanh số = sale.order theo
     * created_by (username) trong ngày, không tính đơn huỷ; vị trí/online = rt.track mới nhất.
     * Sale trong phạm vi = có phân công tuyến hiệu lực ∪ có check-in ∪ có track trong ngày, lọc owner.
     * Đơn còn lọc thêm sale_order.owner = owner (đơn bán cho chủ hàng đó).
     */
    async _team_scope(arg) {
        arg = arg || {};
        const date = arg.date ? moment(arg.date) : moment();
        if (!date.isValid()) throw new Error('Ngày không hợp lệ');
        const r = ranges(date);
        const start = r.today.from;
        const end = r.today.to;
        const dow = date.isoWeekday() + 1; // 2..8 (T2..CN)
        const ownerRaw = RtDashboard._parseOwner(arg.owner);
        const owner = ownerRaw === null || Number.isNaN(ownerRaw) ? null : ownerRaw; // NaN → scope [] bên dưới
        const scopeIds = await this._owner_saleman_ids(arg.owner);

        const Setting = this.db.getModel('res.setting');
        const thrMin = await this._safe(() => Setting.readInt('route.staff_online_threshold_min', 15), 15);

        // Phân công tuyến hiệu lực trong ngày → tập sale "có kế hoạch".
        const assigns = await this._safe(() => this.db.getModel('rt.route.assignment').search([], { fields: ['saleman', 'from_date', 'to_date'], limit: 100000 }), []);
        const d0 = date.clone().startOf('day');
        const assignedIds = new Set(assigns
            .filter((a) => a.saleman != null
                && (a.from_date == null || !moment(a.from_date).startOf('day').isAfter(d0))
                && (a.to_date == null || !moment(a.to_date).startOf('day').isBefore(d0)))
            .map((a) => a.saleman));

        const Track = this.db.getModel('rt.track');
        const tracks = await this._safe(() => Track.search([], {
            distinct_on: 'saleman', orderBy: ['saleman', 'at', 'DESC'],
            includes: ['saleman'], fields: ['*', 'saleman.name'],
        }), []);
        const trackBy = {};
        for (const t of tracks) trackBy[t.saleman] = t;

        const Checkin = this.db.getModel('bt.saleman.checkin');
        const checkins = await this._safe(() => Checkin.search(
            [['checkin_at', '>=', start], ['checkin_at', '<=', end]], { fields: ['saleman_id', 'customer_id', 'checkin_at'], limit: 100000 }), []);
        const visitDone = {};
        const lastCheckin = {};
        const checkinCount = {};
        for (const c of checkins) {
            (visitDone[c.saleman_id] = visitDone[c.saleman_id] || new Set()).add(c.customer_id);
            checkinCount[c.saleman_id] = (checkinCount[c.saleman_id] || 0) + 1;
            if (!lastCheckin[c.saleman_id] || moment(c.checkin_at).isAfter(lastCheckin[c.saleman_id])) lastCheckin[c.saleman_id] = c.checkin_at;
        }

        const { routeCustomersByDay } = require('../lib/route_membership');
        const visitPlan = await this._safe(() => routeCustomersByDay(this.db, dow, date.toDate()), {});

        // Tập sale trong phạm vi (đã lọc owner).
        const all = new Set([...assignedIds, ...Object.keys(trackBy).map(Number), ...Object.keys(visitDone).map(Number)]);
        const ids = [...all].filter((id) => RtDashboard._inScope(scopeIds, id));

        const User = this.db.getModel('user');
        const users = ids.length ? await this._safe(() => User.search([['id', 'IN', ids]], { fields: ['id', 'username', 'name'], limit: 100000 }), []) : [];
        const userById = {};
        for (const u of users) userById[u.id] = u;

        const orderByUser = {};
        await this._safe(async () => {
            const Order = this.db.getModel('sale.order');
            const usernames = users.map((u) => u.username).filter(Boolean);
            if (!usernames.length) return;
            const dom = [
                ['created_by', 'IN', usernames],
                ['created_at', '>=', start], ['created_at', '<=', end],
                ['status', '<>', Order.STATUS.CANCELED],
            ];
            if (owner) dom.push(['owner', '=', owner]);
            const rows = await Order.search(dom, { fields: [{ col: 'created_by', as: 'created_by' }, { col: 'id', func: 'COUNT', as: 'orders' }, { col: 'total_cost', func: 'SUM', as: 'revenue' }], groupby: 'created_by', orderBy: [] });
            for (const o of rows) orderByUser[o.created_by] = { orders: parseInt(o.orders) || 0, revenue: Number(o.revenue) || 0 };
        });

        const now = new Date();
        const sales = ids.map((id) => {
            const u = userById[id] || {};
            const t = trackBy[id];
            const ord = orderByUser[u.username] || { orders: 0, revenue: 0 };
            const done = visitDone[id] ? visitDone[id].size : 0;
            return {
                saleman: id,
                name: u.name || (t && t.saleman_name) || ('NV ' + id),
                username: u.username || null,
                online: t ? isOnline(t.at, thrMin * 60, now) : false,
                last_at: t ? t.at : null,
                lat: t ? t.lat : null, lng: t ? t.lng : null,
                visit_plan: visitPlan[id] || 0,
                visit_done: done,
                checkins: checkinCount[id] || 0,
                last_checkin_at: lastCheckin[id] || null,
                orders: ord.orders,
                revenue: ord.revenue,
                active: done > 0 || !!(t && moment(t.at).isBetween(start, end, null, '[]')),
            };
        });
        return { date: date.format('YYYY-MM-DD'), owner, threshold_min: thrMin, sales };
    }

    /**
     * C4 — Tổng quan đội trong ngày (App tab Giám sát, quyền rt_monitor): { date, owner, sales_total,
     * sales_active, sales_online, visit_plan, visit_done, checkins, orders, revenue }.
     * arg { date?, owner? } — owner = id chủ hàng (wh.storer) để lọc.
     */
    async team_overview(arg) {
        const s = await this._team_scope(arg);
        const sum = (k) => s.sales.reduce((a, x) => a + (Number(x[k]) || 0), 0);
        return {
            date: s.date, owner: s.owner,
            sales_total: s.sales.length,
            sales_active: s.sales.filter((x) => x.active).length,
            sales_online: s.sales.filter((x) => x.online).length,
            visit_plan: sum('visit_plan'),
            visit_done: sum('visit_done'),
            checkins: sum('checkins'),
            orders: sum('orders'),
            revenue: sum('revenue'),
        };
    }

    /**
     * C4 — Danh sách sale kèm số liệu từng người + KPI % (tháng của `date`, từ module KPI —
     * kpi/lib/results.by_saleman, soft-fail → null). Sắp: online trước, rồi tên.
     */
    async team_sales(arg) {
        const s = await this._team_scope(arg);
        const kpiBy = await this._safe(async () => {
            const kpiResults = require('../../kpi/lib/results');
            const r = await kpiResults.by_saleman(this.db, { period: moment(s.date).format('YYYY-MM'), owner: s.owner || undefined, cache: false });
            const acc = {};
            for (const row of (r && r.rows) || []) {
                if (row.saleman == null || row.pct == null) continue;
                (acc[row.saleman] = acc[row.saleman] || []).push(Number(row.pct));
            }
            const out = {};
            for (const [id, arr] of Object.entries(acc)) out[id] = Math.round(arr.reduce((a, b) => a + b, 0) / arr.length * 10) / 10;
            return out;
        }, {});
        const rows = s.sales
            .map((x) => Object.assign({}, x, { kpi_pct: kpiBy[x.saleman] != null ? kpiBy[x.saleman] : null }))
            .sort((a, b) => (b.online - a.online) || String(a.name).localeCompare(String(b.name), 'vi'));
        return { date: s.date, owner: s.owner, threshold_min: s.threshold_min, total: rows.length, rows };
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
        arg = arg || {};
        const Setting = this.db.getModel('res.setting');
        const thrMin = await Setting.readInt('route.staff_online_threshold_min', 15);
        const Track = this.db.getModel('rt.track');
        let rows = await Track.search([], {
            distinct_on: 'saleman', orderBy: ['saleman', 'at', 'DESC'],
            includes: ['saleman'], fields: ['*', 'saleman.name'],
        });
        // C4 — lọc theo chủ hàng (owner) cho App giám sát.
        const scopeIds = await this._owner_saleman_ids(arg.owner);
        if (scopeIds != null) rows = rows.filter((t) => scopeIds.includes(t.saleman));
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
    async monitor_board(arg) {
        arg = arg || {};
        // C4 — arg { date?, owner? }: App giám sát lọc theo chủ hàng (và xem ngày khác).
        const day = arg.date ? moment(arg.date) : moment();
        const r = ranges(day);
        const start = r.today.from;
        const end = r.today.to;
        const dow = day.isoWeekday() + 1; // 2..8 (T2..CN), khớp bt_saleman_route

        const Setting = this.db.getModel('res.setting');
        const thrMin = await this._safe(() => Setting.readInt('route.staff_online_threshold_min', 15), 15);

        const Track = this.db.getModel('rt.track');
        let tracks = await this._safe(() => Track.search([], {
            distinct_on: 'saleman', orderBy: ['saleman', 'at', 'DESC'],
            includes: ['saleman'], fields: ['*', 'saleman.name'],
        }), []);
        const scopeIds = await this._owner_saleman_ids(arg.owner);
        if (scopeIds != null) tracks = tracks.filter((t) => scopeIds.includes(t.saleman));
        const ids = [...new Set(tracks.map((t) => t.saleman))];

        // TH viếng thăm: check-in distinct KH hôm nay / CVKD
        const Checkin = this.db.getModel('bt.saleman.checkin');
        const checkins = await this._safe(() => Checkin.search(
            [['checkin_at', '>=', start], ['checkin_at', '<=', end]], { fields: ['saleman_id', 'customer_id'] }), []);
        const visitDone = {};
        for (const c of checkins) { (visitDone[c.saleman_id] = visitDone[c.saleman_id] || new Set()).add(c.customer_id); }

        // KH viếng thăm: số điểm bán trong tuyến hôm nay / CVKD — đọc rt.* (nguồn sự thật),
        // chiếu ngày y như today_route (bảng cũ bt_saleman_route hay lệch → số sai).
        const { routeCustomersByDay } = require('../lib/route_membership');
        const visitPlan = await this._safe(() => routeCustomersByDay(this.db, dow, day.toDate()), {});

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
            const dom = [
                ['created_by', 'IN', usernames],
                ['created_at', '>=', start], ['created_at', '<=', end],
                ['status', '<>', Order.STATUS.CANCELED],
            ];
            const o = RtDashboard._parseOwner(arg.owner); // C4 — owner rác đã làm tracks rỗng (usernames rỗng → return sớm)
            if (o !== null && !Number.isNaN(o)) dom.push(['owner', '=', o]);
            const rows = await Order.search(dom, { fields: [{ col: 'created_by', as: 'created_by' }, { col: 'id', func: 'COUNT', as: 'orders' }, { col: 'total_cost', func: 'SUM', as: 'revenue' }], groupby: 'created_by', orderBy: [] });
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
    async checkin_points(arg) {
        arg = arg || {};
        const r = ranges(arg.date ? moment(arg.date) : undefined);
        return this._safe(async () => {
            const Checkin = this.db.getModel('bt.saleman.checkin');
            const dom = [['checkin_at', '>=', r.today.from], ['checkin_at', '<=', r.today.to]];
            // C4 — lọc theo chủ hàng: saleman_id IN tập sale của owner (rỗng → không có điểm nào).
            const scopeIds = await this._owner_saleman_ids(arg.owner);
            if (scopeIds != null) {
                if (!scopeIds.length) return [];
                dom.push(['saleman_id', 'IN', scopeIds]);
            }
            const rows = await Checkin.search(dom,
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
