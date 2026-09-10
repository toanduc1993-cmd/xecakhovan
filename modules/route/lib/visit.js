/**
 * Quy trình viếng thăm 7 bước — logic thuần (Contract §0 visit_step, §4).
 */
const VISIT_STEPS = ['checkin', 'stock_check', 'display_photo', 'note', 'order', 'checkout', 'sync'];

function isValidStep(step) {
    return VISIT_STEPS.includes(step);
}

/**
 * Các bước bắt buộc còn thiếu so với danh sách bước đã lưu.
 * @param {string[]} requiredSteps
 * @param {string[]} savedSteps
 * @returns {string[]} bước còn thiếu
 */
function missingRequiredSteps(requiredSteps, savedSteps) {
    const done = new Set(savedSteps || []);
    return (requiredSteps || []).filter((s) => !done.has(s));
}

/**
 * Chuẩn hoá value cho cột JSONB kiểu OBJECT (payload). Tránh lỗi Postgres
 * "invalid input syntax for type json" khi App gửi chuỗi thay vì object.
 * Object → giữ nguyên; chuỗi JSON-object → parse; còn lại → {}.
 * (Framework base.js chỉ JSON.stringify khi typeof === 'object'; primitive lọt thẳng vào pg.)
 */
function toJsonObject(v) {
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    if (typeof v === 'string' && v.trim()) {
        try {
            const p = JSON.parse(v);
            if (p && typeof p === 'object' && !Array.isArray(p)) return p;
        } catch (e) { /* không phải JSON hợp lệ → fallback {} */ }
    }
    return {};
}

/**
 * Chuẩn hoá value cho cột JSONB kiểu ARRAY (photos).
 * Array → giữ; chuỗi JSON-array → parse; chuỗi thường → [chuỗi]; còn lại → [].
 */
function toJsonArray(v) {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string' && v.trim()) {
        try {
            const p = JSON.parse(v);
            if (Array.isArray(p)) return p;
        } catch (e) { /* không phải JSON array → coi như 1 phần tử */ }
        return [v.trim()];
    }
    return [];
}

/**
 * C3 5A — Chuẩn hoá payload bước stock_check của điểm VNPOST (payload.kind === 'vnpost'):
 *   { kind:'vnpost', counted_at, system_as_of, items:[{ sku, name, unit, system_qty, counted_qty, diff, note }] }
 * SNAPSHOT: system_qty là số hệ thống LÚC SALE KIỂM (App gửi) — BE KHÔNG tính lại từ bảng tồn.
 * counted_qty null = chưa đếm; diff = counted − system (null nếu chưa đếm) — BE tính lại cho nhất quán.
 * Validate nhẹ: items phải là mảng, số hợp lệ; KHÔNG từ chối SKU lạ (dữ liệu btcom26 có thể đổi).
 * Payload khác (BTNET items[].product) trả nguyên.
 */
function normalizeVnpostStockCheck(payload) {
    const p = toJsonObject(payload);
    if (!p || p.kind !== 'vnpost') return p;
    if (p.items !== undefined && !Array.isArray(p.items)) throw new Error('Kiểm tồn VNPOST: items phải là mảng');
    const num = (v, label, i) => {
        if (v === null || v === undefined || v === '') return null;
        const n = Number(v);
        if (!Number.isFinite(n)) throw new Error(`Kiểm tồn VNPOST: ${label} dòng ${i + 1} không phải số`);
        return n;
    };
    const str = (v) => (v == null ? '' : String(v).trim());
    // 73A — dòng NGOÀI danh sách btcom26: source 'manual' (thiếu ⇒ 'system', payload cũ không đổi).
    // manual: sku có thể null (gõ tay) hoặc mã btcom26 (catalog_pick=true); system_qty LUÔN null; diff null
    // (báo cáo coi toàn bộ counted_qty là THỪA). Bắt buộc name + counted_qty ≥ 0 → thiếu: LOẠI dòng + warnings[],
    // không từ chối cả payload. manual trùng sku với dòng system cùng payload → GỘP về dòng system.
    const warnings = [];
    const items = [];
    for (const [i, it] of (p.items || []).entries()) {
        const o = it && typeof it === 'object' ? it : {};
        const source = o.source === 'manual' ? 'manual' : 'system';
        const counted_qty = num(o.counted_qty, 'counted_qty', i);
        if (source === 'manual') {
            const name = str(o.name);
            if (!name) { warnings.push(`Dòng ${i + 1} (ngoài danh sách): thiếu tên sản phẩm — đã bỏ`); continue; }
            if (counted_qty == null || counted_qty < 0) { warnings.push(`Dòng ${i + 1} (ngoài danh sách) "${name}": số đếm phải là số ≥ 0 — đã bỏ`); continue; }
            items.push({ source: 'manual', sku: str(o.sku) || null, name, unit: str(o.unit), system_qty: null, counted_qty, diff: null, note: str(o.note), catalog_pick: !!o.catalog_pick && !!str(o.sku) });
            continue;
        }
        const system_qty = num(o.system_qty, 'system_qty', i);
        const diff = system_qty != null && counted_qty != null ? Math.round((counted_qty - system_qty) * 1000) / 1000 : null;
        items.push({ source: 'system', sku: str(o.sku), name: str(o.name), unit: str(o.unit), system_qty, counted_qty, diff, note: str(o.note) });
    }
    // Gộp manual trùng SKU với dòng system (App chọn từ danh mục đúng SKU đã có trong tồn điểm).
    const systemBySku = new Map();
    for (const x of items) if (x.source === 'system' && x.sku) systemBySku.set(x.sku.toLowerCase(), x);
    const merged = [];
    for (const x of items) {
        if (x.source === 'manual' && x.sku && systemBySku.has(x.sku.toLowerCase())) {
            const sys = systemBySku.get(x.sku.toLowerCase());
            if (sys.counted_qty == null) {
                sys.counted_qty = x.counted_qty;
                sys.diff = sys.system_qty != null ? Math.round((sys.counted_qty - sys.system_qty) * 1000) / 1000 : null;
                if (x.note && !sys.note) sys.note = x.note;
            }
            warnings.push(`Gộp trùng SKU ${x.sku} vào dòng hệ thống${sys.counted_qty === x.counted_qty ? '' : ' (dòng hệ thống đã đếm, giữ số hệ thống)'}`);
            continue;
        }
        merged.push(x);
    }
    return Object.assign({}, p, {
        kind: 'vnpost',
        counted_at: p.counted_at ? String(p.counted_at) : null,
        system_as_of: p.system_as_of ? String(p.system_as_of) : null,
        items: merged,
        warnings,
    });
}

module.exports = { VISIT_STEPS, isValidStep, missingRequiredSteps, toJsonObject, toJsonArray, normalizeVnpostStockCheck };
