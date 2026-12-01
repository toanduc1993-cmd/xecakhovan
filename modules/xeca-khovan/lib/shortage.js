/**
 * YCBS-03 Gói J — tài xế XECA báo thiếu hàng ở bước 7 thì báo Lilog (docs/xeca/spec/SPEC-ycbs03-goi-J-bao-thieu-buoc-7.md).
 *  - report_pickup_diff có dòng số thực nhận NHỎ HƠN số đã xuất (kể cả mọi dòng bằng 0) -> sự kiện transport_request.pickup_shortage.
 *  - Chờ Lilog: kv_request.meta.shortage = {report_no, at, mode, all_zero, lines} — khoá nhận hàng (pick_up), nhãn "Đang chờ Lilog cập
 *    nhật số xuất kho", cảnh báo sau 15 phút (approve) / 5 phút (auto). Lilog báo xuất kho lần mới -> xoá; Lilog "Không đồng ý"
 *    (transport_request.shortage_declined) -> mở khoá.
 * Thiết lập xeca-khovan.lilog.pickup_shortage_events: off (mặc định) / approve / auto — đặt GIỐNG integ.xeca.pickup_shortage_mode của Lilog
 * (chỉ dùng cho mốc cảnh báo và lời thông báo; Lilog quyết định có nhập lại hay không).
 */
const SETTING = 'xeca-khovan.lilog.pickup_shortage_events';
const EVENT = 'transport_request.pickup_shortage';
const DECLINED = 'transport_request.shortage_declined';
const MODES = ['off', 'approve', 'auto'];
const WAIT_MS = {approve: 15 * 60 * 1000, auto: 5 * 60 * 1000};
const WAIT_TEXT = 'Đang chờ Lilog cập nhật số xuất kho';

const round3 = n => Math.round(Number(n || 0) * 1000) / 1000;

/** Giá trị thiết lập -> off / approve / auto ("true", "bật" = approve). */
function parseMode(v){
    const s = String(v == null ? '' : v).trim().toLowerCase();
    if (MODES.includes(s)) return s;
    if (['true', '1', 'on', 'yes', 'bật', 'bat'].includes(s)) return 'approve';
    return 'off';
}

async function mode(client){
    try {
        const rs = await client.query('SELECT _value FROM res_setting WHERE id = $1', [SETTING]);
        return rs.rowCount ? parseMode(rs.rows[0]._value) : 'off';
    } catch (e){
        if (e.code === '42P01') return 'off';
        throw e;
    }
}

/** "62:1:2027-03-31" (dòng XECA sau báo xuất kho) -> {origin: "62", lot: "1"}; dòng chưa tách lô -> lot null. */
function splitSource(sourceLineId, lot){
    const origin = String(sourceLineId).split(':')[0];
    return {origin, lot: lot == null || lot === '' ? null : String(lot)};
}

/**
 * Dòng thiếu so với số đã xuất (dòng yêu cầu hiện tại = lần báo xuất kho mới nhất). Số vượt số đã xuất bị máy trạng thái chặn trước
 * (checkLines — quyết định 01/12/2026: bước 7 không cho nhập vượt), nên không có dòng "nhiều hơn".
 * @param {Array} cpLines [{request_line, qty, reason}] — số thực nhận
 * @param {Map} linesById id dòng yêu cầu -> dòng (qty = số đã xuất)
 * @returns {{short: Array, allZero: boolean}}
 */
function classify(cpLines, linesById){
    const short = [];
    for (const l of cpLines){
        const src = linesById.get(l.request_line);
        if (!src) continue;
        const shipped = round3(src.qty);
        const received = round3(l.qty);
        const {origin, lot} = splitSource(src.source_line_id, src.lot);
        const row = {source_line_id: origin, lot, expired_date: src.expired_date ? isoDate(src.expired_date) : null,
            product_code: src.product_code, product_name: src.product_name, unit: src.unit || undefined, qty: received, shipped, received,
            reason: l.reason || undefined};
        if (received < shipped) short.push(row);
    }
    const allZero = cpLines.length > 0 && cpLines.every(l => !(Number(l.qty) > 0));
    return {short, allZero};
}

function isoDate(d){
    if (typeof d === 'string') return d.slice(0, 10);
    const x = new Date(d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

/** Đang chờ Lilog (chưa có báo xuất kho mới, chưa bị Lilog "Không đồng ý"). */
function pending(req){
    const s = req && req.meta && req.meta.shortage;
    return !!s && !s.declined_at && Number(s.report_no) === Number(req.shipped_report_no || 0);
}

/** Tên trạng thái cho web / ứng dụng: đang chờ Lilog thì "Đang chờ Lilog cập nhật số xuất kho" (đợt 1 chưa có nhãn riêng trên ứng dụng). */
function statusTextOf(req, base){
    if (!pending(req)) return base;
    return req.meta.shortage.all_zero ? 'Tài xế báo không có hàng — chờ huỷ đơn' : WAIT_TEXT;
}

/** Ghi thêm vào envelope của sự kiện báo thiếu: lần báo xuất kho đang đối chiếu, dòng thiếu có số đã xuất và thực nhận. */
function decorate(env, req, info){
    Object.assign(env.payload, {report_no: Number(req.shipped_report_no || 0), lines: info.short, all_zero: info.allZero || undefined});
    return env;
}

/**
 * Phần nối của lib/transition.js (dùng chung cho kiểm thử đi đường thật): hành động report_pickup_diff chặng 1 khi thiết lập bật ->
 * {eventType, info, metaShortage} hoặc null (không có dòng thiếu / thiết lập tắt / không phải báo chênh lệch chặng 1).
 * @param {{action, req, cpLines, lines, mode, now, user}} a cpLines = kết quả máy trạng thái (g.lines), lines = dòng yêu cầu hiện tại
 */
function prepare(a){
    if (a.action !== 'report_pickup_diff' || Number(a.req.leg) !== 1 || !a.mode || a.mode === 'off') return null;
    const info = classify(a.cpLines || [], new Map(a.lines.map(l => [l.id, l])));
    if (!info.short.length) return null;
    info.mode = a.mode;
    return {eventType: EVENT, info, metaShortage: {report_no: Number(a.req.shipped_report_no || 0), at: a.now.toISOString(), mode: a.mode,
        all_zero: info.allZero, actor: a.user.username,
        lines: info.short.map(l => ({source_line_id: l.source_line_id, lot: l.lot, shipped: l.shipped, received: l.received}))},
    notifyAction: info.allZero ? 'pickup_empty' : 'pickup_shortage'};
}

module.exports = {prepare, SETTING, EVENT, DECLINED, MODES, WAIT_MS, WAIT_TEXT, parseMode, mode, classify, splitSource, pending, statusTextOf, decorate};
