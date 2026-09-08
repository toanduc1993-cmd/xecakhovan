/**
 * route_membership — NGUỒN SỰ THẬT DUY NHẤT về "KH thuộc tuyến của ai" đọc từ rt.*
 * (rt_route_assignment hiệu lực × rt_route active × rt_route_line active) — Y NHƯ
 * bt.saleman.today_route. KHÔNG đọc bt_saleman_route (bảng cũ, cầu nối best-effort
 * hay lệch): guard/K PI/dashboard đọc bảng cũ chính là gốc bug "hàng đợi duyệt rỗng".
 * (bt_saleman_route chỉ còn MỘT chỗ GHI ở rt.route.line.syncBtRoute — giữ tới khi drop.)
 */
const moment = require('moment');
const { selectLinesForDay } = require('./route_bridge');

/** Assignment hiệu lực tại `date` (from_date ≤ date ≤ to_date, null = không giới hạn). */
function _effective(assigns, date) {
    const d = moment(date).startOf('day');
    return (assigns || []).filter((a) =>
        (a.from_date == null || !moment(a.from_date).startOf('day').isAfter(d))
        && (a.to_date == null || !moment(a.to_date).startOf('day').isBefore(d)));
}

/** routeIds hiệu lực của 1 sale tại date (mặc định hôm nay). */
async function _routeIdsOfSaleman(db, salemanId, date) {
    const Assign = db.getModel('rt.route.assignment');
    const assigns = await Assign.search([['saleman', '=', salemanId]], { fields: ['route', 'from_date', 'to_date'] });
    return [...new Set(_effective(assigns, date || new Date()).map((a) => a.route).filter((x) => x != null))];
}

/**
 * Guard: KH có thuộc tuyến (hiệu lực hiện tại) của sale không — KHÔNG giới hạn theo THỨ:
 * sale sửa KH/toạ độ của KH mình phụ trách ở bất kỳ ngày nào. PHẢI nhất quán với today_route:
 * App thấy KH trong tuyến thì guard phải cho qua.
 */
async function isCustomerInSalemanRoute(db, salemanId, customerId) {
    const routeIds = await _routeIdsOfSaleman(db, salemanId);
    if (!routeIds.length) return false;
    const Line = db.getModel('rt.route.line');
    const line = await Line.first([['route', 'IN', routeIds], ['customer', '=', customerId], ['active', '=', true]]);
    return !!line;
}

/** KH (distinct) trong các tuyến hiệu lực của sale — mọi ngày trong tuần (KPI K2). */
async function customersOfSaleman(db, salemanId, date) {
    const routeIds = await _routeIdsOfSaleman(db, salemanId, date);
    if (!routeIds.length) return [];
    const Line = db.getModel('rt.route.line');
    const lines = await Line.search([['route', 'IN', routeIds], ['active', '=', true]], { fields: ['customer'], limit: 100000 });
    return [...new Set(lines.map((l) => l.customer).filter((x) => x != null))];
}

/**
 * Dashboard: {salemanId: số KH đến lịch trong ngày dow} trên TOÀN BỘ sale có assignment hiệu lực.
 * Chiếu ngày y như today_route (selectLinesForDay: unlimited/visit_weekdays/weekdays).
 */
async function routeCustomersByDay(db, dow, date) {
    const Assign = db.getModel('rt.route.assignment');
    const assigns = _effective(await Assign.search([], { fields: ['saleman', 'route', 'from_date', 'to_date'], limit: 100000 }), date || new Date());
    if (!assigns.length) return {};
    const routeIds = [...new Set(assigns.map((a) => a.route).filter((x) => x != null))];
    const [routes, lines] = await Promise.all([
        db.getModel('rt.route').search([['id', 'IN', routeIds]], { fields: ['id', 'unlimited', 'visit_weekdays', 'active'], limit: 100000 }),
        db.getModel('rt.route.line').search([['route', 'IN', routeIds], ['active', '=', true]], { fields: ['route', 'customer', 'weekdays', 'sequence', 'active'], limit: 100000 }),
    ]);
    const routeById = {};
    for (const r of routes) routeById[r.id] = r;
    const linesByRoute = {};
    for (const l of lines) (linesByRoute[l.route] = linesByRoute[l.route] || []).push(l);
    const out = {};
    for (const a of assigns) {
        if (a.saleman == null) continue;
        const ls = linesByRoute[a.route] || [];
        const selected = selectLinesForDay(routeById, ls, dow);
        if (!selected.length) continue;
        // distinct KH theo sale (1 sale nhiều tuyến → gộp, khử trùng KH)
        const set = (out[a.saleman] = out[a.saleman] || new Set());
        for (const s of selected) set.add(s.customer);
    }
    const counts = {};
    for (const [sid, set] of Object.entries(out)) counts[sid] = set.size;
    return counts;
}

/**
 * Panel điểm bán → tab Tuyến: tuyến chứa KH (line active) + NV phụ trách (assignment hiệu lực)
 * + ngày ghé. Trả [{code, name, staff, day_of_week}] — 1 dòng/ngày (giữ nguyên UI panel cũ);
 * line không khai thứ/tuyến unlimited → 1 dòng day_of_week=null (panel hiện trống cột Thứ).
 */
async function routesOfCustomer(db, customerId) {
    const Line = db.getModel('rt.route.line');
    const lines = await Line.search([['customer', '=', customerId], ['active', '=', true]], { limit: 1000 });
    if (!lines.length) return [];
    const routeIds = [...new Set(lines.map((l) => l.route).filter((x) => x != null))];
    const [routes, assigns] = await Promise.all([
        db.getModel('rt.route').search([['id', 'IN', routeIds]], { fields: ['id', 'code', 'name', 'unlimited', 'visit_weekdays'], limit: 1000 }),
        db.getModel('rt.route.assignment').search([['route', 'IN', routeIds]], { fields: ['route', 'saleman', 'from_date', 'to_date'], limit: 1000 }),
    ]);
    const routeById = {};
    for (const r of routes) routeById[r.id] = r;
    // tên NV theo tuyến (assignment hiệu lực hôm nay)
    const eff = _effective(assigns, new Date());
    const salemanIds = [...new Set(eff.map((a) => a.saleman).filter((x) => x != null))];
    const nameById = {};
    if (salemanIds.length) {
        const users = await db.getModel('user').search([['id', 'IN', salemanIds]], { fields: ['id', 'name', 'username'], limit: 1000 });
        for (const u of users) nameById[u.id] = u.name || u.username;
    }
    const staffByRoute = {};
    for (const a of eff) {
        if (a.saleman == null) continue;
        (staffByRoute[a.route] = staffByRoute[a.route] || []).push(nameById[a.saleman] || String(a.saleman));
    }
    const { effectiveLineDays } = require('./route_bridge');
    const out = [];
    for (const l of lines) {
        const r = routeById[l.route] || {};
        const staff = [...new Set(staffByRoute[l.route] || [])].join(', ');
        const days = (r.unlimited || (!l.weekdays || !l.weekdays.length) && !(r.visit_weekdays || []).length)
            ? [null]
            : effectiveLineDays(r, l);
        for (const d of (days.length ? days : [null])) {
            out.push({ code: r.code || '', name: r.name || '', staff, day_of_week: d });
        }
    }
    return out.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : (a.day_of_week || 0) - (b.day_of_week || 0)));
}

/** routeIds hiệu lực hôm nay của sale (public — B1 validate tuyến đề xuất khi tạo KH, C1 by_saleman). */
async function routeIdsOfSaleman(db, salemanId, date) {
    return _routeIdsOfSaleman(db, salemanId, date);
}

/**
 * C1 — KH GÁN TRỰC TIẾP cho sale = rt_customer_saleman(saleman) ∪ wh.customer.created_by_saleman.
 * 2 truy vấn gộp (không N+1). Không kèm tuyến (xem unionCustomerIdsOfSaleman).
 */
async function directCustomerIdsOfSaleman(db, salemanId) {
    const [rows, created] = await Promise.all([
        db.getModel('rt.customer.saleman').search([['saleman', '=', salemanId]], { fields: ['customer'], limit: 100000 }),
        db.getModel('wh.customer').search([['created_by_saleman', '=', salemanId]], { fields: ['id'], limit: 100000 }),
    ]);
    return [...new Set([...rows.map((r) => r.customer), ...created.map((c) => c.id)].filter((x) => x != null))];
}

/**
 * C1 — PHẠM VI KH CỦA SALE TRÊN APP (chốt user) = HỢP của: điểm trong tuyến được phân
 * ∪ gán trực tiếp ∪ sale tự tạo. Dùng cho sync_bootstrap/sync_delta/guard phạm vi.
 */
async function unionCustomerIdsOfSaleman(db, salemanId, date) {
    const [inRoute, direct] = await Promise.all([
        customersOfSaleman(db, salemanId, date),
        directCustomerIdsOfSaleman(db, salemanId),
    ]);
    return [...new Set([...inRoute, ...direct])];
}

/**
 * C1 — Guard PHẠM VI (hợp 3 nguồn): KH thuộc tuyến hiệu lực ∪ gán trực tiếp ∪ do sale tự tạo.
 * Dùng cho thao tác App trên KH đã sync (sửa toạ độ, yêu cầu sửa KH, xem đơn) — KH gán tay/tự tạo
 * mà guard chỉ xét tuyến là App nhận KH nhưng thao tác bị từ chối. Thiếu model gán (module tắt/test)
 * → chỉ xét tuyến + tự tạo.
 */
async function isCustomerInSalemanScope(db, salemanId, customerId) {
    if (await isCustomerInSalemanRoute(db, salemanId, customerId)) return true;
    const cid = Number(customerId);
    try {
        const row = await db.getModel('rt.customer.saleman').first([['saleman', '=', salemanId], ['customer', '=', cid]], { fields: ['id'] });
        if (row) return true;
    } catch (e) { /* thiếu model → bỏ qua nguồn này */ }
    try {
        const own = await db.getModel('wh.customer').first([['id', '=', cid], ['created_by_saleman', '=', salemanId]], { fields: ['id'] });
        return !!own;
    } catch (e) {
        return false; // không tra được nguồn "tự tạo" → coi như không thuộc (fail-closed)
    }
}

/**
 * C1 — KH trong tuyến của sale theo phân công CÒN HIỆU LỰC HOẶC SẮP tới (to_date null / ≥ hôm nay),
 * không cắt from_date: dùng khi quyết định "KH còn nguồn nào không" trước khi tombstone — phân công
 * bắt đầu ngày mai mà đã tombstone thì App xoá KH rồi không nhận lại (line không đổi updated_at).
 */
async function customersOfSalemanCurrentOrFuture(db, salemanId) {
    const Assign = db.getModel('rt.route.assignment');
    const assigns = await Assign.search([['saleman', '=', salemanId]], { fields: ['route', 'from_date', 'to_date'] });
    const today = moment().startOf('day');
    const routeIds = [...new Set(assigns
        .filter((a) => a.to_date == null || !moment(a.to_date).startOf('day').isBefore(today))
        .map((a) => a.route).filter((x) => x != null))];
    if (!routeIds.length) return [];
    const lines = await db.getModel('rt.route.line').search([['route', 'IN', routeIds], ['active', '=', true]], { fields: ['customer'], limit: 100000 });
    return [...new Set(lines.map((l) => l.customer).filter((x) => x != null))];
}

/**
 * 75A — PHẠM VI HIỆN HÀNH của sale để App đối soát (sync_bootstrap/sync_delta.scope):
 * route_ids = tuyến có phân công hiệu lực tại `date` (cùng _effective), customer_ids = unionCustomerIdsOfSaleman
 * (MỘT nguồn sự thật với bootstrap/guard — không viết lại logic). Ném lỗi → caller KHÔNG gửi scope.
 */
async function scopeOfSaleman(db, salemanId, date) {
    const at = date || new Date();
    const [route_ids, customer_ids] = await Promise.all([
        _routeIdsOfSaleman(db, salemanId, at),
        unionCustomerIdsOfSaleman(db, salemanId, at),
    ]);
    return { route_ids, customer_ids };
}

module.exports = {
    isCustomerInSalemanRoute, isCustomerInSalemanScope, customersOfSaleman, customersOfSalemanCurrentOrFuture,
    routeCustomersByDay, routesOfCustomer, routeIdsOfSaleman, directCustomerIdsOfSaleman, unionCustomerIdsOfSaleman,
    scopeOfSaleman, _effective,
};
