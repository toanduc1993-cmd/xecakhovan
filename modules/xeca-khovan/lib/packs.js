/**
 * Số kiện (YCBS-03 Gói C, YC3-04 — docs/xeca/spec/SPEC-ycbs03-goi-C-so-kien.md, quyết định Ban sản phẩm 01/12/2026 lần 2):
 * SỐ KIỆN LẤY TỪ LILOG, XECA KHÔNG TỰ TÍNH.
 *  - Số kiện từng dòng = wh_inventory_line.qty_box của Lilog (gói gửi `qty_box` theo dòng; chặng 2 kèm `box_group` = mã dòng phiếu:
 *    các dòng lô cùng box_group là MỘT dòng phiếu, số kiện tính một lần). Không tính lại, không làm tròn, không đổi sang "x thùng + y lẻ".
 *  - Tổng số kiện của yêu cầu = tổng các dòng (mỗi box_group một lần). Dòng không có số: cảnh báo "Lilog chưa có số kiện".
 *  - Số kiện đếm khi bàn giao (số nguyên): chặng 1 thủ kho nhập "Tổng số kiện thực giao" khi "Xuất kho XECA" (gửi kèm báo xuất kho,
 *    `handover_packs`); chặng 2 Vận hành đối tác nhập ở b17 (thao tác set_packs). Có số này mới có xác nhận nhanh theo kiện.
 */
const SETTING = 'xeca-khovan.packs.enabled';
// Cách nhập số kiện theo thao tác (máy chủ quyết định, ứng dụng hiện theo): quick = xác nhận nhanh theo kiện; count = ô số kiện, vẫn nhập
// từng dòng; record = chỉ ghi lại nếu có.
const MODES = {pick_up: 'quick', receive_handover: 'quick', report_pickup_diff: 'record', stock_in: 'count', deliver: 'count'};
// Số kiện phải nhận của bước = số kiện thực nhận ghi ở bước tham chiếu, không thì "Tổng số kiện thực giao".
const REF_ACTION = {receive_handover: 'pick_up', stock_in: 'receive_handover'};
const MISSING_TEXT = 'Lilog chưa có số kiện';

/** Hiển thị: tối đa hai chữ số thập phân, dấu phẩy thập phân, bỏ số 0 thừa (2,08; 3); chấm phân cách nghìn. Không có số -> ''. */
function fmt(n){
    if (n == null || n === '' || !Number.isFinite(Number(n))) return '';
    const v = Math.round(Number(n) * 100) / 100;
    const [i, d] = String(Math.abs(v)).split('.');
    return (v < 0 ? '-' : '') + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (d ? ',' + d : '');
}

const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * Tổng số kiện Lilog của các dòng (mỗi box_group một lần — chặng 2 nhiều lô một dòng phiếu).
 * @returns {{total: number|null, missing: string[], groups: Map<string, {qty_box, first}>}} total = null khi chưa dòng nào có số
 */
function summary(lines){
    const groups = new Map();
    const missing = [];
    let total = null;
    for (const l of lines || []){
        if (!(Number(l.qty) > 0)) continue;
        const key = l.box_group != null && l.box_group !== '' ? `g:${l.box_group}` : `l:${l.id}`;
        if (groups.has(key)) continue;
        const qb = num(l.qty_box);
        groups.set(key, {qty_box: qb, first: l.id});
        if (qb == null){
            if (!missing.includes(l.product_code)) missing.push(l.product_code);
        } else {
            total = Math.round(((total || 0) + qb) * 100) / 100;
        }
    }
    return {total, missing, groups};
}

async function isOn(client){
    const rs = await client.query('SELECT _value FROM res_setting WHERE id = $1', [SETTING]);
    return rs.rows.length > 0 && ['1', 'true', 'on', 'yes'].includes(String(rs.rows[0]._value).trim().toLowerCase());
}

const isCount = v => Number.isInteger(v) && v >= 0;

/** "Tổng số kiện thực giao" đang lưu (meta.packs.handover), null nếu chưa có. */
function handoverOf(req){
    const p = (req && req.meta && req.meta.packs) || {};
    return Number.isInteger(p.handover) ? p.handover : null;
}

/** Số kiện phải nhận (đếm) của thao tác: số thực nhận ở bước tham chiếu, không thì tổng số kiện thực giao; null = không có. */
function expectedFor(req, prevReceived){
    if (Number.isInteger(prevReceived)) return prevReceived;
    return handoverOf(req);
}

/**
 * Chuẩn bị input theo số kiện (trước guard của máy trạng thái). null = không áp dụng (tắt, thao tác không có ô số kiện, không nhập số kiện).
 * Xác nhận nhanh chỉ khi có số phải nhận; không có thì số kiện chỉ được ghi lại, vẫn nhập từng dòng.
 * @returns {null | {input, errors: string[], info: {mode, expected, received, diff}}}
 */
function prepare({action, input, enabled, expected, refLines}){
    const mode = MODES[action];
    if (!enabled || !mode || input.packs_received == null || input.packs_received === '') return null;
    const received = num(input.packs_received);
    if (!isCount(received)) return {input, errors: ['Số kiện thực nhận phải là số nguyên không âm'], info: null};
    const exp = Number.isInteger(expected) ? expected : null;
    const diff = exp != null && received !== exp;
    const info = {mode, expected: exp, received, diff};
    const errors = [];
    let out = input;
    if (mode === 'quick' && exp != null){
        const noLines = !Array.isArray(input.lines) || input.lines.length === 0;
        if (!diff){
            if (noLines) out = Object.assign({}, input, {lines: refLines.map(l => ({request_line: l.id, qty: l.qty}))});
        } else if (action === 'pick_up'){
            errors.push(`Số kiện thực nhận ${received} khác tổng số kiện thực giao ${exp} — bấm "Báo chênh lệch" để thủ kho điều chỉnh trên Lilog`);
        } else {
            if (!input.reason || !String(input.reason).trim()) errors.push(`Số kiện lệch (${received}/${exp}): phải nhập lý do`);
            if (!Array.isArray(input.photos) || !input.photos.length) errors.push(`Số kiện lệch (${received}/${exp}): bắt buộc ít nhất 1 ảnh`);
            if (noLines) errors.push(`Số kiện lệch (${received}/${exp}): nhập số thực nhận từng dòng để lập biên bản chênh lệch`);
        }
    }
    return {input: out, errors, info};
}

/**
 * Tóm tắt cho màn hình / ứng dụng / in. Số theo dòng: dòng đầu của mỗi dòng phiếu mang số, các dòng lô sau cùng dòng phiếu để '' (same_as).
 * @param {Array} checkpoints [{action, meta}] theo thời gian tăng dần
 */
function view(req, lines, checkpoints, enabled){
    const s = summary(lines);
    let last = null;
    for (const cp of checkpoints || []){
        const r = cp.meta && cp.meta.packs && cp.meta.packs.received;
        if (Number.isInteger(r)) last = {action: cp.action, received: r};
    }
    const firstOf = new Set([...s.groups.values()].map(g => g.first));
    const p = (req && req.meta && req.meta.packs) || {};
    const handover = handoverOf(req);
    return {
        enabled: !!enabled,
        // Số kiện Lilog (không tự tính)
        total: s.total, total_text: fmt(s.total), missing: s.missing, missing_text: s.missing.length ? MISSING_TEXT : '',
        lines: Object.fromEntries((lines || []).map(l => [l.id, firstOf.has(l.id) ? fmt(l.qty_box) : ''])),
        // YCBS-03 đợt 3 (việc 12 — C4): dòng có số do gói integ-XECA tính từ quy cách (Lilog để trống) -> "(gói tính)".
        estimated: Object.fromEntries((lines || []).filter(l => firstOf.has(l.id) && l.qty_box != null && l.qty_box_source === 'package').map(l => [l.id, true])),
        total_estimated: (lines || []).some(l => firstOf.has(l.id) && l.qty_box != null && l.qty_box_source === 'package'),
        // Số kiện đếm khi bàn giao
        handover, handover_by: p.handover_by || null, handover_source: p.handover_source || null,
        expected: last ? last.received : handover,
        last_received: last,
        modes: enabled ? MODES : {},
    };
}

/** Thao tác chỉ có khi bật số kiện — tắt thì không hiện nút (màn hình như bản đang chạy). */
const PACK_ONLY_ACTIONS = ['set_packs'];
const visibleActions = (actions, enabled) => (enabled ? actions : actions.filter(a => !PACK_ONLY_ACTIONS.includes(a)));

module.exports = {SETTING, MODES, REF_ACTION, MISSING_TEXT, PACK_ONLY_ACTIONS, fmt, summary, isOn, handoverOf, expectedFor, prepare, view, visibleActions};
