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

module.exports = { VISIT_STEPS, isValidStep, missingRequiredSteps };
