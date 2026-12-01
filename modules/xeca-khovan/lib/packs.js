/**
 * Số kiện (YCBS-03 Gói C, YC3-04 — docs/xeca/spec/SPEC-ycbs03-goi-C-so-kien.md). Một chỗ tính duy nhất: phiếu xuất kho, tờ khai,
 * màn hình, ứng dụng, bảng kê đều lấy từ đây. Gói integ-XECA chép NGUYÊN hàm thuần ở phần đầu tệp (lib/packs.js của gói) —
 * kiểm thử hai bên chạy cùng tệp ca mẫu test/fixtures/goi-c/packs-cases.json.
 *
 * Số kiện của yêu cầu = tổng số thùng nguyên của các dòng + số kiện gom hàng lẻ (do người soạn hàng nhập).
 * Chặng 2: vận hành đối tác sửa được tổng số kiện (có ghi người sửa) — khi đó tổng sửa tay thay cho phép tính.
 */

// ---- Phần thuần — chép sang gói integ-XECA (giữ nguyên) ----
const round3 = n => Math.round(Number(n || 0) * 1000) / 1000;
const vnQty = n => {
    const v = round3(n);
    const [i, d] = String(Math.abs(v)).split('.');
    return (v < 0 ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (d ? ',' + d : '');
};

/** Số thùng nguyên của một dòng; thiếu quy cách -> null. */
function boxesOf(qty, packSize){
    const p = Number(packSize);
    if (!(p > 0)) return null;
    return Math.floor(round3(Number(qty) / p));
}

/** Số lẻ còn lại sau các thùng nguyên (đơn vị dòng); thiếu quy cách -> null. */
function restOf(qty, packSize){
    const b = boxesOf(qty, packSize);
    return b == null ? null : round3(Number(qty) - b * Number(packSize));
}

/** "x thùng + y <đơn vị>"; thiếu quy cách -> null. */
function packText(qty, packSize, unit){
    const b = boxesOf(qty, packSize);
    if (b == null) return null;
    const rest = restOf(qty, packSize);
    if (rest <= 0) return `${b} thùng`;
    return b > 0 ? `${b} thùng + ${vnQty(rest)} ${unit || ''}`.trim() : `${vnQty(rest)} ${unit || ''}`.trim();
}

/**
 * Tổng kiện của một tập dòng.
 * @param {Array<{qty, pack_size, unit, product_code}>} lines
 * @param {{loose?: number|null, total?: number|null}} [opts] loose = kiện gom lẻ; total = tổng sửa tay (chặng 2)
 * @returns {{boxes, loose, computed, total, overridden, has_rest, missing: string[], text}}
 *   computed = thùng nguyên + kiện gom lẻ; total = tổng sửa tay nếu có, không thì computed.
 *   missing: mã hàng thiếu quy cách (không tính được thùng). has_rest: có dòng còn hàng lẻ (cần kiện gom lẻ).
 */
function summary(lines, opts = {}){
    let boxes = 0;
    let hasRest = false;
    const missing = [];
    for (const l of lines || []){
        if (!(Number(l.qty) > 0)) continue;
        const b = boxesOf(l.qty, l.pack_size);
        if (b == null){
            if (!missing.includes(l.product_code)) missing.push(l.product_code);
            continue;
        }
        boxes += b;
        if (restOf(l.qty, l.pack_size) > 0) hasRest = true;
    }
    const loose = opts.loose == null || opts.loose === '' ? null : Math.max(0, Math.floor(Number(opts.loose)));
    const computed = boxes + (loose || 0);
    const manual = opts.total == null || opts.total === '' ? null : Math.max(0, Math.floor(Number(opts.total)));
    const total = manual == null ? computed : manual;
    const parts = [`${boxes} thùng`];
    if (loose) parts.push(`${loose} kiện gom lẻ`);
    const text = manual == null ? `${total} kiện (${parts.join(' + ')})` : `${total} kiện (sửa tay; tính theo quy cách: ${computed})`;
    return {boxes, loose, computed, total, overridden: manual != null, has_rest: hasRest, missing, text};
}
// ---- Hết phần thuần ----

const SETTING = 'xeca-khovan.packs.enabled';
// Cách nhập số kiện theo thao tác (máy chủ quyết định, ứng dụng hiện theo): quick = xác nhận nhanh theo kiện (khớp thì tự điền
// số từng dòng, lệch thì lý do + ảnh + từng dòng); count = thêm ô số kiện, vẫn nhập từng dòng; record = chỉ ghi lại nếu có.
const MODES = {pick_up: 'quick', receive_handover: 'quick', report_pickup_diff: 'record', stock_in: 'count', deliver: 'count'};
// Số kiện phải nhận của một bước = số kiện thực nhận ghi ở bước tham chiếu (nếu có), không thì tính từ số tham chiếu.
const REF_ACTION = {receive_handover: 'pick_up', stock_in: 'receive_handover', deliver: 'ship'};

async function isOn(client){
    const rs = await client.query('SELECT _value FROM res_setting WHERE id = $1', [SETTING]);
    return rs.rows.length > 0 && ['1', 'true', 'on', 'yes'].includes(String(rs.rows[0]._value).trim().toLowerCase());
}

const intOrNull = v => (v == null || v === '' ? null : Number(v));
const isCount = v => Number.isInteger(v) && v >= 0;

/** Thông tin số kiện đang lưu trên yêu cầu (meta.packs). */
function stored(req){
    return (req && req.meta && req.meta.packs) || {};
}

/**
 * Số kiện phải nhận cho [action]: số thực nhận ở bước tham chiếu (prevReceived), không thì tính từ số tham chiếu của dòng.
 * @param {Map} refQty số tham chiếu theo dòng (rỗng = số của dòng)
 */
function expectedFor(req, lines, refQty, prevReceived){
    if (Number.isInteger(prevReceived)) return {total: prevReceived, from: 'previous'};
    const p = stored(req);
    const s = summary(lines.map(l => Object.assign({}, l, {qty: refQty && refQty.has(l.id) ? refQty.get(l.id) : l.qty})),
        {loose: p.loose, total: p.total});
    return {total: s.missing.length ? null : s.total, from: 'computed', summary: s};
}

/**
 * Chuẩn bị input theo số kiện (chạy trước guard của máy trạng thái). Không bật thiết lập hoặc thao tác không có cách nhập kiện -> null.
 * @returns {null | {input, errors: string[], info: {mode, expected, received, diff}}}
 */
function prepare({action, input, enabled, expected, refLines}){
    const mode = MODES[action];
    if (!enabled || !mode || input.packs_received == null || input.packs_received === '') return null;
    const received = intOrNull(input.packs_received);
    const errors = [];
    if (!isCount(received)) return {input, errors: ['Số kiện thực nhận phải là số nguyên không âm'], info: null};
    const exp = expected == null ? null : expected;
    const diff = exp != null && received !== exp;
    const info = {mode, expected: exp, received, diff};
    let out = input;
    if (mode === 'quick'){
        const noLines = !Array.isArray(input.lines) || input.lines.length === 0;
        if (exp == null){
            if (noLines) errors.push('Chưa tính được số kiện phải nhận (thiếu quy cách đóng gói) — nhập số từng dòng');
        } else if (!diff){
            // Khớp: hệ thống tự ghi số thực nhận từng dòng bằng số phải nhận.
            if (noLines) out = Object.assign({}, input, {lines: refLines.map(l => ({request_line: l.id, qty: l.qty}))});
        } else {
            if (action === 'pick_up'){
                errors.push(`Số kiện thực nhận ${received} khác số kiện đã xuất ${exp} — bấm "Báo chênh lệch" để thủ kho điều chỉnh trên Lilog`);
            } else {
                if (!input.reason || !String(input.reason).trim()) errors.push(`Số kiện lệch (${received}/${exp}): phải nhập lý do`);
                if (!Array.isArray(input.photos) || !input.photos.length) errors.push(`Số kiện lệch (${received}/${exp}): bắt buộc ít nhất 1 ảnh`);
                if (noLines) errors.push(`Số kiện lệch (${received}/${exp}): nhập số thực nhận từng dòng để lập biên bản chênh lệch`);
            }
        }
    }
    return {input: out, errors, info};
}

/**
 * Tóm tắt số kiện cho màn hình / ứng dụng / in: phải nhận hiện tại (số thực nhận gần nhất đã ghi, không thì tính), theo dòng.
 * @param {Array} checkpoints [{action, meta}] theo thời gian tăng dần
 */
function view(req, lines, checkpoints, enabled){
    const p = stored(req);
    const s = summary(lines, {loose: p.loose, total: p.total});
    let last = null;
    for (const cp of checkpoints || []){
        const r = cp.meta && cp.meta.packs && cp.meta.packs.received;
        if (Number.isInteger(r)) last = {action: cp.action, received: r};
    }
    return {
        enabled: !!enabled,
        boxes: s.boxes, loose: s.loose, computed: s.computed, total: s.total, overridden: s.overridden, text: s.text,
        expected: last ? last.received : (s.missing.length ? null : s.total),
        last_received: last,
        missing: s.missing, has_rest: s.has_rest,
        loose_by: p.loose_by || null, loose_source: p.loose_source || null, total_by: p.total_by || null, total_reason: p.total_reason || null,
        lines: Object.fromEntries((lines || []).map(l => [l.id, packText(l.qty, l.pack_size, l.unit)])),
        modes: enabled ? MODES : {},
    };
}

module.exports = {round3, vnQty, boxesOf, restOf, packText, summary, SETTING, MODES, REF_ACTION, isOn, stored, expectedFor, prepare, view};
