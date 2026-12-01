/**
 * Phiếu xuất kho 03 liên mẫu PX (YCBS-01 §7.2, SPEC-ycbs01 §8.2) — in ở b17. Thuần: dựng dữ liệu in và kiểm trường bắt buộc.
 * Liên 1 bưu điện giữ, liên 2 đối tác, liên 3 XECA. Không có cột lô, không in QR. Số phiếu = mã phiếu OUT của Lilog.
 */
const {vndWords} = require('./vnd-words');
// vnQty / qtyCell (số lượng, khối lượng: dấu chấm phân cách nghìn, dấu phẩy thập phân) — dùng chung với tờ khai (lib/tokhai.js).
const {vnTime, vnDate, vnNum, vnQty, qtyCell, sheetName} = require('./tokhai');
const contact = require('./contact');

const PRINT_CATEGORY = 'xk.printable.px';
// Ô nhãn liên theo mẫu mặc định (print-templates/phieu-xuat-kho.js — lưới 40 cột, YCBS-03 gói A).
const {COPY_CELL} = require('../print-templates/phieu-xuat-kho');
const COPY_TEXT = ['Liên 1 – Bưu điện giữ', 'Liên 2 – Đối tác lưu', 'Liên 3 – XECA'];

const round3 = n => Math.round(Number(n || 0) * 1000) / 1000;
const money = n => Math.round(Number(n || 0));
/** 1125000 -> "1.125.000" (in trên phiếu). */
const vnd = n => String(money(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
/**
 * Giá trị ô Giá / Tiền của dòng hàng: số nguyên đồng (mẫu định dạng "45.000" bằng VND_FORMAT); từ 1 tỷ đồng trở lên trả chuỗi có
 * dấu chấm (có ≥ 2 dấu chấm nên bộ in không đổi thành số; định dạng có điều kiện của mẫu chỉ phủ tới 999.999.999).
 */
const vndCell = n => (money(n) >= 1e9 ? vnd(n) : money(n));

/** Số kiện: số lượng ÷ quy cách; lẻ ghi "x thùng + y <đơn vị>". Thiếu quy cách -> null. */
function packText(qty, packSize, unit){
    const q = Number(qty);
    const p = Number(packSize);
    if (!(p > 0)) return null;
    const boxes = Math.floor(round3(q / p));
    const rest = round3(q - boxes * p);
    if (rest <= 0) return `${boxes} thùng`;
    return boxes > 0 ? `${boxes} thùng + ${vnQty(rest)} ${unit || ''}`.trim() : `${vnQty(rest)} ${unit || ''}`.trim();
}

/**
 * Lỗi dữ liệu (chặn in — AC phiếu PX; YCBS-03 §2.2 mục 3): bốn ô bắt buộc của điểm giao không được trống, không được là giá trị
 * giữ chỗ (thiết lập xeca-khovan.print.invalid_values), số điện thoại đúng định dạng. Thông báo nêu ô và giá trị đang có.
 * @param {{invalid?: string[]}} [opts] danh sách giá trị giữ chỗ (contact.loadInvalid); thiếu thì dùng mặc định
 */
function missingFields(req, lines, opts = {}){
    const errors = [];
    if (!req.source_inv_code) errors.push('Thiếu mã phiếu xuất kho (OUT) của Lilog');
    errors.push(...contact.dropProblems(req.drop_point, opts.invalid || contact.DEFAULT_INVALID));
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
        // Cột "Mã vụ việc" đã bỏ (quyết định 01/12/2026). qty / weight_kg in dạng chữ theo kiểu Việt Nam; ô in tính lại ở printData.
        return {
            index: i + 1, code: l.product_code, name: l.product_name, unit: l.unit || '', qty_value: qty, qty: vnQty(qty), qty_cell: qtyCell(qty),
            packs: packText(qty, l.pack_size, l.unit) || '', weight_value: round3(l.weight), weight_kg: vnQty(l.weight), weight_cell: qtyCell(l.weight),
            price: vnd(l.unit_price), amount: vnd(amount), price_cell: vndCell(l.unit_price), amount_cell: vndCell(amount),
            amount_value: amount, expired_date: vnDate(l.expired_date),
        };
    });
    const total = items.reduce((s, i) => s + i.amount_value, 0);
    const totalPacks = items.reduce((s, i, k) => s + (Number(p.lines[k].pack_size) > 0 ? Math.floor(round3(i.qty_value / Number(p.lines[k].pack_size))) : 0), 0);
    const who = contact.splitContact(drop);
    const taxId = String(h.receiver_id_no || '').trim();
    return {
        no: p.req.source_inv_code,
        request_code: p.req.code,
        header: {name: h.receiver_name || h.partner || '', address: h.receiver_address || h.address || '', tax_id: taxId,
            // Kho chưa khai mã số thuế: ô trống, KHÔNG in chữ "MST:" (quyết định 7).
            tax_text: taxId ? `MST: ${taxId}` : '', phone: h.receiver_phone || ''},
        issued_text: vnTime(p.at),
        receiver_unit: drop.name || '', receiver_address: drop.address || '',
        // Hai dòng riêng (YCBS-03 §2.2 mục 4); số điện thoại in dạng đã chuẩn hoá (quyết định 3).
        receiver_name: who.name, receiver_phone: who.phone ? contact.normalizePhone(who.phone) : '',
        description: `Xuất trước đơn hàng ${p.req.v4_order_code || ''} cho ${drop.name || ''}`.replace(/\s+/g, ' ').trim(),
        lines: items,
        total_qty: vnQty(items.reduce((s, i) => s + i.qty_value, 0)),
        total_weight: vnQty(items.reduce((s, i) => s + i.weight_value, 0)),
        total_packs: totalPacks,
        total_amount: vnd(total),
        total_value: total,
        total_words: vndWords(total),
        prepared_by: p.printedBy || '',
        set_text: p.set && p.set.n > 1 ? `Bộ ${p.set.i}/${p.set.n}` : '',
    };
}

/** "45.000" / 45000 -> 45000 (bản chụp cũ lưu Giá dạng chuỗi có dấu chấm). */
const parseVnd = v => (typeof v === 'number' ? v : Number(String(v == null ? '' : v).replace(/\./g, '').replace(',', '.')) || 0);

/**
 * Dữ liệu in của phiếu xuất kho từ bản chụp kv_document.data (lập ở b17) — nhận CẢ bản chụp trước YCBS-03 gói A (qty / weight_kg là
 * số, price chuỗi "45.000", receiver_contact ghép, không có price_cell, tax_text) lẫn bản chụp mới. Các ô in tính lại lúc in, nên phiếu
 * lập trước đây in lại cũng đúng mẫu mới. Không đổi bản chụp.
 */
function printData(data, printNo = 1){
    const d = data || {};
    const lines = (d.lines || []).map(l => {
        const qty = l.qty_value != null ? Number(l.qty_value) : Number(l.qty) || 0;
        const weight = l.weight_value != null ? Number(l.weight_value) : Number(l.weight_kg) || 0;
        const amount = l.amount_value != null ? Number(l.amount_value) : parseVnd(l.amount);
        return Object.assign({}, l, {qty_value: qty, qty: vnQty(qty), qty_cell: qtyCell(qty), weight_value: weight, weight_kg: vnQty(weight), weight_cell: qtyCell(weight),
            price_cell: vndCell(parseVnd(l.price)), amount_cell: vndCell(amount), amount_value: amount});
    });
    const who = d.receiver_name !== undefined ? {name: d.receiver_name, phone: d.receiver_phone}
        : contact.splitContact({contact: d.receiver_contact});
    const h = d.header || {};
    const taxId = String(h.tax_id || '').trim();
    return Object.assign({}, d, {
        header: Object.assign({}, h, {tax_text: h.tax_text !== undefined ? h.tax_text : taxId ? `MST: ${taxId}` : ''}),
        receiver_name: who.name || '', receiver_phone: who.phone ? contact.normalizePhone(who.phone) : '',
        lines,
        total_qty: vnQty(lines.reduce((s, l) => s + l.qty_value, 0)),
        total_weight: vnQty(lines.reduce((s, l) => s + l.weight_value, 0)),
        reprint_text: printNo > 1 ? `BẢN IN LẠI LẦN ${printNo - 1}` : '',
    });
}

/**
 * @param {string} [setText] "Bộ i/n" (ghi ở ô nhãn liên)
 * @param {string} [no] mã phiếu OUT — đưa vào tên sheet để chân trang in "OUT.… · Liên n · Trang x"
 */
function copies(setText, no){
    return COPY_TEXT.map((t, i) => ({cell: COPY_CELL, text: setText ? `${t} · ${setText}` : t, name: sheetName(no, i + 1)}));
}

module.exports = {buildPx, printData, missingFields, packText, vnNum, vnQty, vnd, vndCell, copies, PRINT_CATEGORY, COPY_CELL};
