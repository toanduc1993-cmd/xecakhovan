/**
 * Tờ khai gửi hàng hóa 02 liên (YCBS-01 §5.3, §7.1; Luật Đường bộ 2024 Điều 68; D09 không có ô biển số).
 * XECA cấp số và sinh tệp; thủ kho BTCOM in tại kho tổng ở b7 (Lilog gọi kv.request.tokhai). Nội dung theo SỐ ĐÃ XUẤT
 * (dòng theo lô sau khi Lilog báo xuất kho — SPEC-ycbs01 T2). Bản chụp lưu ở kv_document.data, không đổi sau khi cấp số.
 * Người gửi lấy từ setting xeca-khovan.tokhai.sender.*; người nhận / đơn vị vận tải / tuyến từ kho trung chuyển (kv_hub).
 */
const PARTY_FIELDS = {sender: ['name', 'address', 'id_no', 'phone']};
const DEFAULTS = {'sender.name': 'Công ty BTCOM'};
const LABEL = {
    sender: 'Người gửi', receiver: 'Người nhận', carrier: 'Đơn vị vận tải',
    name: 'tên', address: 'địa chỉ', id_no: 'số định danh cá nhân / MST', phone: 'điện thoại',
};
const PRINT_CATEGORY = 'xk.printable.tokhai';
// Ô ghi nhãn liên và tên sheet (mẫu mặc định — print-templates/to-khai.js).
const COPY_CELL = 'A3';
const COPIES = [
    {text: 'Liên 1 – BTCOM giữ', name: 'Lien 1'},
    {text: 'Liên 2 – theo hàng, Sao Nghệ lưu', name: 'Lien 2'},
];

/** Danh sách setting cho install(): {id, name, description, _value}. */
function settingDefs(){
    const out = [];
    for (const [party, fields] of Object.entries(PARTY_FIELDS)){
        for (const f of fields){
            const key = `${party}.${f}`;
            out.push({id: `xeca-khovan.tokhai.${key}`, name: `Tờ khai gửi hàng — ${LABEL[party]}: ${LABEL[f]}`,
                description: 'In trên tờ khai gửi hàng hóa tại b7 (Luật Đường bộ 2024 Điều 68)', _value: DEFAULTS[key] || '-'});
        }
    }
    return out;
}

/** Người gửi (BTCOM) từ setting xeca-khovan.tokhai.sender.*. */
async function loadSender(client){
    const rs = await client.query("SELECT id, _value FROM res_setting WHERE id LIKE 'xeca-khovan.tokhai.sender.%'");
    const v = Object.fromEntries(rs.rows.map(r => [r.id.replace('xeca-khovan.tokhai.', ''), r._value === '-' ? '' : r._value]));
    return Object.fromEntries(PARTY_FIELDS.sender.map(f => [f, v[`sender.${f}`] ?? DEFAULTS[`sender.${f}`] ?? '']));
}

const pad = n => String(n).padStart(2, '0');
/** Giờ Việt Nam dạng DD/MM/YYYY HH:mm (dữ liệu in đi qua JSON nên không giữ kiểu Date). */
function vnTime(d){
    const t = new Date(d.getTime() + 7 * 3600 * 1000);
    return `${pad(t.getUTCDate())}/${pad(t.getUTCMonth() + 1)}/${t.getUTCFullYear()} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}
/** YYYY-MM-DD -> DD/MM/YYYY; rỗng -> "—". */
function vnDate(d){
    if (!d) return '—';
    const s = String(d).slice(0, 10);
    const [y, m, day] = s.split('-');
    return day ? `${day}/${m}/${y}` : s;
}
const round3 = n => Math.round(Number(n || 0) * 1000) / 1000;

/** Số tờ khai: TK-<mã KV1>, cấp lại sau khi huỷ thêm hậu tố -A, -B… (YCBS-01 §5.3). */
function tokhaiNo(code, revision){
    return `TK-${code}${revision > 0 ? '-' + String.fromCharCode(64 + revision) : ''}`;
}

/** Trường bắt buộc trên tờ khai (Điều 68): thiếu thì không cấp số, trả danh sách. */
function missingFields(parties){
    const out = [];
    for (const [party, fields] of [['sender', ['name', 'address', 'id_no', 'phone']], ['receiver', ['name', 'address', 'id_no', 'phone']]]){
        for (const f of fields){
            if (!String((parties[party] || {})[f] || '').trim()) out.push(`${LABEL[party]}: thiếu ${LABEL[f]}`);
        }
    }
    if (!String((parties.carrier || {}).name || '').trim()) out.push('Đơn vị vận tải: thiếu tên');
    return out;
}

/**
 * Dựng tờ khai (thuần — không truy cập DB). lines: dòng theo lô của KV1, qty = số đã xuất.
 * @param {{req, lines, parties, no, at: Date}} p
 */
function buildToKhai(p){
    const items = [];
    for (const l of p.lines){
        const qty = Number(l.qty);
        if (!(qty > 0)) continue;
        items.push({code: l.product_code, name: l.product_name, unit: l.unit || '', qty: round3(qty),
            weight_kg: l.weight == null ? '' : round3(l.weight), lot: l.lot || '', expired_date: vnDate(l.expired_date)});
    }
    const route = p.parties.route || 'Kho tổng BTCOM → bến xe → kho trung chuyển';
    return {
        no: p.no,
        request_code: p.req.code,
        issued_at: p.at.toISOString(),
        issued_text: vnTime(p.at),
        sender: p.parties.sender, receiver: p.parties.receiver, carrier: p.parties.carrier,
        route,
        lines: items,
        total_qty: round3(items.reduce((s, i) => s + i.qty, 0)),
        total_weight: round3(items.reduce((s, i) => s + (Number(i.weight_kg) || 0), 0)),
        commitment: 'Người gửi cam kết hàng hóa không thuộc danh mục hàng cấm, hàng nguy hiểm, hàng hóa không có nguồn gốc hợp pháp.',
        qrcode: `xeca:tk=${p.no};kv=${p.req.code}`,
    };
}

/** Dữ liệu in: bản chụp + dòng "BẢN IN LẠI LẦN n" khi in lại. */
function printData(doc, printNo){
    return Object.assign({id: doc.id, code: doc.no}, doc.data, {reprint_text: printNo > 1 ? `BẢN IN LẠI LẦN ${printNo - 1}` : ''});
}

function copies(){
    return COPIES.map(c => Object.assign({cell: COPY_CELL}, c));
}

module.exports = {settingDefs, loadSender, buildToKhai, tokhaiNo, missingFields, printData, copies, vnTime, vnDate, PRINT_CATEGORY, COPY_CELL};
