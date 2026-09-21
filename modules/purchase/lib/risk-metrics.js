/**
 * Tính các chỉ số kiểm soát rủi ro tồn kho cho từng dòng SKU của một đơn mua.
 *
 * QUY ƯỚC BẮT BUỘC: mọi số lượng truyền vào đây đã ở ĐƠN VỊ CƠ BẢN (ĐVCB), mọi giá là
 * giá của 1 ĐVCB. Việc quy đổi do tầng model làm (price * quantity / qty_base).
 *
 * Hàm thuần, không đụng db — để unit test được.
 */

/** Ép về số; giá trị không hợp lệ → 0. */
function N(v) {
    const x = typeof v === 'number' ? v : parseFloat(String(v === null || v === undefined ? '' : v).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(x) ? x : 0;
}

/** Chia an toàn: mẫu số 0/không hợp lệ → null (hiển thị "—"), không trả NaN/Infinity. */
function div(a, b) {
    const _b = N(b);
    if (_b === 0) return null;
    const r = N(a) / _b;
    return Number.isFinite(r) ? r : null;
}

const MS_PER_DAY = 86400000;

/**
 * So sánh ngưỡng có dung sai: phép chia dấu phẩy động làm 105/100-1 ra 0.050000000000000044,
 * đủ để một dòng "đúng bằng ngưỡng 5%" bị bật cờ oan. Mọi so sánh với ngưỡng chính sách
 * phải đi qua gt()/lt(), đừng dùng > / < trần.
 */
const EPS = 1e-9;
/** a > b, bỏ qua sai số dấu phẩy động. */
function gt(a, b) { return N(a) - N(b) > EPS; }
/** a < b, bỏ qua sai số dấu phẩy động. */
function lt(a, b) { return N(b) - N(a) > EPS; }
/** a >= b, bỏ qua sai số dấu phẩy động. */
function gte(a, b) { return N(a) - N(b) > -EPS; }

/**
 * Lead time của CẢ ĐƠN = số ngày còn lại tới ngày giao dự kiến trên đơn mua.
 * Không có ngày dự kiến, hoặc đã quá hạn → 0 (và caller bật cảnh báo cho người duyệt).
 *
 * @param {Date|string|null} expected_delivery pu_order.expected_delivery
 * @param {Date} [now]
 * @returns {{days: number, missing: boolean, overdue: boolean}}
 */
function lead_time(expected_delivery, now) {
    const _now = now || new Date();
    if (!expected_delivery) return { days: 0, missing: true, overdue: false };
    const d = expected_delivery instanceof Date ? expected_delivery : new Date(expected_delivery);
    if (isNaN(d.getTime())) return { days: 0, missing: true, overdue: false };
    const days = Math.ceil((d.getTime() - _now.getTime()) / MS_PER_DAY);
    if (days <= 0) return { days: 0, missing: false, overdue: true };
    return { days, missing: false, overdue: false };
}

/**
 * Tính chỉ số cho 1 dòng.
 *
 * @param {object} raw số liệu thô đã gom từ db (xem modules/purchase/models/pu.order.risk.js)
 * @param {object} params tham số chính sách (res_setting category 'pu.risk')
 * @param {number} lead lead time cả đơn, tính bằng lead_time().days
 */
function compute_line(raw, params, lead) {
    const m = {};
    const stock = N(raw.stock);
    const intransit = N(raw.intransit);
    const reserved = N(raw.reserved);
    const held = N(raw.held);
    const order = N(raw.order_qty);

    m.price_delta = N(raw.price_prev) ? div(N(raw.price_now), N(raw.price_prev)) - 1 : null;
    m.sell_thru = div(N(raw.sold_since), N(raw.qty_prev));
    m.avg3 = (N(raw.m1) + N(raw.m2) + N(raw.m3)) / 3;
    m.per_day = N(raw.d30) / 30;
    m.trend = m.avg3 ? div(N(raw.m1), m.avg3) - 1 : null;

    /**
     * Tồn khả dụng — KHÔNG đơn giản là stock + intransit - reserved.
     *
     * `reserved` (sale_order chưa xuất) còn bao gồm cả phần ĐÃ TẠM GIỮ, mà phần tạm giữ thì
     * inventory-allocator đã trừ thẳng khỏi qty_instock rồi (allocate() chạy
     * "qty_instock = qty_instock - take" ở cả nhánh hold). Nếu trừ `reserved` nguyên vẹn là
     * trừ hai lần. Cộng lại `held` để bù đúng phần đó:
     *     tồn vật lý thật = stock + held
     *     khả dụng        = tồn vật lý + đang về - tổng nhu cầu chưa xuất
     * ĐỪNG "rút gọn" dòng dưới.
     */
    m.avail = stock + held + intransit - reserved;

    m.doi_now = div(m.avail, m.per_day);

    const moq = Math.max(N(raw.items_per_box), 1);
    const need = m.per_day * (N(params.doi_target) + N(lead)) - m.avail;
    m.should_qty = m.avg3 === 0 ? 0 : Math.ceil(Math.max(0, need) / moq) * moq;

    m.dev_rate = m.should_qty ? div(order, m.should_qty) - 1 : null;
    m.doi_after = div(m.avail + order, m.per_day);
    m.money = order * N(raw.price_now);
    m.moq = moq;
    m.lead_days = N(lead);

    return m;
}

/** Tổng hợp toàn đơn cho 4 KPI đầu trang. */
function summarize(rows) {
    const t = {
        avail: 0, should_qty: 0, order_qty: 0, money: 0, per_day: 0,
        red_count: 0, yellow_count: 0, sku_count: rows.length,
    };
    for (const r of rows) {
        t.avail += N(r.metrics.avail);
        t.should_qty += N(r.metrics.should_qty);
        t.order_qty += N(r.order_qty);
        t.money += N(r.metrics.money);
        t.per_day += N(r.metrics.per_day);
        if (r.flag === 'red') t.red_count++;
        if (r.flag === 'yellow') t.yellow_count++;
    }
    t.doi_after = div(t.avail + t.order_qty, t.per_day);
    t.dev_rate = t.should_qty ? div(t.order_qty, t.should_qty) - 1 : null;
    return t;
}

module.exports = { N, div, gt, lt, gte, lead_time, compute_line, summarize };
