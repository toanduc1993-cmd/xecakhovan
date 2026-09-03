/**
 * Quy tắc đi tuyến (route.*) — định nghĩa default + chuẩn hoá thành object `rules`
 * dùng cho Contract §1.1 (sync_bootstrap). Logic thuần, không phụ thuộc DB.
 */
const DEFAULT_SETTINGS = [
    { id: 'route.checkin_radius_m', name: 'Bán kính check-in cho phép (m)', datatype: 'number', _value: '100' },
    { id: 'route.allow_offline_order', name: 'Cho phép đặt đơn offline', datatype: 'boolean', _value: 'true' },
    // F9/QD-16: pilot chỉ bắt buộc check-in + check-out; các bước khác TUỲ CHỌN (có nút Bỏ qua)
    { id: 'route.required_steps', name: 'Các bước viếng thăm bắt buộc', datatype: 'json', _value: '["checkin","checkout"]' },
    // 65A — cấu hình bước CHUNG: mảng có thứ tự [{step, present, required}]. '[]' = CHƯA cấu hình →
    // buildRules dựng từ route.required_steps hiện hành (không đổi trải nghiệm, kể cả DB đã tuỳ chỉnh).
    // Khi có giá trị: required_steps trở thành DẪN XUẤT (present && required) — App cũ vẫn tương thích.
    // ⚠ KHÔNG seed '' — res.setting validate _value bắt buộc (chuỗi rỗng = thiếu) → install() crash khi khởi động.
    { id: 'route.visit_steps', name: 'Các bước viếng thăm (hiện/ẩn · bắt buộc · thứ tự)', datatype: 'json', _value: '[]' },
    { id: 'route.min_minutes_at_point', name: 'Thời gian tối thiểu tại điểm (phút)', datatype: 'number', _value: '3' },
    { id: 'route.max_minutes_at_point', name: 'Thời gian tối đa tại điểm (phút)', datatype: 'number', _value: '30' },
    { id: 'route.offroute_order_policy', name: 'Chính sách đặt đơn ngoại tuyến (allow/deny)', datatype: 'string', _value: 'deny' },
    { id: 'route.offroute_need_approval', name: 'Đi ngoại tuyến cần duyệt', datatype: 'boolean', _value: 'true' },
    // D9 — check-in điểm bán bắt buộc ảnh mới (chống ảnh chụp sẵn/chọn thư viện)
    { id: 'route.checkin_photo_required', name: 'Check-in điểm bán bắt buộc ảnh', datatype: 'boolean', _value: 'true' },
    { id: 'route.checkin_photo_max_age_sec', name: 'Ảnh check-in tối đa cũ (giây)', datatype: 'number', _value: '180' },
    { id: 'route.checkin_camera_only', name: 'Chỉ cho chụp ảnh bằng camera (cờ App)', datatype: 'boolean', _value: 'true' },
    { id: 'route.staff_online_threshold_min', name: 'Ngưỡng NV online (phút)', datatype: 'number', _value: '15' },
    // 64F — lượt IN_PROGRESS bỏ quên quá N giờ: open() mới TỰ ĐÓNG lượt cũ (outcome=auto_closed)
    // thay vì chặn cứng 64A. 0 = tắt (luôn chặn như cũ).
    { id: 'route.visit_stale_hours', name: 'Lượt viếng thăm treo quá N giờ thì tự đóng khi mở lượt mới (0 = tắt)', datatype: 'number', _value: '12' },
    // #12A (15_FIX_8_12_GUIDE) — chế độ ép thời gian tối thiểu lúc check-out: 'warn' (cảnh báo) | 'block' (chặn).
    { id: 'route.min_visit_enforce', name: 'Khi chưa đủ thời gian tối thiểu lúc check-out', datatype: 'string', _value: 'warn' },
    // B1 (13_DISPLAY_PHOTOS_GUIDE) — danh sách "loại ảnh trưng bày" cấu hình động; App đọc qua rules.rawJson.
    { id: 'route.display_photo_types', name: 'Loại ảnh trưng bày cần chụp', datatype: 'json',
        _value: JSON.stringify([
            { key: 'storefront',       label: 'Ảnh trước cửa điểm bán (biển hiệu, toàn cảnh)', required: true },
            { key: 'before_display',   label: 'Ảnh trước khi trưng bày',                       required: true },
            { key: 'after_display',    label: 'Ảnh sau khi trưng bày',                         required: true },
            { key: 'inventory_record', label: 'Ảnh biên bản kiểm kê hàng hóa',                 required: true },
        ]) },
];

// Bán kính "không giới hạn" biểu diễn bằng 1 số RẤT LỚN (sentinel) để App cũ tự-kiểm-client-side
// (nếu có) luôn thấy "trong bán kính" → không vỡ; kèm cờ checkin_radius_unlimited cho App mới đọc.
const UNLIMITED_RADIUS_M = 1000000000; // 1.000.000 km

/**
 * Chuẩn hoá giá trị bán kính check-in thô (từ res.setting) → { m, unlimited }.
 * - Rỗng ('') / null / undefined / số ≤ 0  → KHÔNG GIỚI HẠN (unlimited=true, m=sentinel).
 * - Giá trị rác (không parse được số)        → dùng mặc định 100m (an toàn, không tự tắt geofence).
 * - Số > 0                                   → dùng đúng số đó.
 */
function normRadius(raw) {
    if (raw === '' || raw === null || raw === undefined) {
        return { m: UNLIMITED_RADIUS_M, unlimited: true };
    }
    const n = parseInt(raw, 10);
    if (Number.isNaN(n)) {
        return { m: 100, unlimited: false };
    }
    if (n <= 0) {
        return { m: UNLIMITED_RADIUS_M, unlimited: true };
    }
    return { m: n, unlimited: false };
}

function parseBool(v) {
    if (typeof v === 'boolean') return v;
    if (v === undefined || v === null) return false;
    const s = String(v).toLowerCase();
    return s === 'true' || s === '1';
}

function parseJson(v, fallback) {
    if (Array.isArray(v) || (v && typeof v === 'object')) return v;
    try {
        return JSON.parse(v);
    } catch (e) {
        return fallback;
    }
}

/** 64F — N giờ treo thì auto-close: NaN/thiếu → 12 (mặc định), số âm → 0 (tắt). */
function normStaleHours(raw) {
    const n = parseInt(raw, 10);
    if (Number.isNaN(n)) return 12;
    return n < 0 ? 0 : n;
}

/** 65A — Catalog bước cấu hình được (khớp App VisitStep; KHÔNG gồm 'sync' nội bộ). Thứ tự = mặc định. */
const VISIT_STEP_CATALOG = ['checkin', 'order', 'display_photo', 'stock_check', 'note', 'checkout'];
/** Bước KHOÁ: luôn hiện + luôn bắt buộc, không cho tắt. */
const LOCKED_STEPS = ['checkin', 'checkout'];

/**
 * 65A — Chuẩn hoá mảng visit_steps (dùng chung ĐỌC + GHI). Trả null nếu input không dùng được
 * (không phải mảng / rỗng / không còn bước hợp lệ) để caller fallback.
 * Quy tắc: loại step lạ; khử trùng (giữ bản đầu); required ⇒ present; checkin/checkout ép
 * present+required; bù step thiếu dạng ẩn; giữ thứ tự người dùng, ép checkin ĐẦU · checkout CUỐI.
 */
function normalizeVisitSteps(input) {
    if (!Array.isArray(input) || !input.length) return null;
    const seen = new Set();
    const middle = [];
    for (const item of input) {
        const step = item && typeof item === 'object' ? String(item.step || '') : String(item || '');
        if (!VISIT_STEP_CATALOG.includes(step) || seen.has(step)) continue;
        seen.add(step);
        if (LOCKED_STEPS.includes(step)) continue;
        const required = parseBool(item.required);
        const present = required || parseBool(item.present);
        middle.push({ step, present, required });
    }
    for (const step of VISIT_STEP_CATALOG) {
        if (!seen.has(step) && !LOCKED_STEPS.includes(step)) {
            middle.push({ step, present: false, required: false });
        }
    }
    return [
        { step: 'checkin', present: true, required: true },
        ...middle,
        { step: 'checkout', present: true, required: true },
    ];
}

/** 65A — Dựng visit_steps từ mảng required_steps cũ: mọi bước catalog HIỆN, required theo danh sách. */
function visitStepsFromRequired(required) {
    const req = new Set(Array.isArray(required) ? required.map(String) : []);
    return normalizeVisitSteps(VISIT_STEP_CATALOG.map((step) => ({ step, present: true, required: req.has(step) })));
}

/** 65A — required_steps DẪN XUẤT từ visit_steps: các step present && required, đúng thứ tự. */
function requiredFromVisitSteps(steps) {
    return (steps || []).filter((x) => x.present && x.required).map((x) => x.step);
}

/**
 * Nhận map { 'route.checkin_radius_m': '100', ... } (giá trị thô từ res.setting)
 * → trả object rules đúng shape Contract §1.1. Thiếu key nào dùng default key đó.
 */
function buildRules(raw = {}) {
    const get = (id) => {
        if (Object.prototype.hasOwnProperty.call(raw, id)) return raw[id];
        const def = DEFAULT_SETTINGS.find((s) => s.id === id);
        return def ? def._value : undefined;
    };
    const radius = normRadius(get('route.checkin_radius_m'));
    // 65A — hai chiều: có visit_steps hợp lệ → required_steps dẫn xuất; không → dựng visit_steps từ required_steps.
    const rawRequired = parseJson(get('route.required_steps'), ['checkin', 'checkout']);
    const rawVisitSteps = get('route.visit_steps');
    const visitSteps = (rawVisitSteps ? normalizeVisitSteps(parseJson(rawVisitSteps, null)) : null)
        || visitStepsFromRequired(rawRequired);
    return {
        checkin_radius_m: radius.m,
        checkin_radius_unlimited: radius.unlimited,
        allow_offline_order: parseBool(get('route.allow_offline_order')),
        required_steps: requiredFromVisitSteps(visitSteps),
        visit_steps: visitSteps,
        min_minutes_at_point: parseInt(get('route.min_minutes_at_point'), 10),
        max_minutes_at_point: parseInt(get('route.max_minutes_at_point'), 10),
        min_visit_enforce: String(get('route.min_visit_enforce') || 'warn'),
        offroute_order_policy: String(get('route.offroute_order_policy') || 'deny'),
        offroute_need_approval: parseBool(get('route.offroute_need_approval')),
        checkin_photo_required: parseBool(get('route.checkin_photo_required')),
        checkin_photo_max_age_sec: parseInt(get('route.checkin_photo_max_age_sec'), 10),
        checkin_camera_only: parseBool(get('route.checkin_camera_only')),
        display_photo_types: parseJson(get('route.display_photo_types'), []),
        visit_stale_hours: normStaleHours(get('route.visit_stale_hours')),
    };
}

module.exports = {
    DEFAULT_SETTINGS, buildRules, parseBool, parseJson, normRadius, UNLIMITED_RADIUS_M,
    VISIT_STEP_CATALOG, LOCKED_STEPS, normalizeVisitSteps, visitStepsFromRequired, requiredFromVisitSteps,
};
