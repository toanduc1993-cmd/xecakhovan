/**
 * Phiếu xuất kho 03 liên mẫu PX (YCBS-01 §7.2, SPEC-ycbs01 §8.2) — in ở b17. Thuần: dựng dữ liệu in và kiểm trường bắt buộc.
 * Liên 1 bưu điện giữ, liên 2 đối tác, liên 3 XECA. Không có cột lô, không in QR. Số phiếu = mã phiếu OUT của Lilog.
 */
const {vndWords} = require('./vnd-words');
const {vnTime, vnDate} = require('./tokhai');

const PRINT_CATEGORY = 'xk.printable.px';
const COPY_CELL = 'H1';
const COPY_TEXT = ['Liên 1 – Bưu điện giữ', 'Liên 2 – Đối tác lưu', 'Liên 3 – XECA'];

const round3 = n => Math.round(Number(n || 0) * 1000) / 1000;
const money = n => Math.round(Number(n || 0));
/** 1125000 -> "1.125.000" (in trên phiếu). */
const vnd = n => String(money(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** Số kiện: số lượng ÷ quy cách; lẻ ghi "x thùng + y <đơn vị>". Thiếu quy cách -> null. */
function packText(qty, packSize, unit){
    const q = Number(qty);
    const p = Number(packSize);
    if (!(p > 0)) return null;
    const boxes = Math.floor(round3(q / p));
    const rest = round3(q - boxes * p);
    if (rest <= 0) return `${boxes} thùng`;
    return boxes > 0 ? `${boxes} thùng + ${rest} ${unit || ''}`.trim() : `${rest} ${unit || ''}`.trim();
}

/** Lỗi thiếu dữ liệu (chặn in — AC phiếu PX). */
function missingFields(req, lines){
    const errors = [];
    const drop = req.drop_point || {};
    if (!req.source_inv_code) errors.push('Thiếu mã phiếu xuất kho (OUT) của Lilog');
    if (!String(drop.name || '').trim()) errors.push('Thiếu đơn vị nhận hàng (bưu điện)');
    if (!String(drop.address || '').trim()) errors.push('Thiếu địa chỉ bưu điện');
    if (!String(drop.contact || '').trim()) errors.push('Thiếu người nhận / số điện thoại tại bưu điện');
    for (const l of lines){
        if (!l.unit) errors.push(`Dòng ${l.product_code}: thiếu đơn vị tính`);
        if (!(Number(l.pack_size) > 0)) errors.push(`Dòng ${l.product_code}: thiếu quy cách đóng gói`);
        if (l.unit_price == null || !(Number(l.unit_price) >= 0)) errors.push(`Dòng ${l.product_code}: thiếu đơn giá`);
        if (!l.expired_date) errors.push(`Dòng ${l.product_code}: thiếu hạn sử dụng`);
    }
    return errors;
}

/**
 * @param {{req, lines, hub, printedBy, at: Date, set: {i, n}}} p
 */
function buildPx(p){
    const h = p.hub || {};
    const drop = p.req.drop_point || {};
    const items = p.lines.map((l, i) => {
        const qty = round3(l.qty);
        const amount = money(qty * Number(l.unit_price));
        return {
            index: i + 1, code: l.product_code, name: l.product_name, unit: l.unit || '', qty,
            packs: packText(qty, l.pack_size, l.unit) || '', weight_kg: round3(l.weight), kind: 'Bán',
            price: vnd(l.unit_price), amount: vnd(amount), amount_value: amount, expired_date: vnDate(l.expired_date),
        };
    });
    const total = items.reduce((s, i) => s + i.amount_value, 0);
    const totalPacks = items.reduce((s, i, k) => s + (Number(p.lines[k].pack_size) > 0 ? Math.floor(round3(i.qty / Number(p.lines[k].pack_size))) : 0), 0);
    return {
        no: p.req.source_inv_code,
        request_code: p.req.code,
        header: {name: h.receiver_name || h.partner || '', address: h.receiver_address || h.address || '', tax_id: h.receiver_id_no || '',
            phone: h.receiver_phone || ''},
        issued_text: vnTime(p.at),
        receiver_unit: drop.name || '', receiver_address: drop.address || '',
        receiver_contact: drop.contact || '',
        description: `Xuất trước đơn hàng ${p.req.v4_order_code || ''} cho ${drop.name || ''}`.replace(/\s+/g, ' ').trim(),
        lines: items,
        total_qty: round3(items.reduce((s, i) => s + i.qty, 0)),
        total_weight: round3(items.reduce((s, i) => s + i.weight_kg, 0)),
        total_packs: totalPacks,
        total_amount: vnd(total),
        total_value: total,
        total_words: vndWords(total),
        prepared_by: p.printedBy || '',
        set_text: p.set && p.set.n > 1 ? `Bộ ${p.set.i}/${p.set.n}` : '',
    };
}

function copies(setText){
    return COPY_TEXT.map((t, i) => ({cell: COPY_CELL, text: setText ? `${t} · ${setText}` : t, name: `Lien ${i + 1}`}));
}

module.exports = {buildPx, missingFields, packText, copies, PRINT_CATEGORY, COPY_CELL};
