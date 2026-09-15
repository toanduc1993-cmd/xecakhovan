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
    // active/unlimited/visit_weekdays: App cần đủ 3 trường này để tự tính ngày hiệu lực của từng
    // điểm bán Y HỆT effectiveLineDays() ở route_bridge.js. Thiếu chúng, số KH theo thứ App tính ra
    // sẽ LỆCH với bt.saleman/routes (tuyến "Không giới hạn" hoặc có visit_weekdays cấp tuyến).
    return {
        id: r.id,
        code: r.code,
        name: r.name,
        area: r.area,
        active: r.active !== false,
        unlimited: !!r.unlimited,
        visit_weekdays: Array.isArray(r.visit_weekdays) ? r.visit_weekdays : [],
    };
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
    const deleted = { route_lines: [], customers: [] };
    for (const t of tombstones || []) {
        if (t.model === 'rt.route.line') deleted.route_lines.push(t.ref_id);
        else if (t.model === 'wh.customer') deleted.customers.push(t.ref_id);
    }
    return deleted;
}


/**
 * 75A — khối `scope` (additive, App cũ bỏ qua): { complete:true, as_of, route_ids, customer_ids } = phạm vi HIỆN HÀNH
 * để App tự dọn KH/tuyến không còn thuộc sale (hết hạn phân công không có sự kiện → không thể dựa tombstone).
 * Chỉ gắn khi BE tính được (null/undefined → không gửi: thà không dọn còn hơn dọn nhầm).
 */
function withScope(out, scope) {
    if (scope && scope.complete === true && Array.isArray(scope.route_ids) && Array.isArray(scope.customer_ids)) out.scope = scope;
    return out;
}

function buildBootstrap({ serverTime, rules, routes, route_lines, customers, products, surveys, price_source, price_error, scope }) {
    return withScope({
        server_time: serverTime,
        sync_token: maxUpdatedAt([routes, route_lines, customers, products, surveys], serverTime),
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
    }, scope);
}

function buildDelta({ serverTime, sinceToken, changed = {}, tombstones = [], approvals = [], scope }) {
    const groups = [changed.routes, changed.route_lines, changed.customers, changed.products, changed.surveys];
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
        },
        deleted: shapeDeleted(tombstones),
        approvals: approvals || [],
    };
    if (changed.rules) out.changed.rules = changed.rules;
    return withScope(out, scope);
}

module.exports = {
    withScope,
    maxUpdatedAt,
    shapeRoute,
    shapeRouteLine,
    shapeCustomer,
    shapeProduct,
    shapeSurvey,
    shapeDeleted,
    buildBootstrap,
    buildDelta,
};
