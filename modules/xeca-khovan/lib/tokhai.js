/**
 * Tờ khai gửi hàng hóa 02 liên (YCBS-01 §5.3, §7.1; Luật Đường bộ 2024 Điều 68; D09 không có ô biển số).
 * XECA cấp số và sinh tệp; thủ kho BTCOM in tại kho tổng ở b7 (Lilog gọi kv.request.tokhai). Nội dung theo SỐ ĐÃ XUẤT
 * (dòng theo lô sau khi Lilog báo xuất kho — SPEC-ycbs01 T2). Bản chụp lưu ở kv_document.data, không đổi sau khi cấp số.
 * Người gửi lấy từ setting xeca-khovan.tokhai.sender.*; người nhận / đơn vị vận tải / tuyến từ kho trung chuyển (kv_hub).
 */
const packs = require('./packs'); // YCBS-03 Gói C: định dạng số kiện Lilog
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
    {text: 'Liên 1 – BTCOM giữ'},
    {text: 'Liên 2 – theo hàng, Sao Nghệ lưu'},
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
 * Cảnh báo giá trị giữ chỗ / số điện thoại sai định dạng trên tờ khai (YCBS-03 gói A, quyết định 6): CHỈ cảnh báo, không chặn cấp số.
 * Ô trống do missingFields chặn riêng. @returns {string[]}
 */
function placeholderWarnings(parties, invalid){
    const contact = require('./contact');
    const out = [];
    const check = (party, f) => {
        const v = String((parties[party] || {})[f] || '').trim();
        if (!v) return;
        if (contact.isPlaceholder(v, invalid)) out.push(`${LABEL[party]}: ${LABEL[f]} "${v}" là giá trị giữ chỗ`);
        else if (f === 'phone' && contact.phoneProblem(v)) out.push(`${LABEL[party]}: ${LABEL[f]} "${v}" sai định dạng (${contact.phoneProblem(v)})`);
    };
    for (const party of ['sender', 'receiver']) for (const f of ['name', 'address', 'id_no', 'phone']) check(party, f);
    for (const f of ['name', 'address', 'phone']) check('carrier', f);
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
        // YCBS-03 Gói C: tổng số kiện Lilog (qty_box) — chỉ khi bật số kiện; dòng nào Lilog chưa có số thì để trống.
        ...(p.packs ? {total_packs: p.packs.missing.length ? null : p.packs.total} : {}),
        commitment: 'Người gửi cam kết hàng hóa không thuộc danh mục hàng cấm, hàng nguy hiểm, hàng hóa không có nguồn gốc hợp pháp.',
        qrcode: `xeca:tk=${p.no};kv=${p.req.code}`,
    };
}

/**
 * Số lượng / khối lượng in trên chứng từ (YCBS-03 §2.2 mục 5, dùng chung phiếu xuất kho và tờ khai): tối đa 3 chữ số thập phân,
 * bỏ số 0 thừa, dấu phẩy thập phân. 26.25 -> "26,25"; 25 -> "25"; 1200 -> "1200"; 0.1235 -> "0,124". KHÔNG dùng dấu chấm phân cách
 * nghìn: bộ in của lõi đổi chuỗi "1.200" thành số 1,2 (core/db/models/excel-worker.js, ngoài phạm vi sửa).
 */
function vnNum(n){
    const v = round3(n);
    const [int, dec] = Math.abs(v).toFixed(3).replace(/0+$/, '').replace(/\.$/, '').split('.');
    return `${v < 0 ? '-' : ''}${int}${dec ? ',' + dec : ''}`;
}

/**
 * Số lượng in trên chứng từ (góp ý 01/12/2026 mục 2): như vnNum, thêm dấu chấm phân cách hàng nghìn. 1396 -> "1.396";
 * 1396.5 -> "1.396,5"; 26.25 -> "26,25".
 */
function vnQty(n){
    const [int, dec] = vnNum(Math.abs(round3(n))).split(',');
    return `${round3(n) < 0 ? '-' : ''}${int.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${dec ? ',' + dec : ''}`;
}
// Định dạng số nguyên có dấu chấm phân cách nghìn cho ô số lượng / tiền của dòng hàng (mẫu in gắn vào cột).
const INT_FORMAT = '[>=1000000]#\\.000\\.000;[>=1000]#\\.000;0';
/**
 * Giá trị ô số lượng của dòng hàng: bộ in của lõi đổi mọi chuỗi trông giống số thành số, nên "1.396" (một dấu chấm) sẽ thành 1,396.
 * Số nguyên dưới 1 tỷ truyền dạng số (cột mang INT_FORMAT in "1.396"); số lẻ ("1.396,5" có dấu phẩy) và từ 1 tỷ (≥ 2 dấu chấm)
 * truyền chuỗi — bộ in giữ nguyên.
 */
const qtyCell = n => (Number.isInteger(round3(n)) && Math.abs(round3(n)) < 1e9 ? round3(n) : vnQty(n));

/**
 * Dữ liệu in: bản chụp + dòng "BẢN IN LẠI LẦN n" khi in lại + số lượng / khối lượng (tính lúc in, nên tờ khai đã cấp trước
 * đây in lại cũng đúng định dạng; bản chụp giữ nguyên số). Số lượng và khối lượng có dấu chấm phân cách nghìn (góp ý 01/12/2026).
 */
function printData(doc, printNo){
    const d = doc.data || {};
    const noWeight = l => l.weight_kg === '' || l.weight_kg == null;
    const lines = (d.lines || []).map(l => Object.assign({}, l, {qty_text: vnQty(l.qty), qty_cell: qtyCell(l.qty),
        weight_text: noWeight(l) ? '' : vnQty(l.weight_kg), weight_cell: noWeight(l) ? '' : qtyCell(l.weight_kg)}));
    return Object.assign({id: doc.id, code: doc.no}, d, {lines, total_qty_text: vnQty(d.total_qty), total_weight_text: vnQty(d.total_weight),
        total_packs_text: d.total_packs != null && d.total_packs !== '' ? `Số kiện: ${packs.fmt(d.total_packs)}` : '',
        reprint_text: printNo > 1 ? `BẢN IN LẠI LẦN ${printNo - 1}` : ''});
}

/**
 * Tên sheet của một liên — chân trang mẫu in ghi "&A · Trang &P", nên tên sheet là "<mã phiếu> · Liên n" (góp ý 01/12/2026 mục 1).
 * Excel: tối đa 31 ký tự, không có : \ / ? * [ ]. Mã quá dài thì cắt phần mã, giữ "Liên n" (tên sheet phải khác nhau).
 */
function sheetName(code, i){
    const tail = ` · Liên ${i}`;
    const head = String(code || '').replace(/[:\\/?*[\]]/g, '-').replace(/^'+|'+$/g, '').trim();
    return head ? `${head.slice(0, 31 - tail.length)}${tail}` : `Liên ${i}`;
}

/** @param {string} [no] số tờ khai — đưa vào tên sheet để chân trang in "TK-… · Liên n · Trang x". */
function copies(no){
    return COPIES.map((c, i) => Object.assign({cell: COPY_CELL}, c, {name: sheetName(no, i + 1)}));
}

module.exports = {settingDefs, loadSender, buildToKhai, tokhaiNo, missingFields, placeholderWarnings, printData, vnNum, vnQty, qtyCell,
    INT_FORMAT, sheetName, copies, vnTime, vnDate, PRINT_CATEGORY, COPY_CELL};
