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
 * @param {Map<number, number>} [usedBase] - SP lẻ ĐÃ DÙNG trong giỏ hiện tại (itemId →
 *        qty_base, từ explodeToBaseItems) — 63A BE-7 Mức 2: SP lẻ là tài nguyên DÙNG CHUNG
 *        giữa các combo, tồn combo phải tính trên phần CÒN LẠI sau khi giỏ đã chiếm.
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
async function comboAvailable(db, comboIds, owner, usedBase) {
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
    const used = (i) => (usedBase instanceof Map ? usedBase.get(i) : usedBase && usedBase[i]) || 0;
    const availBase = {};
    for (const i of itemIds) {
        const a = avail[i] || { instock: 0, pending: 0 };
        // khả dụng có thể âm (pending vượt tồn) → chặn về 0; trừ tiếp phần giỏ đã chiếm (Mức 2)
        availBase[i] = Math.max(0, (Number(a.instock) || 0) - (Number(a.pending) || 0) - used(i));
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

/**
 * Quy GIỎ HÀNG về nhu cầu SP LẺ theo ĐVCB, CỘNG DỒN (63A BE-7 — helper LÕI dùng chung
 * cho cả Mức 1 lưới an toàn lẫn Mức 2 tồn-trừ-giỏ; MỘT nguồn logic, không viết 2 lần).
 *
 * SP lẻ là tài nguyên DÙNG CHUNG: nhiều combo (và cả dòng SP thường) có thể cùng ngốn
 * một SP lẻ — kiểm/trừ tồn phải trên TỔNG CẦU đã cộng dồn, không kiểm rời từng dòng.
 *
 * @param {object} db - db instance (getModel)
 * @param {Array<{product:number, quantity:number, unit?:number, qty_base?:number}>} lines
 *        - dòng giỏ. qty_base mỗi dòng: có `unit` → quy đổi ĐÚNG cơ chế preview()
 *        (Product.check_unit + res.unit.to_base_quantity — KHÔNG tự chế công thức);
 *        không có `unit` → dùng qty_base sẵn có, cuối cùng coi quantity là ĐVCB.
 *        Dòng is_combo_item (dòng nở sẵn của combo) bị BỎ QUA — tránh đếm đôi.
 * @returns {Promise<Map<number, number>>} itemId → tổng qty_base cần
 */
async function explodeToBaseItems(db, lines) {
    const demand = new Map();
    const rows = (lines || []).filter(
        (l) => l && l.product != null && Number(l.quantity) > 0 && l.is_combo_item !== true);
    if (!rows.length) return demand;

    const baseQty = [];
    for (const l of rows) {
        if (l.unit != null) {
            // lazy — chỉ cần model product/res.unit khi có dòng phải quy đổi đơn vị
            const Product = db.getModel('product');
            const Unit = db.getModel('res.unit');
            const unit = await Product.check_unit(l.product, l.unit);
            if (!unit) throw new Error(`Sản phẩm #${l.product} chọn sai đơn vị tính`);
            baseQty.push(Unit.to_base_quantity({ rate: unit.unit_rate, factor: unit.unit_factor }, Number(l.quantity)));
        } else if (Number(l.qty_base) > 0) {
            baseQty.push(Number(l.qty_base));
        } else {
            baseQty.push(Number(l.quantity));
        }
    }

    const Combo = db.getModel('product.combo');
    const comboRows = await Combo.search([['product', 'IN', [...new Set(rows.map((l) => l.product))]]]);
    const byCombo = new Map();
    for (const r of comboRows) {
        if (!byCombo.has(r.product)) byCombo.set(r.product, []);
        byCombo.get(r.product).push(r);
    }
    const add = (id, q) => demand.set(id, (demand.get(id) || 0) + q);
    rows.forEach((l, i) => {
        const items = byCombo.get(l.product);
        if (items && items.length) {
            // combo → nở thành SP lẻ: cần (qty_base dòng × định mức ĐVCB mỗi combo)
            for (const it of items) add(it.item, baseQty[i] * (Number(it.quantity) || 0));
        } else {
            add(l.product, baseQty[i]);
        }
    });
    return demand;
}

module.exports = { comboAvailable, explodeToBaseItems };
