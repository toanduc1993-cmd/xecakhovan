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

module.exports = { VISIT_STEPS, isValidStep, missingRequiredSteps, toJsonObject, toJsonArray };
