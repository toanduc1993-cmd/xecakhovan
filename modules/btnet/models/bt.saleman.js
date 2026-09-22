const core = require('template-core');
const {DATATYPES, Model} = core.models;
const utils = core.utils;
const moment = require('moment');
const { haversineMeters } = require('../../route/lib/geo');
const { assertCheckinPhoto } = require('../../route/lib/checkin_photo');
const { selectLinesForDay, countByDay } = require('../../route/lib/route_bridge');
const { dowOf, dowLabel, classifyTier } = require('../lib/pilot');
const { salePriceForOwner } = require('../lib/sale_price');
const { explodeToBaseItems } = require('../../sale/lib/combo_stock');
const { BUCKET_KEYS, OTHER_KEY, parseSegments, splitRefs, allBucketRefs, bucketCatalog, resolveSegmentGroup, applySegmentGroup } = require('../lib/segments');
const { splitCustomerFields, normalizeCustomerFields } = require('../../route/lib/points');
const { isCustomerInSalemanScope, routeIdsOfSaleman } = require('../../route/lib/route_membership');
const { normalizeLineMoney } = require('../../sale/lib/order_totals');
const kpiResults = require('../../kpi/lib/results');

/* 44A — my_kpi: cache ngắn theo (saleman, period) — KPI auto chạy SQL tổng hợp từng chỉ tiêu,
 * App mở màn liên tục sẽ nặng. TTL 90s (giữa 60–120s theo spec); refresh:true bỏ cache. */
const MY_KPI_TTL_MS = 90 * 1000;
/* A4 — trần độ dài sale_order.delivery_address (STRING_LONG = varchar(1250)). */
const DELIVERY_ADDRESS_MAX = 1250;
const MY_KPI_CACHE = new Map(); // `${saleman}|${period}` → { at, data }

/* Nhãn CÁCH TÍNH per-KPI — sale không hiểu "thực thu" sẽ tưởng hệ thống sai
 * (chốt đơn 10tr mà doanh số không nhảy — vì tính theo NGÀY THU TIỀN). */
const KPI_BASIS = {
    REVENUE_COLLECTED: { basis: 'collected', basis_label: 'Tính theo tiền ĐÃ THU của khách (ngày thu tiền) — đơn vừa chốt chưa cộng ngay, tới khi khách thanh toán' },
    CHANNEL_REVENUE: { basis: 'collected', basis_label: 'Tính theo tiền ĐÃ THU toàn kênh (ngày thu tiền)' },
    COMBO_KEY: { basis: 'confirmed_paid', basis_label: 'Tính theo đơn đã xác nhận và đã thanh toán ít nhất một phần' },
    // Đổi nghiệp vụ 2026-07-15 (kpi/auto_metrics CUST_REPEAT): KH chỉ được đếm khi
    // TẤT CẢ đơn đã xác nhận trong kỳ được thanh toán ĐỦ — giữ key basis cũ để App
    // không vỡ mapping, chỉ đổi nhãn hiển thị.
    CUST_REPEAT: { basis: 'confirmed_paid', basis_label: 'Chỉ tính khách khi TẤT CẢ đơn đã xác nhận trong kỳ được thanh toán ĐỦ — còn 1 đơn chưa trả hết là chưa tính' },
};

const auth = require('../auth');
// Quyền App đi tuyến dùng CHUNG của module route (route là chủ sở hữu dài hạn).
// CVKD chỉ cần 1 quyền rtauth.MOBILE (rt_mobile); giám sát dùng rtauth.MONITOR (rt_monitor).
const rtauth = require('../../route/auth');
const required = true;
const DISCOUNT_PRECISION = 3;

/* F4 — Rule sinh mã KH theo nguồn (member_source).
 * 'vnpost' → VNP##### 8 ký tự (VNP + 5 số, pad 0). Redis counter atomic, lifetime dài tránh reset TTL.
 * Các nguồn khác (mặc định 'regular') → dùng sequence 'wh.customer' của hệ thống (wh.customer.write).
 * ⚠ Format dùng '0' (numeral: bắt buộc pad-zero) — KHÔNG dùng '#' (optional, sinh ra 'VNP1' thay vì 'VNP00001'). */

/** Mã KH cho "KH VNPOST" tạo từ App = KH BTNET chuyển đổi từ điểm VNPOST (member_source='vnpost') — KHÔNG phải điểm loại VNPOST. */
const VNPOST_SEQ_DEF = Object.freeze({
    format: 'VNP{sequence:00000}',
    key: 'wh.customer.vnpost',
    start: 1, step: 1,
    lifetime: 2000000000, // ~63 năm — an toàn int32, không để Redis TTL reset đếm
});

class BtnetSaleman extends Model {
    constructor(db){
        super("bt_saleman", {
            id: {pk: true, datatype: DATATYPES.INTEGER, label: "User Id", relationship: {model: 'user'}},
            customer_group: {datatype: DATATYPES.INTEGER, label: "Customer Group", relationship: {model: 'sale.customer.group'}},
        }, db);
    }

    permissions(){
        // 2 nhóm user App đi tuyến (quyền gán linh hoạt vào role bất kỳ):
        //  - CVKD  → rt_mobile (rtauth.MOBILE): đi tuyến, viếng thăm, chấm công, đơn hàng
        //  - Giám sát → rt_monitor (rtauth.MONITOR): bảng giám sát real-time
        // read/write/profile giữ quyền btnet cũ vì là màn quản trị saleman trên web admin.
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            profile: true,
            // App CVKD — đơn hàng
            create_order: rtauth.MOBILE,
            cancel_order: rtauth.MOBILE,
            preview: rtauth.MOBILE,
            orders: rtauth.MOBILE,
            orders_summary: rtauth.MOBILE,
            customers: rtauth.MOBILE,
            customer_groups: rtauth.MOBILE,
            report: rtauth.MOBILE,
            read_order: rtauth.MOBILE,
            // App CVKD — Pilot DMS (realign): check-in / tuyến / KH / KPI
            checkin: rtauth.MOBILE,
            checkin_history: rtauth.MOBILE,
            today_route: rtauth.MOBILE,
            routes: rtauth.MOBILE,
            create_customer: rtauth.MOBILE,
            segments_for_create: rtauth.MOBILE,
            my_kpi: rtauth.MOBILE,
            // App CVKD — chấm công ca (alias → rt.attendance)
            attendance_check_in: rtauth.MOBILE,
            attendance_check_out: rtauth.MOBILE,
            attendance_leave: rtauth.MOBILE,
            // Giám sát real-time (alias → rt.dashboard) — cho quản lý/ASM
            timesheet: rtauth.MONITOR,
            monitor_board: rtauth.MONITOR,
            staff_locations: rtauth.MONITOR,
            checkin_points: rtauth.MONITOR,
            // C4 — tab Giám sát trên App: tổng quan đội + danh sách sale (lọc theo chủ hàng)
            team_overview: rtauth.MONITOR,
            team_sales: rtauth.MONITOR,
        }
    }

    // ---- Giám sát real-time: alias mỏng sang rt.dashboard cho App quản lý/ASM ----

    /** Instance rt.dashboard kèm context để App gọi bt.saleman/monitor_* thay vì rt.dashboard/*. */
    _dashboard() {
        return this.db.getModel('rt.dashboard', this.context || { user: this.user });
    }

    // Tất cả nhận arg { date?, owner? } — owner = id chủ hàng để lọc (C4).
    async monitor_board(arg) { return this._dashboard().monitor_board(arg); }
    async staff_locations(arg) { return this._dashboard().staff_locations(arg); }
    async checkin_points(arg) { return this._dashboard().checkin_points(arg); }
    async team_overview(arg) { return this._dashboard().team_overview(arg); }
    async team_sales(arg) { return this._dashboard().team_sales(arg); }

    // ---- R-BE-7: Chấm công ca (D7) — TÁI DÙNG rt.attendance, không viết lại ----

    /** Instance rt.attendance kèm context (this.user) để check_in/out/leave hoạt động đúng. */
    _attendance() {
        return this.db.getModel('rt.attendance', this.context || { user: this.user });
    }

    /** Alias mỏng — App có thể gọi bt.saleman/attendance_check_in thay vì rt.attendance/check_in. */
    async attendance_check_in(arg) { return this._attendance().check_in(arg); }
    async attendance_check_out(arg) { return this._attendance().check_out(arg); }
    async attendance_leave(arg) { return this._attendance().leave(arg); }

    /**
     * R-BE-7.3 — Báo cáo chấm công đơn giản cho ASM theo kỳ.
     * body [{start_date, end_date, saleman_id?}] → [{saleman, shifts, total_worked_minutes, leave_days}].
     * Mặc định self; admin/bt_manage xem 1 CVKD (saleman_id) hoặc toàn bộ (không truyền saleman_id).
     */
    async timesheet(arg) {
        arg = arg || {};
        const { aggregateAttendance } = require('../../route/lib/reports');
        const start = arg.start_date ? moment(arg.start_date).startOf('day').toDate() : moment().startOf('month').toDate();
        const end = arg.end_date ? moment(arg.end_date).endOf('day').toDate() : moment().endOf('month').toDate();
        const isManager = (this.user.admin === true) || this._user_can(auth.MANAGE.id);

        const domains = [['check_in_at', '>=', start], ['check_in_at', '<=', end]];
        if (arg.saleman_id) {
            if (Number(arg.saleman_id) !== Number(this.user.id) && !isManager) {
                throw new Error('Không có quyền xem chấm công của CVKD khác');
            }
            domains.push(['saleman', '=', arg.saleman_id]);
        } else if (!isManager) {
            // CVKD thường chỉ xem của mình; ASM/admin không truyền → xem toàn bộ trong kỳ
            domains.push(['saleman', '=', this.user.id]);
        } else if (arg.owner != null && arg.owner !== '') {
            // C4 — quản lý lọc theo chủ hàng: saleman IN tập sale của owner (rỗng → không dòng nào).
            const scopeIds = await this._dashboard()._owner_saleman_ids(arg.owner);
            if (scopeIds != null) {
                if (!scopeIds.length) return [];
                domains.push(['saleman', 'IN', scopeIds]);
            }
        }

        const Att = this.db.getModel('rt.attendance');
        const rows = await Att.search(domains, { limit: 100000, orderBy: 'check_in_at ASC' });
        return aggregateAttendance(rows);
    }

    /* 44A — kpi_report (K1–K5 hardcode) ĐÃ GỠ theo quyết định user: App chuyển hẳn sang
     * my_kpi (module KPI thật — admin gán chỉ tiêu, thực đạt realtime). Chỉ số vận hành ngày
     * (viếng thăm/độ phủ) vẫn ở rt.mobile.daily_kpi. */


    // ---- Pilot helpers (R-BE-2/4) ----

    async _tier_config() {
        const Setting = this.db.getModel('res.setting');
        return {
            window_days: await Setting.readInt('bt.saleman.tier_window_days', 90),
            a: await Setting.readInt('bt.saleman.tier_a_monthly', 5000000),
            b: await Setting.readInt('bt.saleman.tier_b_monthly', 1000000),
        };
    }

    /** Map {customer_id → tier} từ doanh số của CVKD này tới KH trong cửa sổ ngày. */
    async _tier_map(customerIds) {
        const map = {};
        if (!customerIds.length) return map;
        const cfg = await this._tier_config();
        const rev = {};
        try {
            const Order = this.db.getModel('sale.order');
            const since = moment().subtract(cfg.window_days, 'days').toDate();
            const rows = await Order.search([
                ['created_by', '=', this.user.username],
                ['customer', 'IN', customerIds],
                ['created_at', '>=', since],
                ['status', '<>', Order.STATUS.CANCELED],
                ['status', '>=', Order.STATUS.CONFIRMED],
            ], {
                fields: [{ col: 'customer', as: 'customer' }, { col: 'total_cost', func: 'SUM', as: 'revenue' }],
                groupby: 'customer', orderBy: [],
            });
            for (const r of rows) rev[r.customer] = Number(r.revenue) || 0;
        } catch (e) {
            this.log.warn({ err: e.message }, 'tier_map order query fail → default C');
        }
        for (const id of customerIds) map[id] = classifyTier(rev[id] || 0, cfg.window_days, cfg.a, cfg.b);
        return map;
    }

    async _customers_map(customerIds) {
        const map = {};
        if (!customerIds.length) return map;
        const Customer = this.db.getModel('wh.customer');
        const rows = await Customer.search([['id', 'IN', customerIds]], { includes: ['address'], fields: ['*', 'address.lat', 'address.lng'] });
        // Toạ độ per-KH (rt_customer_ext) phủ lên address (today_route App đọc address_lat).
        try {
            await this.db.getModel('rt.customer.ext').overlay_coords(rows);
        } catch (e) { /* thiếu model → dùng address */ }
        for (const c of rows) map[c.id] = c;
        return map;
    }

    /** Map {customer_id → {date,value}} đơn gần nhất của CVKD tới KH. */
    async _last_order_map(customerIds) {
        const map = {};
        if (!customerIds.length) return map;
        try {
            const Order = this.db.getModel('sale.order');
            const rows = await Order.search([
                ['created_by', '=', this.user.username],
                ['customer', 'IN', customerIds],
                ['status', '<>', Order.STATUS.CANCELED],
            ], { fields: ['customer', 'total_cost', 'created_at'], orderBy: 'created_at DESC' });
            for (const o of rows) {
                if (!map[o.customer]) map[o.customer] = { date: o.created_at, value: Number(o.total_cost) || 0 };
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'last_order_map fail');
        }
        return map;
    }

    /**
     * 35A — Đơn HÔM NAY của sale (loại đơn huỷ): set KH có đơn (cờ order_today) + tổng số/giá trị
     * cho dòng tổng cấp route. Lấy TẤT CẢ đơn của sale trong ngày (kể cả KH ngoài tuyến).
     */
    async _orders_today_stats(date) {
        const out = { set: new Set(), count: 0, value: 0 };
        try {
            const Order = this.db.getModel('sale.order');
            const start = moment(date).startOf('day').toDate();
            const end = moment(date).endOf('day').toDate();
            const rows = await Order.search([
                ['created_by', '=', this.user.username],
                ['created_at', '>=', start], ['created_at', '<=', end],
                ['status', '<>', Order.STATUS.CANCELED],
            ], { fields: ['id', 'customer', 'total_cost'] });
            for (const o of rows) {
                if (o.customer != null) out.set.add(o.customer);
                out.count += 1;
                out.value += Number(o.total_cost) || 0;
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'orders_today_stats fail');
        }
        return out;
    }

    async _checkins_today_set(customerIds, date) {
        const set = new Set();
        if (!customerIds.length) return set;
        const Checkin = this.db.getModel('bt.saleman.checkin');
        const start = moment(date).startOf('day').toDate();
        const end = moment(date).endOf('day').toDate();
        const rows = await Checkin.search([
            ['saleman_id', '=', this.user.id],
            ['customer_id', 'IN', customerIds],
            ['checkin_at', '>=', start], ['checkin_at', '<=', end],
        ], { fields: ['customer_id'] });
        for (const r of rows) set.add(r.customer_id);
        return set;
    }

    /**
     * 64H — Trạng thái lượt viếng thăm DMS trong ngày theo KH, từ rt_visit (nguồn sự thật):
     * { inProgress:Set, closed:Set, any:Set } (any = mọi visit chưa huỷ, status ≠ 9).
     * Soft-fail (deploy không có module route) → sets rỗng, today_route giữ hành vi cũ.
     */
    async _visit_state_today(customerIds, date) {
        const st = { inProgress: new Set(), closed: new Set(), any: new Set() };
        if (!customerIds.length) return st;
        try {
            const Visit = this.db.getModel('rt.visit');
            const start = moment(date).startOf('day').toDate();
            const end = moment(date).endOf('day').toDate();
            const rows = await Visit.search([
                ['saleman', '=', this.user.id],
                ['customer', 'IN', customerIds],
                ['checkin_at', '>=', start], ['checkin_at', '<=', end],
            ], { fields: ['customer', 'status'] });
            for (const v of rows) {
                if (v.status === 9) continue;
                st.any.add(v.customer);
                if (v.status === 1) st.inProgress.add(v.customer);
                if (v.status === 2) st.closed.add(v.customer);
            }
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, '64H visit state soft-fail');
        }
        return st;
    }

    /**
     * R-BE-2 (F2) — Danh sách KH cần thăm hôm nay theo tuyến. body [{date?}]
     */
    /**
     * Đọc thẳng rt.* — tuyến của CVKD HIỆU LỰC vào `date`:
     * rt.route.assignment (saleman=this.user, from_date≤date≤to_date) → rt.route (unlimited/
     * visit_weekdays/active) + rt.route.line (active). Trả { routeById, lines } cho lib chiếu ngày.
     * Nguồn sự thật DUY NHẤT — KHÔNG còn đọc bt_saleman_route.
     */
    async _rt_route_context(date) {
        const d = moment(date).startOf('day');
        const Assign = this.db.getModel('rt.route.assignment');
        const assigns = await Assign.search([['saleman', '=', this.user.id]], { fields: ['route', 'from_date', 'to_date'] });
        const effective = assigns.filter((a) =>
            (a.from_date == null || !moment(a.from_date).startOf('day').isAfter(d))
            && (a.to_date == null || !moment(a.to_date).startOf('day').isBefore(d)));
        const routeIds = [...new Set(effective.map((a) => a.route).filter((x) => x != null))];
        if (!routeIds.length) return { routeById: {}, lines: [] };
        const routes = await this.db.getModel('rt.route').search([['id', 'IN', routeIds]], { fields: ['id', 'unlimited', 'visit_weekdays', 'active'] });
        const routeById = {};
        for (const r of routes) routeById[r.id] = r;
        const lines = await this.db.getModel('rt.route.line').search([['route', 'IN', routeIds], ['active', '=', true]], { fields: ['route', 'customer', 'weekdays', 'sequence', 'active'] });
        return { routeById, lines };
    }

    async today_route(arg) {
        arg = arg || {};
        const date = arg.date ? moment(arg.date) : moment();
        const dow = dowOf(date);
        const { routeById, lines } = await this._rt_route_context(date);
        const selected = selectLinesForDay(routeById, lines, dow);
        const custIds = selected.map((s) => s.customer);

        const [custMap, tierMap, lastMap, orderStats, checkinSet, visitState] = await Promise.all([
            this._customers_map(custIds),
            this._tier_map(custIds),
            this._last_order_map(custIds),
            this._orders_today_stats(date),
            this._checkins_today_set(custIds, date),
            this._visit_state_today(custIds, date),
        ]);
        const orderSet = orderStats.set;

        const customers = selected.map((s) => {
            const c = custMap[s.customer] || {};
            const last = lastMap[s.customer];
            return {
                id: s.customer,
                name: c.name,
                code: c.code,
                address_raw: c.address_raw || '',
                contact_number: c.contact_number || null,
                lat: (c.address_lat != null) ? c.address_lat : (c.lat != null ? c.lat : null),
                lng: (c.address_lng != null) ? c.address_lng : (c.lng != null ? c.lng : null),
                tier: tierMap[s.customer] || 'C',
                last_order_date: last ? last.date : null,
                last_order_value: last ? last.value : 0,
                // 64H — hợp nhất 2 nguồn check-in: bridge bt_saleman_checkin ∪ rt_visit chưa huỷ
                // (bridge best-effort có thể thiếu → không được để "chưa ghé" oan).
                checkin_today: checkinSet.has(s.customer) || visitState.any.has(s.customer),
                // 64H — checkout_today: "đang thăm" CHỈ khi rt_visit thật sự IN_PROGRESS;
                // mọi lượt ĐÃ ĐÓNG (normal / store_closed / auto_closed — không xét outcome) và
                // check-in pilot không có khái niệm check-out đều coi ĐÃ thăm. Trước 64H field này
                // KHÔNG tồn tại → App (checkin && !checkout) hiện "Đang viếng thăm" vĩnh viễn.
                checkout_today: (checkinSet.has(s.customer) || visitState.any.has(s.customer))
                    && !visitState.inProgress.has(s.customer),
                order_today: orderSet.has(s.customer),
                sequence: s.sequence,
            };
        });

        return {
            route_name: `${this.user.name || 'CVKD'} - ${dowLabel(dow)}`,
            day_of_week: dow,
            customers,
            total: customers.length,
            // 64H — visited = KH ĐÃ ĐÓNG lượt (checkout_today), không còn đếm mọi check-in:
            // "Đã thăm x/22" trên App phải khớp số lượt hoàn tất.
            visited: customers.filter((c) => c.checkout_today).length,
            // 35A — tổng đơn HÔM NAY của sale ở cấp route (TẤT CẢ đơn, kể cả KH ngoài tuyến;
            // loại đơn huỷ — cùng tiêu chí cờ order_today từng KH).
            orders_today: orderStats.count,
            orders_value_today: orderStats.value,
        };
    }

    /**
     * 44A — KPI THẬT (module KPI) cho App Sale: chỉ tiêu (kpi.assignment) + thực đạt TÍNH SẴN
     * (job 2h sáng ghi kpi_actual — đổi 2026-08-13, trước là realtime) — TÁI DÙNG NGUYÊN
     * results.saleman_scorecard, không viết lại logic tính. `refresh` của App chỉ bỏ qua cache
     * 5' của endpoint này, KHÔNG tính live (số tính sẵn là số chuẩn; computed_at = giờ tính thật).
     * CHỈ ĐỌC. Chỉ số vận hành ngày (viếng thăm/độ phủ) vẫn ở rt.mobile.daily_kpi.
     * body { period?: 'YYYY-MM', refresh?: true } → { period, saleman, saleman_name, role,
     *   computed_at, message?, items: [{ code, kpi, unit, target, actual, revenue, pct,
     *   missing, source, live, owner, owner_name, lines, basis, basis_label }] }
     */
    async my_kpi(arg) {
        arg = arg || {};
        // GUARD BẢO MẬT: sale CHỈ xem KPI của CHÍNH MÌNH — mọi `saleman` App gửi đều bị bỏ qua.
        const saleman = this.user.id;
        const nowPeriod = moment().format('YYYY-MM'); // giờ VN (TZ toàn hệ thống = Asia/Ho_Chi_Minh)
        const period = arg.period ? String(arg.period).trim() : nowPeriod;
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
            throw new Error('Kỳ không hợp lệ — định dạng YYYY-MM (vd 2026-07)');
        }
        if (period > nowPeriod) {
            throw new Error('Không xem được KPI của kỳ tương lai');
        }
        const key = `${saleman}|${period}`;
        const hit = MY_KPI_CACHE.get(key);
        if (arg.refresh !== true && hit && (Date.now() - hit.at) < MY_KPI_TTL_MS) {
            return hit.data;
        }
        const data = await kpiResults.saleman_scorecard(this.db, { period, saleman });
        const out = {
            period: data.period,
            saleman: data.saleman,
            saleman_name: data.saleman_name,
            role: data.role,
            // Thời điểm TÍNH số thật (job 2h sáng ghi kpi_actual) — không phải giờ trả response:
            // từ 2026-08-13 my_kpi đọc số tính sẵn, đóng dấu giờ gọi API là nói dối độ tươi.
            // Lượt tính live (không xảy ra ở đây vì không truyền refresh) hoặc chưa có số tính
            // sẵn → đành lấy giờ hiện tại (số đang là "chưa có số liệu", mốc nào cũng vô hại).
            computed_at: !data.live && data.computed_at
                ? new Date(data.computed_at).toISOString()
                : new Date().toISOString(),
            items: (data.items || []).map((it) => Object.assign({}, it, KPI_BASIS[it.code] || { basis: null, basis_label: null })),
        };
        // Chưa được gán KPI → thông điệp thân thiện, KHÔNG ném lỗi (App hiện empty-state).
        if (!out.items.length) out.message = 'Bạn chưa được gán KPI cho kỳ này';
        MY_KPI_CACHE.set(key, { at: Date.now(), data: out });
        return out;
    }

    /**
     * R-BE-2 (F2) — List tuyến T2–T7/CN của CVKD + số KH mỗi ngày. body [{}]
     * Đọc thẳng rt.* (hiệu lực hôm nay), đếm KH distinct theo từng ngày 2..8. Shape giữ nguyên
     * (id = `${user.id}-${dow}`) để App không phải đổi.
     */
    async routes() {
        const { routeById, lines } = await this._rt_route_context(moment());
        const counts = countByDay(routeById, lines);
        return Object.keys(counts).map(Number).filter((dow) => counts[dow] > 0).sort((a, b) => a - b)
            .map((dow) => ({
                id: `${this.user.id}-${dow}`,
                name: dowLabel(dow),
                day_of_week: dow,
                customer_count: counts[dow],
            }));
    }

    /**
     * R-BE-4 (F4) — Tạo KH mới TRỰC TIẾP (không duyệt), set created_by_saleman (K4).
     * Realign (TechLead): nhóm thành viên quản lý ở sale_customer_group(.member) — KHÔNG set ở đây;
     * toạ độ gắn ở res.address — App BẮT BUỘC gửi `ward_id` (theo core res.address) để dựng địa chỉ chuẩn.
     * 34A — nhận thêm trường (đều KHÔNG bắt buộc): `segment` (N1–N4, resolve → nhóm thực),
     * `email`/`tax_code` → wh.customer; `contact_name` (CHỦ CỬA HÀNG)/`zalo_phone`/`zalo_account`/
     * `facebook_url` → rt_customer_ext. Validate nhẹ chỉ khi có nhập (normalizeCustomerFields).
     * B1 (đợt 2): `route?` (id tuyến sale chọn, thuộc tuyến sale được phân) → KH vẫn TẠO THẬT + lên
     * đơn ngay như cũ; chỉ gửi thêm YÊU CẦU GIA NHẬP TUYẾN vào hàng đợi Phê duyệt (duyệt → mới có
     * rt_route_line). route không hợp lệ → KH vẫn tạo, bỏ qua yêu cầu + trả cảnh báo.
     * body { name, contact_number, ward_id, address_raw|line1, lat?, lng?, notes, segment?,
     *        email?, tax_code?, contact_name?, zalo_phone?, zalo_account?, facebook_url?, route? }
     * → { id, code, name, lat, lng, segment, route_join? } — `route_join.status`:
     *   'joined' (đã vào tuyến) | 'skipped' (KH vẫn tạo, kèm warning).
     */
    async create_customer(arg) {
        arg = arg || {};
        if (!arg.name) throw new Error('Thiếu tên cửa hàng');
        if (!arg.contact_number) throw new Error('Thiếu số điện thoại');
        arg = normalizeCustomerFields(arg); // email/tax_code/zalo/fb — validate nhẹ, trả bản đã chuẩn hoá
        const Customer = this.db.getModel('wh.customer');
        const phone = String(arg.contact_number).trim();
        const dup = await Customer.first([['contact_number', '=', phone]]);
        if (dup) throw new Error(`Số điện thoại đã tồn tại ở KH: ${dup.code} - ${dup.name}`);
        if (!arg.ward_id) throw new Error('Thiếu phường/xã (ward_id) — theo core, KH phải gắn địa chỉ hành chính');
        // BẮT BUỘC (gói gộp C): Chủ cửa hàng + Nhóm KH khi TẠO. (Import Excel MIỄN TRỪ —
        // đi đường import_points, không qua đây.)
        if (!arg.contact_name || !String(arg.contact_name).trim()) throw new Error('Vui lòng nhập Chủ cửa hàng');
        if (!arg.segment) throw new Error('Vui lòng chọn Nhóm KH (N1–N4)');
        // Phân khúc: validate SỚM (fail trước khi tạo KH, tránh KH nửa vời không nhóm).
        await resolveSegmentGroup(this.db, arg.segment);

        // Dựng/khớp địa chỉ chuẩn từ ward_id (tự suy tỉnh/huyện). KHÔNG ghi lat/lng vào res_address:
        // find_or_create TÁI SỬ DỤNG bản ghi (nhiều KH cùng ward+line1 dùng chung 1 res_address)
        // → ghi vào đó là ĐÈ toạ độ của mọi KH cùng địa chỉ. Toạ độ per-KH nằm ở rt_customer_ext.
        const coords = await this._resolve_customer_coords(arg);
        const Address = this.db.getModel('res.address');
        const addr = await Address.find_or_create({ ward_id: arg.ward_id, line1: arg.line1 || arg.address_raw || '' });

        const { general, ext } = splitCustomerFields(arg);
        const payload = Object.assign({}, general, {
            name: arg.name,
            contact_number: phone,
            address_raw: arg.address_raw,
            address: addr.id,
            notes: arg.notes || null,
            created_by_saleman: this.user.id,
        });
        // ⚠ PHÂN BIỆT (chốt 08/09): "KH VNPOST" tạo từ App (member_source='vnpost') là KH **BTNET** — về nghiệp vụ
        // là KH được chuyển đổi từ điểm bán VNPOST sang mua hàng BTNET, KHÔNG phải điểm bán loại VNPOST
        // (pos_type='vnpost' — chỉ tạo/import ở Web, Mã KH = Mã điểm VNPOST). App KHÔNG BAO GIỜ tạo điểm loại VNPOST:
        // ép pos_type='btnet', bỏ external_code nếu App lỡ gửi.
        ext.pos_type = 'btnet';
        delete ext.external_code;
        // member_source='vnpost' → mã VNP##### (sequence riêng). Nguồn khác dùng rule mặc định
        // của wh.customer (auto khi payload.code trống). Chỉ ĐỔI MÃ, các rule/field khác giữ nguyên.
        if (String(arg.member_source || '').toLowerCase() === 'vnpost') {
            const Sequence = this.db.getModel('res.sequence');
            let code, exist;
            do {
                code = await Sequence.generate(VNPOST_SEQ_DEF, {});
                exist = await Customer.count([['code', '=', code]]);
            } while (exist > 0);
            payload.code = code;
        }
        const rec = await Customer.write(payload);
        const full = rec.code ? rec : await Customer.findById(rec.id);

        // Phân khúc N1–N4 → nhóm thực (HOÁN ĐỔI qua member — KH mới nên chỉ thêm).
        if (arg.segment) await applySegmentGroup(this.db, full.id, arg.segment);

        // Hồ sơ đi tuyến: trường ext (chủ cửa hàng/Zalo/FB) + toạ độ (nguồn sale_gps).
        // KHÔNG nuốt lỗi (PHẦN B-2): ghi ext hỏng = MẤT dữ liệu sale vừa nhập (Chủ cửa hàng/
        // Zalo/FB biến mất không cảnh báo) → để lỗi ném ra cho App biết mà báo lại.
        const hasCoords = coords.lat != null && coords.lng != null;
        delete ext.status; // KH mới luôn active — không nhận status từ App
        if (Object.keys(ext).length || hasCoords) {
            const Ext = this.db.getModel('rt.customer.ext');
            const data = Object.assign({}, ext);
            if (hasCoords) {
                Object.assign(data, {
                    lat: coords.lat, lng: coords.lng,
                    coords_updated_at: new Date(), coords_updated_by: this.user.id, coords_source: 'sale_gps',
                });
            }
            await Ext.upsert_by_customer(full.id, data);
        }
        // C1 — "điểm bán theo sale": sale tự tạo → TỰ THÊM dòng gán trực tiếp source='created'
        // (phạm vi App còn đọc created_by_saleman nên lỗi ở đây không làm mất KH khỏi App → soft-fail).
        try {
            const Assign = this.db.getModel('rt.customer.saleman');
            await Assign.assign({ saleman: this.user.id, customers: [full.id], source: 'created', assigned_by: this.user.id });
        } catch (e) {
            this.log.warn({ err: e.message, customer: full.id }, 'C1 ghi rt_customer_saleman (created) thất bại — KH đã tạo');
        }
        const out = { id: full.id, code: full.code, name: full.name, lat: coords.lat, lng: coords.lng, segment: arg.segment || null };
        // B1 — sau khi KH đã tạo xong: thêm thẳng vào tuyến sale chọn
        // (không bao giờ làm hỏng việc tạo KH).
        if (arg.route != null && arg.route !== '') {
            out.route_join = await this._join_route(full.id, arg.route);
        }
        return out;
    }

    /**
     * B1 — Thêm KH vừa tạo VÀO THẲNG tuyến sale chọn. KHÔNG còn bước duyệt: sale chỉ thêm được
     * vào tuyến CỦA CHÍNH MÌNH (rt_route_assignment hiệu lực) nên không cần người thứ hai gác.
     *
     * Vi phạm phân công / lỗi → KHÔNG ném (KH đã tạo xong), trả { status:'skipped', warning }
     * để App cảnh báo mềm. Thành công → { status:'joined', route, existed, line }.
     * Idempotent: KH đã ở trong tuyến → joined + existed:true (kết quả cuối giống nhau).
     */
    async _join_route(customerId, routeArg) {
        const route = Number(routeArg);
        if (!Number.isFinite(route) || route <= 0) {
            return { status: 'skipped', route: routeArg, warning: 'Tuyến không hợp lệ — KH đã tạo, chưa thêm vào tuyến' };
        }
        try {
            const myRoutes = await routeIdsOfSaleman(this.db, this.user.id);
            if (!myRoutes.includes(route)) {
                return { status: 'skipped', route, warning: 'Tuyến không thuộc phân công của bạn — KH đã tạo, chưa thêm vào tuyến' };
            }
            // Ghi QUA MODEL (không INSERT thẳng): rt.route.line.write tự khử trùng, tái dùng dòng
            // inactive và rebuild bridge bt_saleman_route → App thấy KH trong tuyến ngay lần sync sau.
            const Line = this.db.getModel('rt.route.line', { user: this.user });
            const existed = await Line.first([['route', '=', route], ['customer', '=', customerId], ['active', '=', true]]);
            if (existed) return { status: 'joined', route, existed: true, line: existed.id };
            const rec = await Line.write({ route, customer: customerId, active: true });
            return { status: 'joined', route, existed: false, line: rec && rec.id };
        } catch (e) {
            this.log.warn({ err: e.message, customer: customerId, route }, 'B1 thêm KH vào tuyến thất bại — KH đã tạo');
            return { status: 'skipped', route, warning: 'Không thêm được vào tuyến: ' + e.message };
        }
    }

    /**
     * Toạ độ điểm bán khi tạo KH (F4): ưu tiên lat/lng App gửi (GPS tại điểm bán),
     * fallback geocode address_raw qua Goong. Lỗi/không có → {lat:null,lng:null} (KHÔNG chặn tạo KH).
     */
    async _resolve_customer_coords(arg) {
        const lat = Number(arg.lat), lng = Number(arg.lng);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
            return { lat, lng };
        }
        const text = String(arg.address_raw || '').trim();
        if (!text) return { lat: null, lng: null };
        try {
            const Setting = this.db.getModel('res.setting');
            const apiKey = await Setting.readStr('goong.api_key');
            if (!apiKey) return { lat: null, lng: null };
            const GeocodingService = require('../../transport/lib/geocoding');
            const geo = new GeocodingService(apiKey);
            const coords = await geo.geocode(text);
            if (coords && coords.lat != null && coords.lng != null) {
                return { lat: Number(coords.lat), lng: Number(coords.lng) };
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'create_customer geocode fail');
        }
        return { lat: null, lng: null };
    }

    /**
     * R-BE-1 (F1) — Check-in GPS khi thăm KH. Idempotent theo client_uuid.
     * body { customer_id, lat, lng, accuracy, checkin_type, note, timestamp, client_uuid,
     *        photo_id (BẮT BUỘC theo D9), photo_taken_at }
     * → { id, customer_id, distance_m, checkin_at }. checkin_type: customer | vnpost_xa.
     * (D9) Bắt buộc ảnh mới: từ chối nếu thiếu photo_id, hoặc ảnh quá cũ (chống ảnh chụp sẵn).
     */
    async checkin(arg) {
        arg = arg || {};
        if (!arg.customer_id) throw new Error('Thiếu customer_id');
        if (arg.lat == null || arg.lng == null) throw new Error('Thiếu toạ độ GPS');
        const Checkin = this.db.getModel('bt.saleman.checkin');
        if (arg.client_uuid) {
            const existed = await Checkin.first([['client_uuid', '=', arg.client_uuid]]);
            if (existed) {
                return { id: existed.id, customer_id: existed.customer_id, distance_m: existed.distance_m, checkin_at: existed.checkin_at };
            }
        }
        const at = arg.timestamp ? moment(arg.timestamp).toDate() : new Date();

        // (D9/QD-09) Bắt buộc ảnh mới chụp tại điểm bán — validator dùng chung với rt.visit/open
        const photoCfg = await this._checkin_photo_config();
        assertCheckinPhoto(photoCfg, { photo_id: arg.photo_id, photo_taken_at: arg.photo_taken_at, at });

        const checkin_type = arg.checkin_type === 'vnpost_xa' ? 'vnpost_xa' : 'customer';
        const distance_m = await this._checkin_distance(arg.customer_id, arg.lat, arg.lng);
        const rec = await Checkin.write({
            saleman_id: this.user.id,
            customer_id: arg.customer_id,
            lat: arg.lat,
            lng: arg.lng,
            accuracy_m: arg.accuracy,
            distance_m,
            checkin_type,
            note: arg.note || null,
            photo_id: arg.photo_id || null,
            photo_taken_at: arg.photo_taken_at || null,
            client_uuid: arg.client_uuid || null,
            checkin_at: at,
            synced_at: new Date(),
        });
        return { id: rec.id, customer_id: arg.customer_id, distance_m, checkin_at: moment(at).toISOString() };
    }

    /** (D9) Cấu hình ảnh check-in: bắt buộc? tuổi ảnh tối đa? — đọc route.* settings (default: bắt buộc, 180s). */
    async _checkin_photo_config() {
        try {
            const Setting = this.db.getModel('res.setting');
            const reqStr = await Setting.readStr('route.checkin_photo_required');
            const required = (reqStr == null) ? true : (reqStr === 'true' || reqStr === '1');
            const maxAgeSec = await Setting.readInt('route.checkin_photo_max_age_sec', 180);
            return { required, maxAgeSec: maxAgeSec || 180 };
        } catch (e) {
            return { required: true, maxAgeSec: 180 };
        }
    }

    /** Khoảng cách haversine GPS gửi ↔ toạ độ KH (res_address). Lỗi → null (không chặn check-in). */
    async _checkin_distance(customerId, lat, lng) {
        try {
            const Customer = this.db.getModel('wh.customer');
            const rows = await Customer.search([['id', '=', customerId]], { includes: ['address'], fields: ['*', 'address.lat', 'address.lng'] });
            const c = rows[0];
            if (!c) return null;
            // Toạ độ per-KH (rt_customer_ext) ưu tiên, fallback res.address (dữ liệu cũ).
            try {
                await this.db.getModel('rt.customer.ext').overlay_coords(rows);
            } catch (e) { /* thiếu model → dùng address */ }
            const clat = c.address_lat != null ? c.address_lat : null;
            const clng = c.address_lng != null ? c.address_lng : null;
            return haversineMeters(lat, lng, clat, clng);
        } catch (e) {
            this.log.warn({ err: e.message }, 'checkin distance fail');
            return null;
        }
    }

    /**
     * R-BE-1 — Lịch sử check-in gần nhất (CustomerDetailScreen). body [{customer_id, limit:5}]
     */
    async checkin_history(arg) {
        arg = arg || {};
        const Checkin = this.db.getModel('bt.saleman.checkin');
        const limit = (arg.limit && arg.limit > 0) ? Math.min(arg.limit, 50) : 5;
        const domains = [['saleman_id', '=', this.user.id]];
        if (arg.customer_id) domains.push(['customer_id', '=', arg.customer_id]);
        return Checkin.search(domains, { orderBy: 'checkin_at DESC', limit });
    }

    async report(ds){
        const Order = this.db.getModel('sale.order');
        const domains = [
            ['created_by', '=', this.user.username],
            ['status', '<>', Order.STATUS.CANCELED],
            ['status', '>=', Order.STATUS.CONFIRMED]
        ].concat(ds);

        const data = await Order.search(domains, {
            fields: [
                {col: 'total_cost', func: 'SUM', as: 'total_cost'},
                {col: 'id', func: 'COUNT', as: 'total_order'},
                {col: 'customer', func: 'count_distinct', as: 'total_customer'},
            ],
            orderBy: []
        });
        return data.map(d => {
            return {
                total_cost: utils.round(d.total_cost, 2),
                total_order: parseInt(d.total_order),
                total_customer: parseInt(d.total_customer),
            }
        })[0];
    }

    async profile(){
        const WarehouseUser = this.db.getModel('wh.warehouse.user', this.context);
        const warehouses = await WarehouseUser.mine();
        const StorerUser = this.db.getModel('wh.storer.user', this.context);
        const storers = await StorerUser.mine();

        const Party = this.db.getModel('res.party');
        const party = await Party.findById(this.user.party_id);
        return {
            name: this.user.name,
            mobile: party.mobile,
            email: this.user.email,
            warehouses,
            storers,
            // DEPRECATED — báo cáo 58: bảng giá nay do BE quyết theo `owner` ở TỪNG
            // lời gọi (lib/sale_price.js), KHÔNG còn suy từ storers[0]. Giữ field để
            // App bản cũ parse không vỡ; App KHÔNG được dùng giá trị này.
            sale_price: null
        }
    }
    _calc_cost(lines){
        let c = lines.reduce((prev, cur) => {
            // Cứng hoá y hệt sale.order._calc_cost: line thiếu vat/discount → 0, tránh preview ra NaN.
            normalizeLineMoney(cur);
            cur.vat = utils.round(cur.vat, 2);
            if (cur.discount_rate > 0){
                cur.discount = utils.round(cur.discount_rate * cur.price / 100, DISCOUNT_PRECISION);
            }
            return prev + utils.round((cur.price - cur.discount) * cur.quantity * (1 + cur.vat / 100), 2);
        }, 0);
        return utils.round(c, 2);
    }
    async preview(data){
        const Product = this.db.getModel('product');
        const Unit = this.db.getModel('res.unit');
        const Combo = this.db.getModel('product.combo');
        const SalePrice = this.db.getModel('sale.price');
        const SalePriceItem = this.db.getModel('sale.price.item');
        // Bảng giá áp dụng — quyết Y HỆT create_order để tạm tính khớp đơn thật:
        // member → context.member_sale_price; saleman → theo chủ hàng (báo cáo 58).
        // sale_price App gửi lên bị bỏ qua. Trả về cho App hiển thị bảng giá đang dùng.
        const memberSalePrice = Number((this.context && this.context.member_sale_price) || 0);
        data.sale_price = memberSalePrice > 0
            ? memberSalePrice
            : await salePriceForOwner(this.db, data.owner, this.log);
        const applied = await SalePrice.findById(data.sale_price);
        data.sale_price_name = applied ? applied.name : null;
        let lines = data.lines.filter(l => l.quantity > 0 && l.is_combo_item !== true).map(l => {
            return l;
        });

        let weight = 0;
        for (let line of lines) {
            if (line.issue_code == 3){
                line.issue_code = 1;
            }
            if (line.issue_code == 1 && line.promotion_status != 1){
                line.promotion_status = 3;
            }
            let product = await Product.findById(line.product)
            line.product_code = product.code;
            line.product_name = product.name;
            if(!product.salable){
                throw new Error(`Sản phẩm ${product.code}.${product.name} không được phép bán`);
            }
            let unit = await Product.check_unit(line.product, line.unit);
            if (!unit){
                throw new Error(`Sản phẩm ${product.code}.${product.name} chọn sai đơn vị tính`);
            }
            line.qty_base = Unit.to_base_quantity({rate: unit.unit_rate, factor: unit.unit_factor}, line.quantity);
            line.unit_display_name = unit.unit_display_name;
            //Giá BẬC THANG: preview phải chọn bậc theo số lượng GIỐNG lúc tạo đơn (sale.order._do_write
            //dùng resolve_tier_price + _assert_line_price). Nếu không, tạm tính lệch với đơn thật —
            //combo còn bị chặn hẳn ("Không được sửa giá combo"). Chưa cấu hình bậc ⇒ trả đúng giá cơ sở.
            if (data.sale_price && !line.promotion_status && line.quantity > 0){
                const spi = await SalePriceItem.first([['sale_price', '=', data.sale_price], ['product', '=', line.product]]);
                if (spi){
                    const tier = await SalePrice.resolve_tier_price(spi, line.qty_base);
                    //tier.price là giá 1 ĐVCB → quy về giá theo ĐVT của dòng.
                    line.price = tier.price * line.qty_base / line.quantity;
                }
            }
            weight += utils.round(product.weight * line.qty_base, 2);
        }
        data.received = 0;
        data.total_receivable = 0;
        //data.support = data.support || this.user.party_id;
        //kiem tra bang gia
        //phai tính total cost lần 1 ở đây để các ctkm sử dụng
        data.total_cost = this._calc_cost(lines);

        if (!data.meta){
            data.meta = {};
        }
        data.meta.weight = weight;
        
        //loai bo cac dong nay de tinh toan lai.
        lines = lines.filter(l => l.promotion_status != 1);
        const Promo = this.db.getModel('sale.promo');
        await Promo.find_and_apply(data, lines);
        lines = lines.concat(data._promotion_lines);
        //calculate discount and total receivable after promotion.

        //tính lại total_cost vì sau khi áp dụng km thì giá trị này có thể thay đổi.
        data.total_cost = this._calc_cost(lines);
        if (data.discount_rate > 0){
            data.discount = data.total_cost * utils.round(data.discount_rate / 100, DISCOUNT_PRECISION);
        }else if (!data.discount){
            data.discount = 0;
        }
        if (data.discount > data.total_cost){
            throw new Error('Giá trị khuyến mại lớn hơn đơn hàng');
        }
        if (!data.receivables){
            data.receivables = [];
        }
        //một số đơn không thể tính được tổng thu, nên sẽ truyền tổng thu đã tính sẵn
        //lưu số này luôn.
        data.total_receivable = utils.round(data.total_cost + data.receivables.reduce((prev, item) => { return prev + item.amount}, 0) - data.discount, 2);    

        if (data.total_receivable < 0){
            throw new Error('Giá trị đơn hàng nhỏ hơn 0');
        }

        //COMBO
        const combo = await Combo.search(
            [['product', 'IN', data.lines.map(l => l.product)]], 
            {
                includes: ['item', 'unit'],
                fields: [
                    "*", 
                    'unit.display_name', 'unit.rate', 'unit.factor', 'unit.precision',
                    'item.vat', 'item.code', 'item.name', 'item.weight'
                ]
            });
        let product_ids = data.lines.map(l => l.product);
        if (combo.length > 0){
            let lines = [];
            for(let line of data.lines){
                let sub = combo.filter(c => c.product == line.product);
                if (sub.length > 0){
                    line.combo_items = [];
                    let i = 0;
                    for(let p of sub){
                        let qty_base = line.qty_base * p.quantity;
                        let quantity = Unit.to_unit_quantity({rate: p.unit_rate, factor: p.unit_factor, precision: p.unit_precision}, qty_base);
                        if (!product_ids.includes(p.item)){
                            product_ids.push(p.item);
                        }
                        line.combo_items.push({
                            id: line.id,
                            locked: true,
                            _combo_index: ++i,
                            _corelation: p.qty_unit,
                            product: p.item,
                            product_vat: p.item_vat,
                            product_code: p.item_code,
                            product_name: p.item_name,
                            product_weight: p.item_weight,
                            unit: p.unit,
                            unit_display_name: p.unit_display_name,
                            unit_precision: p.unit_precision,
                            unit_rate: p.unit_rate,
                            unit_factor: p.unit_factor,
                            weight: qty_base * p.item_weight,
                            quantity,
                            qty_base,
                            price: p.price,
                            meta: line.meta,
                            product_salable: true,
                            vat: line.vat,
                            discount: 0,
                            discount_rate: line.discount_rate,
                        });
                    }
                }
                lines.push(line);
            }
            data.lines = lines;
        }
        const SaleOrder = this.db.getModel('sale.order');
        data.availability = await SaleOrder.check_availability(data.id, data.owner, product_ids);
        for(let p of Object.keys(data.availability)){
            data.availability[p].instock -= data.availability[p].pending;
            data.availability[p].pending = 0;
        }
        return data;
    }

    async customers(domains, opts){
        const Customer = this.db.getModel('wh.customer');
        const Settings = this.db.getModel('res.setting');
        // Nhóm "toàn cục": giới hạn cứng theo cấu hình hệ thống hoặc nhóm riêng của saleman (hành vi cũ).
        let global_group = await Settings.readInt('bt.saleman.customer_group', 0);
        const saleman = await this.first([['id', '=', this.user.id]]);
        if (saleman && saleman.customer_group){
            //nếu saleman có nhóm khách hàng riêng thì lấy theo nhóm khách hàng này.
            global_group = saleman.customer_group;
        }

        domains = domains || [];
        // Danh sách chọn KH của App CVKD: chỉ KH đang hoạt động (đặt đơn cho KH ngưng bị
        // sale.order chặn — ẩn từ đây để CVKD không chọn rồi mới báo lỗi).
        // Caller tự khai ['active', ...] thì tôn trọng, không đè.
        if (!domains.some(d => Array.isArray(d) && (d[0] === 'active' || d[0] === 'wh_customer.active'))){
            domains.push(['wh_customer.active', '=', true]);
        }
        opts = Object.assign({
            joins: [],
            fields: ['*']
        }, opts);
        // Lọc theo nhóm KH: chip App (opts.group_id) + nhóm toàn cục — AND nhau. Mỗi ràng buộc 1 alias
        // join RIÊNG (gm0/gm1) để KH thuộc NHIỀU nhóm vẫn lọc đúng (1 join = 1 dòng thành viên) và
        // tránh trùng alias khi vừa có nhóm toàn cục vừa chọn chip.
        const chip_group = parseInt(opts.group_id, 10);
        delete opts.group_id; // tham số lọc nội bộ — không đẩy xuống wh.customer.search
        const group_filters = [];
        if (Number.isInteger(chip_group) && chip_group > 0) group_filters.push(chip_group);
        if (global_group > 0 && global_group !== chip_group) group_filters.push(global_group);
        group_filters.forEach((gid, i) => {
            const alias = `gm${i}`;
            opts.joins.push({to: 'sale.customer.group.member', by: 'id', column: 'customer', as: alias});
            domains.push([`${alias}.customer_group`, '=', gid]);
        });
        // Lọc theo PHÂN KHÚC (chip App N1–N4 / Khác): gom nhóm thực vào rổ cố định.
        // N1–N4 → KH thuộc BẤT KỲ nhóm nào trong rổ; KHAC → KH KHÔNG thuộc nhóm nào của N1–N4.
        const segment = opts.segment ? String(opts.segment).trim().toUpperCase() : '';
        delete opts.segment; // tham số lọc nội bộ — không đẩy xuống wh.customer.search
        if (segment) {
            const custIds = await this._segment_customer_ids(segment);
            if (segment === OTHER_KEY) {
                // Khác = phần bù: NOT (id IN N1–N4). ORM không có 'NOT IN' → dùng toán tử phủ định '!'
                // bọc IN → (NOT id = ANY(...)). Không có ai trong N1–N4 → mọi KH đều "Khác".
                if (custIds.length) { domains.push('!'); domains.push(['wh_customer.id', 'IN', custIds]); }
            } else {
                // N1–N4: rổ rỗng (chưa cấu hình / không có KH) → không KH nào khớp.
                domains.push(custIds.length ? ['wh_customer.id', 'IN', custIds] : ['wh_customer.id', '=', -1]);
            }
        }
        if (opts.q){
            let q = opts.q.trim();
            domains.push("|");
            domains.push("|");
            domains.push(["wh_customer.code", "ilike", q]);
            domains.push(["wh_customer.name", "ilike", q]);
            domains.push(["wh_customer.contact_number", "ilike", q]);
        }
        const customers = await Customer.search(domains, opts);
        const Group = this.db.getModel("sale.customer.group.member");
        for(let cust of customers){
            const g = await Group.search([['customer', '=', cust.id]], {
                includes: ['customer_group'],
                fields: ['*', 'customer_group.name']
            });
            // Tương thích ngược: groups = [tên]; thêm group_list = [{id, name}] cho App lọc/render theo id.
            cust.groups = g.map(gg => gg.customer_group_name);
            cust.group_list = g.map(gg => ({ id: gg.customer_group, name: gg.customer_group_name }));
        }
        // Pilot R-BE-4.3 — gắn tier A/B/C; nhóm thành viên lấy từ sale_customer_group(.member) ở trên.
        const tierMap = await this._tier_map(customers.map(c => c.id));
        for(let cust of customers){
            cust.tier = tierMap[cust.id] || 'C';
        }
        return customers;
    }

    /**
     * Danh mục chip PHÂN KHÚC cho App: 4 rổ cố định N1–N4 + "Khác" (KHÔNG đổ ~115 nhóm thực).
     * Nhóm thực (sale_customer_group) được admin gom vào N1–N4 ở màn cấu hình (res.setting
     * 'bt.saleman.segments'); "Khác" = KH ngoài N1–N4. Trả [{id, code, name}]. args [{}].
     */
    async customer_groups(){
        return bucketCatalog();
    }

    /**
     * 34A — Danh mục Ô CHỌN phân khúc khi TẠO/SỬA KH: CHỈ N1–N4, KHÔNG có "Khác"
     * ("Khác" là rổ phần dư phục vụ LỌC, không phải phân loại để gán). Nhãn giữ nguyên N1..N4.
     */
    async segments_for_create(){
        return BUCKET_KEYS.map((k) => ({ id: k, code: k, name: k }));
    }

    /** Resolve danh sách ref (mã/ID nhóm) → mảng group id thật (sale_customer_group). */
    async _resolve_segment_group_ids(refs){
        const { ids, codes } = splitRefs(refs);
        if (!ids.length && !codes.length) return [];
        const Group = this.db.getModel('sale.customer.group');
        let dom;
        if (ids.length && codes.length) dom = ['|', ['id', 'IN', ids], ['code', 'IN', codes]];
        else if (ids.length) dom = [['id', 'IN', ids]];
        else dom = [['code', 'IN', codes]];
        const rows = await Group.search(dom, { fields: ['id'], limit: 100000 });
        return rows.map(r => r.id);
    }

    /**
     * Customer ids thuộc 1 phân khúc theo cấu hình res.setting 'bt.saleman.segments':
     * N1–N4 → KH thuộc nhóm trong rổ đó; KHAC → KH thuộc BẤT KỲ nhóm nào của N1–N4 (để caller NOT IN).
     */
    async _segment_customer_ids(segment){
        const Settings = this.db.getModel('res.setting');
        const cfg = parseSegments(await Settings.readStr('bt.saleman.segments'));
        let refs;
        if (segment === OTHER_KEY) refs = allBucketRefs(cfg);
        else if (BUCKET_KEYS.includes(segment)) refs = cfg[segment];
        else return []; // segment lạ → rỗng
        const groupIds = await this._resolve_segment_group_ids(refs);
        if (!groupIds.length) return [];
        const Member = this.db.getModel('sale.customer.group.member');
        const members = await Member.search([['customer_group', 'IN', groupIds]], { fields: ['customer'], limit: 1000000 });
        return [...new Set(members.map(m => m.customer))];
    }

    /**
     * Điều kiện lọc DÙNG CHUNG cho orders + orders_summary (35A) — App gửi CÙNG {q, from, to}
     * cho cả 2 để tổng khớp danh sách. from/to dạng yyyy-MM-dd, INCLUSIVE (to = cuối ngày).
     */
    _orders_domains(domains, opts) {
        const out = [['created_by', '=', this.user.username]].concat(domains || []);
        if (opts && opts.q) {
            const q = opts.q.trim();
            out.push('|');
            out.push('|');
            out.push(['sale_order.code', 'ilike', q]);
            out.push(['sale_order.shipping_mobile', 'ilike', q]);
            out.push(['sale_order.shipping_name', 'ilike', q]);
        }
        if (opts && opts.from) out.push(['created_at', '>=', moment(opts.from).startOf('day').toDate()]);
        if (opts && opts.to) out.push(['created_at', '<=', moment(opts.to).endOf('day').toDate()]);
        return out;
    }

    async orders(domains, opts){
        const Order = this.db.getModel('sale.order');
        opts = opts || {};
        domains = this._orders_domains(domains, opts);
        delete opts.from; // đã chuyển thành domain — không để lọt vào options ORM
        delete opts.to;
        opts = Object.assign({
            includes: ["customer"],
            fields: ["sale_order.*", "customer.name", "customer.code"]
        }, opts);
        return Order.search(domains, opts);
    }

    /**
     * 35A — Tổng đơn khớp DANH SÁCH (cùng domain + q + from/to như orders), LOẠI đơn huỷ (QĐ #1).
     * body [domain, {q, from, to}] → { count, total_value } (số, không phải chuỗi NUMERIC).
     */
    async orders_summary(domains, opts) {
        const Order = this.db.getModel('sale.order');
        const dom = this._orders_domains(domains, opts || {});
        dom.push(['status', '<>', Order.STATUS.CANCELED]);
        const rows = await Order.search(dom, {
            fields: [
                { col: 'id', func: 'COUNT', as: 'count' },
                { col: 'total_cost', func: 'SUM', as: 'total_value' },
            ],
            orderBy: [],
        });
        const r = rows[0] || {};
        return { count: parseInt(r.count, 10) || 0, total_value: Number(r.total_value) || 0 };
    }
    /**
     * Kiểm tồn LẦN CUỐI trước khi xác nhận đơn (63A BE-7 Mức 1 — LƯỚI AN TOÀN).
     * Quy MỌI dòng giỏ về nhu cầu SP LẺ theo ĐVCB (explodeToBaseItems: combo nở thành
     * thành phần, CỘNG DỒN mọi dòng dùng chung SP lẻ) rồi so TỪNG SP LẺ với khả dụng
     * (instock − pending, count_former_pending=true: tính cả pending đơn tạo TRƯỚC đơn này).
     *
     * Lỗ hổng cũ (đã vá): (1) so theo line.product — với combo là MÃ ẢO (kho không nhập,
     * instock luôn 0) trong khi SP lẻ bên trong chỉ được lấy id đưa vào query rồi KHÔNG so;
     * (2) line.qty_base do App gửi thường thiếu → `undefined > x` luôn false → kiểm vô hiệu;
     * (3) KHÔNG cộng dồn nhu cầu SP lẻ dùng chung giữa nhiều dòng/combo → kịch bản
     * "dầu tồn 100: 50×comboA(2 dầu) + 1×comboB(4 dầu)" lọt.
     *
     * @returns true (đủ) | { ok:false, shortages:[{product, code?, name?, need, available}],
     *          message } — message nêu rõ SP lẻ nào thiếu để App báo. Trả `true` thay vì
     *          object khi đủ để tương thích chỗ gọi/stub cũ kiểu boolean.
     */
    async check_product_availability(order_id, owner, lines){
        const SaleOrder = this.db.getModel('sale.order');
        const demand = await explodeToBaseItems(this.db, lines);
        if (!demand.size) return true;
        const itemIds = [...demand.keys()];
        const avai = await SaleOrder.check_availability(order_id, owner, itemIds, {count_former_pending: true});
        const shortages = [];
        for (const [product, need] of demand){
            const a = avai[product] || { instock: 0, pending: 0 };
            const available = (Number(a.instock) || 0) - (Number(a.pending) || 0);
            if (need > available){
                shortages.push({ product, need, available: Math.max(0, available) });
            }
        }
        if (!shortages.length) return true;
        // Lấy mã/tên SP lẻ thiếu — App báo được "thiếu gì, thiếu bao nhiêu" thay vì lỗi chung.
        try {
            const Product = this.db.getModel('product');
            const rows = await Product.search([['id', 'IN', shortages.map(s => s.product)]], { fields: ['id', 'code', 'name'] });
            for (const s of shortages){
                const p = rows.find(r => r.id === s.product);
                if (p){ s.code = p.code; s.name = p.name; }
            }
        } catch (e) { /* thiếu tên vẫn báo được bằng id */ }
        const detail = shortages.map(s => `${s.name || ('#' + s.product)} cần ${s.need}, còn ${s.available}`).join('; ');
        return { ok: false, shortages, message: `Sản phẩm không đủ tồn để tạo đơn hàng — ${detail}` };
    }
    /**
     * PHẦN C — Chi tiết đơn cho App. Phạm vi: đơn do CHÍNH sale tạo HOẶC đơn của KH thuộc
     * tuyến sale (lịch sử đơn KH ở customer_360 chứa cả đơn admin/back-office lên hộ).
     * Không tìm thấy / ngoài phạm vi → NÉM LỖI RÕ — tuyệt đối không trả undefined lặng lẽ
     * (envelope biến thành {ok:true, result:undefined} → App hiện "Exception: Thành công!").
     */
    async read_order(order_id){
        const Order = this.db.getModel('sale.order');
        const orders = await Order.read([["id", "=", order_id]], {
            includes: ["customer"],
            fields: ["sale_order.*", "customer.name", "customer.code"]
        });
        if (!orders.length) throw new Error('Không tìm thấy đơn hàng');
        const order = orders[0];
        // Kiểm soát dữ liệu: đơn người khác tạo chỉ xem được khi KH thuộc tuyến của sale.
        if (order.created_by !== this.user.username) {
            const inRoute = order.customer != null
                && await isCustomerInSalemanScope(this.db, this.user.id, order.customer); // C1: hợp 3 nguồn
            if (!inRoute) throw new Error('Không tìm thấy đơn hàng'); // không lộ đơn ngoài phạm vi
        }
        if (order.shipping_address){
            const Address = this.db.getModel('res.address');
            const shipping_address = await Address.findById(order.shipping_address);
            order.shipping_address_text = Address.format_display_text(shipping_address)
        }else{
            order.shipping_address_text = '';
        }
        return order;
    }

    async cancel_order(order_id){
        const Order = this.db.getModel('sale.order');
        const order = await Order.findById(order_id);
        if (order.created_by != this.user.username){
            throw new Error('Không tìm thấy đơn hàng');
        }
        if (order.status <= Order.STATUS.APPROVED){
            await Order.set_status(order_id, Order.STATUS.CANCELED, 'Hủy đơn hàng từ BTNET Saleman');
            return true;
        }
        return false;
    }

    /**
     * A4 — Địa chỉ giao hàng ghi vào đơn: text App gửi (đã trim, rỗng → bỏ qua) > rt_customer_ext.
     * delivery_address của KH > null. KH không có / thiếu model ext (kênh khác, test) → null,
     * KHÔNG chặn tạo đơn (địa chỉ giao là thông tin phụ, không phải điều kiện lên đơn).
     */
    async _delivery_address_snapshot(order) {
        // Cột sale_order.delivery_address = varchar(1250): cắt thay vì để Postgres từ chối cả đơn
        // vì một trường phụ (App/ext có thể dán text dài).
        const clip = (v) => (v.length > DELIVERY_ADDRESS_MAX ? v.slice(0, DELIVERY_ADDRESS_MAX) : v);
        const sent = order.delivery_address != null ? String(order.delivery_address).trim() : '';
        if (sent) return clip(sent);
        try {
            const Ext = this.db.getModel('rt.customer.ext');
            const ext = await Ext.first([['customer', '=', order.customer]], { fields: ['delivery_address'] });
            const v = ext && ext.delivery_address != null ? String(ext.delivery_address).trim() : '';
            return v ? clip(v) : null;
        } catch (e) {
            this.log.warn({ err: e.message, customer: order.customer }, 'A4 đọc rt.customer.ext.delivery_address thất bại → đơn không có địa chỉ giao hàng');
            return null;
        }
    }

    /**
     * hàm này sẽ tạo đơn bán.
     * order { customer, owner, lines[], notes?, shipping_name?, address?, mobile?, expected_delivery?,
     *         delivery_address? (A4 — text địa chỉ giao hàng sale sửa tại chỗ; không gửi → chép từ
     *         rt_customer_ext.delivery_address của KH; tối đa 1250 ký tự, dài hơn bị cắt) }
     */
    async create_order(order) {
        // Truyền context xuống sale.order để check quyền chủ hàng theo user hiện tại
        // (App Member gọi với context admin — owner do server quyết theo khu vực).
        const Order = this.db.getModel('sale.order', this.context);
        const Customer = this.db.getModel('wh.customer');
        const Setting = this.db.getModel('res.setting');

        this.log.debug({
            order
        }, 'btnet create order');

        // sale_price KHÔNG còn required: BE tự quyết theo order.owner (bên dưới),
        // App cũ gửi kèm cũng bị ghi đè — báo cáo 58.
        const required = [
            'customer', 'owner', 'lines'
        ];
        for(let r of required){
            if (!order[r]){
                throw new Error(`${r} is required`);
            }
        }

        // Bảng giá — hai kênh, hai nguồn quyết định:
        //  · App Member: bảng giá do member_context phân giải theo KHU VỰC × NHÓM, đặt vào
        //    CONTEXT (server dựng, client không truyền được). Đây chính là bảng giá catalog/
        //    preview đã hiển thị cho member → đơn phải ghi ĐÚNG bảng giá đó, nếu không member
        //    thấy một giá mà đơn ghi giá khác (và setting saleman cũ có thể trỏ bảng giá đã xóa).
        //  · App Saleman: quyết theo chủ hàng của đơn (order.owner) — báo cáo 58. Trước đây chỉ
        //    ghi đè KHI owner có setting riêng → owner chưa có setting (Phú Thọ) giữ nguyên bảng
        //    giá App gửi (của chủ hàng KHÁC) và ĐƠN HÀNG THẬT bị ghi sai giá. App gửi gì cũng bỏ qua.
        const memberSalePrice = Number((this.context && this.context.member_sale_price) || 0);
        order.sale_price = memberSalePrice > 0
            ? memberSalePrice
            : await salePriceForOwner(this.db, order.owner, this.log);

        let lines = [];
        for (let line of order.lines) {
            lines.push({
                product: line.product,
                quantity: line.quantity,
                price: line.price,
                discount: 0,
                discount_rate: 0,
                vat: 0,
                issued: 0,
                unit: line.unit,
                promotion_status: 0,
                issue_code: line.issue_code || 0, 
                meta: {
                }
            })
        }
        const carrier = await Setting.readInt('bt.saleman.shipping_carrier', 0);
        //TODO: ctkm tinh sao?
        const customer = await Customer.findById(order.customer);
        // Sổ địa chỉ KH: quan sát dữ liệu lệch, KHÔNG chặn đơn (chốt nghiệp vụ). App có thể gửi
        // address hợp lệ nhưng chưa nằm trong sổ (vd địa chỉ gốc wh_customer.address của KH cũ).
        // Bọc try/catch vì đây là trường phụ — không được làm hỏng cả đơn.
        if (order.address) {
            try {
                const Addr = this.db.getModel('bt.member.address', this.context);
                if (!await Addr.owns_address(order.customer, Number(order.address))) {
                    this.log.warn({ customer: order.customer, address: order.address },
                        'Địa chỉ giao không nằm trong sổ địa chỉ của KH — vẫn tạo đơn');
                }
            } catch (e) {
                this.log.warn({ err: e.message }, 'Không kiểm tra được sổ địa chỉ KH — bỏ qua');
            }
        }
        // A4 — SNAPSHOT địa chỉ giao hàng từ hồ sơ đi tuyến vào đơn (KH đổi sau không sai đơn cũ).
        // App gửi delivery_address (sale sửa tại chỗ) → ưu tiên; không gửi → chép từ rt_customer_ext.
        const delivery_address = await this._delivery_address_snapshot(order);
        const order_ = await Order.write({
            //_skip_promotion: true,
            customer: order.customer,
            status: 1,
            payment_method: 1, //COD. Nếu có phát sinh thì cho vào setting sau.
            payment_status: 1,
            discount: 0,
            discount_rate: 0,

            billing_name: customer.billing_name,
            billing_address: customer.address,
            billing_notes: '',

            // Người nhận: ưu tiên giá trị gửi kèm (App Member lấy theo địa chỉ giao đã chọn),
            // không có thì dùng tên khách hàng như trước.
            shipping_name: order.shipping_name || customer.name,
            shipping_address: order.address || customer.address,
            shipping_notes: '',
            shipping_mobile: order.mobile || customer.contact_number,
            shipping_carrier: carrier,
            delivery_address,

            sale_price: order.sale_price,
            created_by: this.user ? this.user.username : 'bt_saleman',
            owner: order.owner,
            expected_delivery: order.expected_delivery || null, // ORD-06 (App Member truyền ngày giao)
            // Nhãn nguồn + kênh lấy từ payload (App Member truyền 'BTNET'/'bt.member'), mặc định Saleman.
            notes: (order.source_label || 'BTNET Saleman') + ' ' + (order.notes || ''),
            support: null,
            received: 0,
            cod_amount: 0,
            promotion_status: 0,
            meta: {
                channel: order.channel || 'bt.saleman'
            },
            receivables: [],
            lines
        }, {
            _allow_expired_sale_price: true,
            _set_cod_amount: true,
            // Đơn App luôn có dòng hàng giá thật — tổng tính ra 0đ/NaN là dữ liệu sai → chặn ngay,
            // không để tích thành rác (SUM dính 1 đơn hỏng là thanh tổng/KPI/BC ra 0đ).
            _forbid_zero_total: true,
        });
        //kiểm tra tồn — Mức 1: theo SP LẺ cộng dồn (true = đủ; object {ok:false} = thiếu,
        //kèm SP lẻ nào thiếu). So lỏng để tương thích stub/bản cũ trả boolean.
        //Công tắc bt.member.skip_stock_check (màn Cài đặt chung): bật = App Member nhận đơn
        //kể cả hết tồn (SP lẻ lẫn combo), đơn vẫn tự xác nhận — kho xử lý thiếu hàng sau.
        //CHỈ áp cho kênh bt.member; kênh Saleman giữ nguyên lưới an toàn bất kể công tắc.
        const skipStock = order.channel === 'bt.member'
            && await Setting.readBool('bt.member.skip_stock_check');
        const stockCheck = skipStock
            || await this.check_product_availability(order_.id, order.owner, order.lines);
        if (stockCheck !== true && !(stockCheck && stockCheck.ok)){
            await Order.remove([['id', '=', order_.id]]);
            throw new Error((stockCheck && stockCheck.message) || 'Sản phẩm không đủ tồn để tạo đơn hàng');
        }else{
            await Order.set_status(order_.id, Order.STATUS.CONFIRMED, 'Tự động xác nhận ' + (order.source_label || 'BTNET Saleman'));
        }
        return order_;
    }
}

module.exports = BtnetSaleman;