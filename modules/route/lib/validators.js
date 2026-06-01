/**
 * Validate nghiệp vụ tuyến — logic thuần (tách khỏi DB để test).
 */

/**
 * Một điểm bán (customer) chỉ xuất hiện 1 lần trong cùng tuyến.
 * @param {Array<{id:number, customer:number}>} existingLines các dòng hiện có của tuyến
 * @param {number} customer id điểm bán muốn thêm
 * @param {number} [excludeId] bỏ qua dòng này (khi đang sửa chính nó)
 */
function hasDuplicateCustomerInRoute(existingLines, customer, excludeId) {
    if (!Array.isArray(existingLines)) return false;
    return existingLines.some(
        (l) => Number(l.customer) === Number(customer) && Number(l.id) !== Number(excludeId)
    );
}

module.exports = { hasDuplicateCustomerInRoute };
