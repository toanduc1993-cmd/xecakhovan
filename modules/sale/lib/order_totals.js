/**
 * lib/order_totals.js — Guard giá trị đơn hàng (root cause "thanh tổng 0đ" App Đi tuyến).
 *
 * Sự cố thật (lab 2026-07): 14 đơn web có total_cost/total_receivable = NaN trong DB
 * (double precision chấp nhận NaN) do line gửi lên thiếu vat/discount → utils.round(null) = NaN
 * → _calc_cost ra NaN → lưu lặng lẽ. Chỉ cần 1 đơn NaN trong tập SUM là cả tổng ra NaN
 * → JSON hoá thành null → App/báo cáo hiện 0đ (COUNT vẫn đúng nên "129 đơn · 0đ").
 *
 * 2 lớp chống tái diễn:
 *  - normalizeLineMoney: null/undefined/'' → 0 (khớp default cột sale_order_line) TRƯỚC khi tính.
 *  - assertFiniteTotals: tổng không hữu hạn (dữ liệu rác thật sự) → NÉM LỖI, không lưu.
 */

/** Chuẩn hoá field tiền 1 dòng hàng: null/undefined/'' → 0 (đúng default cột DB). Mutate như _calc_cost vẫn làm. */
function normalizeLineMoney(line) {
    if (line.vat == null || line.vat === '') line.vat = 0;
    if (line.discount == null || line.discount === '') line.discount = 0;
    if (line.discount_rate == null || line.discount_rate === '') line.discount_rate = 0;
    return line;
}

/** Tìm dòng hàng có field tiền không phải số hữu hạn (để báo lỗi đích danh sản phẩm). */
function findBadLine(lines) {
    return (lines || []).find((l) => {
        const nums = [l.price, l.quantity, l.vat, l.discount];
        return nums.some((v) => !Number.isFinite(Number(v)));
    });
}

/** Ném lỗi nếu total_cost / total_receivable không hữu hạn — chặn NaN vào DB. */
function assertFiniteTotals(data, lines) {
    if (!Number.isFinite(data.total_cost)) {
        const bad = findBadLine(lines);
        const hint = bad ? ` — kiểm tra dòng sản phẩm ${bad.product_code || bad.product || ''} (giá/số lượng/VAT/chiết khấu)` : '';
        throw new Error(`Không tính được giá trị đơn hàng (dữ liệu dòng hàng không hợp lệ)${hint}`);
    }
    if (!Number.isFinite(data.total_receivable)) {
        throw new Error('Không tính được số phải thu của đơn hàng (chiết khấu/phụ thu không hợp lệ)');
    }
}

/** Guard opt-in (options._forbid_zero_total): đơn CÓ dòng hàng mà tổng = 0 là vô lý — chặn. */
function assertNonZeroTotal(data, lines) {
    if ((lines || []).length && !(data.total_cost > 0)) {
        throw new Error('Đơn có dòng hàng nhưng giá trị tính ra 0đ — kiểm tra lại giá sản phẩm');
    }
}

module.exports = { normalizeLineMoney, findBadLine, assertFiniteTotals, assertNonZeroTotal };
