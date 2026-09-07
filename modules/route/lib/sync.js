/**
 * Đồng bộ (sync) — logic thuần shaping payload theo Contract §1 (không phụ thuộc DB).
 * sync_token = ISO của max(updated_at|created_at) trên toàn bộ record; rỗng → server_time.
 */
const moment = require('moment');

function maxUpdatedAt(groups, serverTime) {
    let max = null;
    for (const arr of groups) {
        if (!Array.isArray(arr)) continue;
        for (const r of arr) {
            const u = r && (r.updated_at || r.created_at);
            if (!u) continue;
            const t = moment(u);
            if (t.isValid() && (!max || t.isAfter(max))) max = t;
        }
    }
    return max ? max.toISOString() : serverTime;
}

function shapeRoute(r) {
    return { id: r.id, code: r.code, name: r.name, area: r.area };
}

function shapeRouteLine(l) {
    return {
        id: l.id,
        route: l.route,
        customer: l.customer,
        freq: l.freq,
        weekdays: Array.isArray(l.weekdays) ? l.weekdays : [],
        sequence: l.sequence,
        active: l.active,
    };
}

function pickLatLng(c, key) {
    if (c[`address_${key}`] !== undefined && c[`address_${key}`] !== null) return c[`address_${key}`];
    if (c[key] !== undefined && c[key] !== null) return c[key];
    return null;
}

function shapeCustomer(c) {
    let groups = [];
    if (Array.isArray(c.groups)) groups = c.groups;
    else if (c.meta && Array.isArray(c.meta.groups)) groups = c.meta.groups;
    return {
        id: c.id,
        code: c.code,
        name: c.name,
        contact_number: c.contact_number || null,
        address_text: c.address_raw || c.address_text || '',
        lat: pickLatLng(c, 'lat'),
        lng: pickLatLng(c, 'lng'),
        groups,
        // C2 — loại điểm bán (btnet mặc định | vnpost) + mã ghép tồn btcom26; overlay từ rt_customer_ext.
        pos_type: c.pos_type === 'vnpost' ? 'vnpost' : 'btnet',
        external_code: c.external_code || null,
    };
}

function shapeProduct(p) {
    return {
        id: p.id,
        code: p.code,
        name: p.name,
        list_price: p.list_price,
        units: Array.isArray(p.units) ? p.units : [],
        // Tồn khả dụng (instock − pending) tại thời điểm stock_at — CHỈ THÊM field,
        // App cũ bỏ qua; null = chưa có số tồn (nguồn cũ / tính tồn soft-fail).
        available: p.available != null ? p.available : null,
        stock_at: p.stock_at || null,
    };
}

function shapeSurvey(s) {
    let fields = [];
    if (Array.isArray(s.fields)) fields = s.fields;
    else if (s.fields && typeof s.fields === 'object') fields = s.fields;
    return { id: s.id, name: s.name, fields };
}

/**
 * Gom tombstone rows → { route_lines: [id...], customers: [id...] }.
 */
function shapeDeleted(tombstones) {
    const deleted = { route_lines: [], customers: [], vnpost_stock: [] };
    for (const t of tombstones || []) {
        if (t.model === 'rt.route.line') deleted.route_lines.push(t.ref_id);
        else if (t.model === 'wh.customer') deleted.customers.push(t.ref_id);
        else if (t.model === 'rt.vnpost.stock') deleted.vnpost_stock.push(t.ref_id); // C3 4B — id dòng tồn bị xoá sau full
    }
    return deleted;
}

/**
 * C3 4B — dòng tồn VNPOST (rt.vnpost.stock + customer đã map). `id` để App khớp tombstone deleted.vnpost_stock.
 * qty số (có thể âm); synced_at/last_changed_at ISO. App cũ bỏ qua mục này (additive).
 */
function shapeVnpostStock(r) {
    const iso = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)) : null);
    return {
        id: r.id,
        customer: r.customer,
        external_code: r.external_code,
        sku: r.sku,
        name: r.name || '',
        unit: r.unit || null,
        unit_box: r.unit_box || null,
        items_per_box: r.items_per_box != null ? Number(r.items_per_box) : null,
        qty: r.qty != null ? Number(r.qty) : 0,
        has_shortage: !!r.has_shortage,
        last_changed_at: iso(r.last_changed_at),
        synced_at: iso(r.synced_at),
    };
}

function buildBootstrap({ serverTime, rules, routes, route_lines, customers, products, surveys, price_source, price_error, vnpost_stock }) {
    return {
        server_time: serverTime,
        sync_token: maxUpdatedAt([routes, route_lines, customers, products, surveys, vnpost_stock], serverTime),
        rules,
        routes: (routes || []).map(shapeRoute),
        route_lines: (route_lines || []).map(shapeRouteLine),
        customers: (customers || []).map(shapeCustomer),
        products: (products || []).map(shapeProduct),
        surveys: (surveys || []).map(shapeSurvey),
        // Trạng thái BẢNG GIÁ: 'sale_price' = giá theo bảng giá chủ hàng; 'fallback' = SP thô +
        // list_price (price_error != null = bảng giá KHÔNG áp được do lỗi — App nên cảnh báo,
        // đừng để sale báo giá 0đ cho khách). CHỈ THÊM khoá — không đổi contract cũ.
        price_source: price_source || 'fallback',
        price_error: price_error != null ? price_error : null,
        // C3 4B — tồn kho VNPOST (chỉ điểm vnpost trong phạm vi sale). Additive: App cũ bỏ qua.
        vnpost_stock: (vnpost_stock || []).map(shapeVnpostStock),
    };
}

function buildDelta({ serverTime, sinceToken, changed = {}, tombstones = [], approvals = [] }) {
    const groups = [changed.routes, changed.route_lines, changed.customers, changed.products, changed.surveys, changed.vnpost_stock];
    let token = maxUpdatedAt(groups, serverTime);
    // token không bao giờ lùi trước con trỏ cũ
    if (sinceToken && moment(sinceToken).isValid() && moment(sinceToken).isAfter(moment(token))) {
        token = moment(sinceToken).toISOString();
    }
    const out = {
        server_time: serverTime,
        sync_token: token,
        changed: {
            routes: (changed.routes || []).map(shapeRoute),
            route_lines: (changed.route_lines || []).map(shapeRouteLine),
            customers: (changed.customers || []).map(shapeCustomer),
            products: (changed.products || []).map(shapeProduct),
            surveys: (changed.surveys || []).map(shapeSurvey),
            vnpost_stock: (changed.vnpost_stock || []).map(shapeVnpostStock), // C3 4B — delta theo synced_at > since
        },
        deleted: shapeDeleted(tombstones),
        approvals: approvals || [],
    };
    if (changed.rules) out.changed.rules = changed.rules;
    return out;
}

module.exports = {
    maxUpdatedAt,
    shapeRoute,
    shapeRouteLine,
    shapeCustomer,
    shapeProduct,
    shapeSurvey,
    shapeDeleted,
    buildBootstrap,
    buildDelta,
    shapeVnpostStock,
};
