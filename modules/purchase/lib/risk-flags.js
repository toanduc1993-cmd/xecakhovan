/**
 * 8 quy tắc cờ cảnh báo cho bảng kiểm soát rủi ro tồn kho (4 ĐỎ + 4 VÀNG).
 *
 * ĐỎ  = không duyệt cho tới khi có phương án xử lý.
 * VÀNG = duyệt được nhưng phải có giải trình ghi vào cột cuối.
 *
 * Trang chỉ CẢNH BÁO — không chặn state machine của pu.order.
 * Hàm thuần, không đụng db.
 */

const { N, gt, lt, gte } = require('./risk-metrics');

const FLAG = { RED: 'red', YELLOW: 'yellow', GREEN: 'green' };

const FLAG_TEXT = { red: 'ĐỎ', yellow: 'VÀNG', green: 'XANH' };

/** Định dạng số kiểu Việt Nam (1.234,5) — tự viết để test không phụ thuộc ICU locale. */
function fmt(v, dg) {
    const d = dg || 0;
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    const s = Math.abs(v).toFixed(d);
    const parts = s.split('.');
    const int = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (v < 0 ? '-' : '') + int + (parts[1] ? ',' + parts[1] : '');
}

/** Tỉ lệ 0.153 -> "15,3%". */
function pct(v, dg) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    return fmt(v * 100, dg === undefined ? 1 : dg) + '%';
}

/**
 * Chấm cờ cho 1 dòng.
 *
 * @param {object} raw số liệu thô của dòng
 * @param {object} m kết quả compute_line()
 * @param {object} p tham số chính sách (doi_red, price_up, sell_thru, trend_down, dev_max,
 *                   exp_max, intransit_days) — đơn vị: ngày hoặc %
 * @returns {{flag: string, flag_text: string, reasons: string[], notes: string[]}}
 */
function evaluate(raw, m, p) {
    const reasons = [];
    const notes = [];
    let red = false;
    let yellow = false;

    const stock = N(raw.stock);
    const intransit = N(raw.intransit);
    const near_expiry = N(raw.near_expiry);
    const order = N(raw.order_qty);

    // --- 4 quy tắc ĐỎ ---

    // 1. Hàng chết: 3 tháng không bán nhưng còn tồn.
    //    Combo: sức bán được ghi nhận ở mức thành phần (xem docs/plans/bao-cao-ton-kho-gia-tri.md)
    //    nên "bán = 0" ở mức combo là bình thường -> không bật cờ đỏ, chỉ nhắc kiểm tra tay.
    if (m.avg3 === 0 && stock > 0) {
        if (raw.is_combo) {
            notes.push('SP combo — sức bán tính ở mức thành phần, kiểm tra thủ công.');
        } else {
            red = true;
            reasons.push('Hàng chết: 3 tháng không bán.');
        }
    }

    // 2. DOI sau nhập vượt ngưỡng đỏ.
    if (m.doi_after !== null && gt(m.doi_after, p.doi_red)) {
        red = true;
        reasons.push('DOI sau nhập ' + fmt(m.doi_after) + ' ngày.');
    }

    // 3. Cận date vượt tỉ lệ cho phép.
    if (stock > 0 && gt(near_expiry, (N(p.exp_max) / 100) * stock)) {
        red = true;
        reasons.push('Cận date ' + fmt(near_expiry) + ' đv.');
    }

    // 4. Hàng đang về đã đủ bán ngưỡng ngày mà vẫn đặt thêm.
    if (m.per_day > 0 && gte(intransit, N(p.intransit_days) * m.per_day) && order > 0) {
        red = true;
        reasons.push('Đang về ' + fmt(intransit) + ' đv, đủ bán ' + fmt(intransit / m.per_day) + ' ngày.');
    }

    // --- 4 quy tắc VÀNG ---

    // 5. Giá lần này tăng quá ngưỡng.
    if (m.price_delta !== null && gt(m.price_delta, N(p.price_up) / 100)) {
        yellow = true;
        reasons.push('Giá tăng ' + pct(m.price_delta) + '.');
    }

    // 6. Bán tháng gần nhất giảm mạnh so bình quân 3 tháng.
    if (m.avg3 > 0 && lt(N(raw.m1), (1 - N(p.trend_down) / 100) * m.avg3)) {
        yellow = true;
        reasons.push('Sức bán giảm ' + pct(1 - N(raw.m1) / m.avg3) + '.');
    }

    // 7. Lô nhập trước tiêu thụ chưa đạt mức tối thiểu.
    if (m.sell_thru !== null && lt(m.sell_thru, N(p.sell_thru) / 100)) {
        yellow = true;
        reasons.push('Lô trước mới tiêu thụ ' + pct(m.sell_thru) + '.');
    }

    // 8. SL đề xuất lệch quá ngưỡng so SL nên mua.
    if (m.dev_rate !== null && gt(Math.abs(m.dev_rate), N(p.dev_max) / 100)) {
        yellow = true;
        reasons.push('Lệch SL nên mua ' + (m.dev_rate > 0 ? '+' : '') + pct(m.dev_rate) + '.');
    }

    const flag = red ? FLAG.RED : (yellow ? FLAG.YELLOW : FLAG.GREEN);
    return { flag, flag_text: FLAG_TEXT[flag], reasons, notes };
}

/** Bảng quy tắc hiển thị cuối trang. */
const RULES = [
    ['red', 'Bán 3 tháng = 0 nhưng còn tồn → hàng chết, cấm mua'],
    ['red', 'DOI sau nhập vượt ngưỡng đỏ → trả đơn, cắt sản lượng'],
    ['red', 'SL cận date vượt tỉ lệ cho phép → xử lý hàng cũ trước'],
    ['red', 'Hàng đang về đã đủ bán ngưỡng ngày mà vẫn đặt thêm'],
    ['yellow', 'Giá lần này tăng quá ngưỡng → yêu cầu văn bản NCC'],
    ['yellow', 'Bán tháng gần nhất giảm mạnh so BQ 3 tháng'],
    ['yellow', 'Lô nhập trước tiêu thụ chưa đạt mức tối thiểu'],
    ['yellow', 'SL đề xuất lệch quá ngưỡng so SL nên mua'],
    ['green', 'Không vi phạm điều kiện nào → duyệt theo phân quyền'],
];

module.exports = { FLAG, FLAG_TEXT, RULES, evaluate, fmt, pct };
