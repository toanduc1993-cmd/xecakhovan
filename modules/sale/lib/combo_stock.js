/**
 * Tồn KHẢ DỤNG của COMBO tính TỪ tồn sản phẩm lẻ (63A VĐ-3).
 *
 * Combo có đơn vị ẢO — kho không nhập "combo" như mặt hàng vật lý nên tồn của
 * mã combo luôn 0 → App hiện "Hết hàng" sai. Tồn thật của combo = số combo
 * RÁP ĐƯỢC từ tồn khả dụng của các thành phần.
 *
 * TODO (63A BE-5 — đợt sau): màn TỒN KHO (bt.product/search + get_instock) cũng
 * hiện combo = 0. Helper này viết dùng chung — áp cho màn Tồn kho khi có yêu cầu.
 */

/**
 * @param {object} db - db instance (getModel)
 * @param {number[]} comboIds - id các SP combo (có dòng trong product_combo)
 * @param {number} owner - chủ hàng ĐANG CHỌN (bắt buộc — pending tính theo owner)
 * @returns {Promise<Object<number, number>>} map comboId → số combo ráp được (>= 0)
 *
 * Cách tính (quyết định 63A):
 *   - Tồn thành phần = KHẢ DỤNG (instock − pending) theo owner — tái dùng
 *     sale.order.check_availability, số liệu theo ĐVCB (qty_base), CÙNG đơn vị
 *     với product_combo.quantity ("Số lượng thành phần DVCB") → KHÔNG cần quy đổi thêm.
 *   - can_make(item) = floor(khả_dụng_item / quantity) — floor vì thiếu thành phần
 *     là không ráp được combo.
 *   - tồn combo = MIN(can_make mọi item) — thành phần thiếu nhất là nút thắt.
 *   - Combo không có item / item hết (khả dụng ≤ 0) / định mức hỏng (≤ 0) → 0.
 *   - GOM item của MỌI combo → check_availability MỘT lần (không N+1).
 */
async function comboAvailable(db, comboIds, owner) {
    const result = {};
    if (!Array.isArray(comboIds) || !comboIds.length) return result;
    for (const c of comboIds) result[c] = 0;
    if (!owner) return result; // không có owner → không tính được pending → coi như hết

    const Combo = db.getModel('product.combo');
    const rows = await Combo.search([['product', 'IN', comboIds]]);
    const itemIds = [...new Set(rows.map((r) => r.item).filter((i) => i != null))];
    if (!itemIds.length) return result;

    const SaleOrder = db.getModel('sale.order');
    const avail = await SaleOrder.check_availability(0, owner, itemIds);
    const availBase = {};
    for (const i of itemIds) {
        const a = avail[i] || { instock: 0, pending: 0 };
        // khả dụng có thể âm (pending vượt tồn) → chặn về 0 cho phép tính combo
        availBase[i] = Math.max(0, (Number(a.instock) || 0) - (Number(a.pending) || 0));
    }

    const byCombo = new Map();
    for (const r of rows) {
        if (!byCombo.has(r.product)) byCombo.set(r.product, []);
        byCombo.get(r.product).push(r);
    }
    for (const [comboId, items] of byCombo) {
        let canMake = Infinity;
        for (const it of items) {
            const need = Number(it.quantity);
            if (!Number.isFinite(need) || need <= 0) { canMake = 0; break; } // định mức hỏng → coi như hết
            canMake = Math.min(canMake, Math.floor((availBase[it.item] || 0) / need));
            if (canMake <= 0) { canMake = 0; break; }
        }
        result[comboId] = Number.isFinite(canMake) ? canMake : 0;
    }
    return result;
}

module.exports = { comboAvailable };
