/**
 * Mẫu tin Zalo chế độ 'basic' (mặc định giai đoạn 1, anh Toàn chốt 22/12/2026) — mẫu riêng, ngắn, KHÔNG dùng formatMessage của Telegram.
 * Chỉ hai loại tin:
 *  1. Yêu cầu mới / SỬA từ BTCOM (b2 chặng 1, b14 chặng 2 — khi XECA nhận đơn từ Lilog).
 *  2. Xác nhận của đối tác kho trung chuyển: b9 nhận hàng tại bến, b12 nhập kho, b18 giao bưu điện; kèm việc không suôn sẻ:
 *     đối tác từ chối, giao bưu điện không được, trả hàng về kho.
 * Chỉ tên / địa chỉ của tổ chức (kho, bưu điện) — KHÔNG đưa họ tên, số điện thoại người nhận (drop_point.contact, receiver_*).
 */
const packs = require('./packs');
const {weightOf} = require('./billing');

const VN_DATE = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric'});
const VN_TIME = new Intl.DateTimeFormat('vi-VN', {timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit',
    day: '2-digit', month: '2-digit', year: 'numeric', hour12: false});

/** Ngày yêu cầu (cột DATE: chuỗi 'YYYY-MM-DD' hoặc Date nửa đêm giờ máy) -> dd/mm/yyyy. */
function vnDate(d){
    if (!d) return '';
    const m = typeof d === 'string' && d.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    return VN_DATE.format(new Date(d));
}

/** Giờ thao tác "HH:mm dd/mm/yyyy" theo giờ Việt Nam. */
function vnTime(ts){
    if (!ts) return '';
    const p = Object.fromEntries(VN_TIME.formatToParts(new Date(ts)).map(x => [x.type, x.value]));
    return `${p.hour}:${p.minute} ${p.day}/${p.month}/${p.year}`;
}

const kg = v => packs.fmt(v == null ? 0 : v) || '0';
const nameOf = p => (p && typeof p === 'object' && p.name ? String(p.name).trim() : '');
const addrOf = p => (p && typeof p === 'object' && p.address ? String(p.address).trim() : '');

const GENERIC_POST = 'bưu điện';
// Phần địa chỉ là cấp xã: "Xã …", "Phường …", "Thị trấn …", "Đặc khu …" (cả dạng viết tắt "X.", "P.", "TT.").
const COMMUNE = /^(xã|phường|thị trấn|đặc khu|x\.|p\.|tt\.)\s*\S/iu;
/** Phần cấp xã của [address] (tách theo dấu phẩy); không có thì ''. */
function communeOf(address){
    return String(address || '').normalize('NFC').split(',').map(x => x.trim()).find(x => COMMUNE.test(x)) || '';
}
/**
 * Tên bưu điện trong tin giao bưu điện (anh Toàn 25/12/2026): trên chính thức mọi drop_point.name đều là "Bưu điện" — tên trống hoặc đúng
 * bằng "Bưu điện" thì ghi kèm xã lấy từ địa chỉ ("Bưu điện Xã Vạn An"); không tách được xã thì ghi kèm cả địa chỉ.
 * Địa chỉ đã bắt đầu bằng "Bưu điện …" thì dùng luôn phần đầu đó (ycbs03.4-rc.2).
 */
function postName(p){
    const name = nameOf(p);
    if (name && name.normalize('NFC').toLowerCase() !== GENERIC_POST) return name;
    const addr = addrOf(p);
    // ycbs03.4-rc.2 (anh Toàn 25/12/2026): địa chỉ đã bắt đầu bằng "Bưu điện …" thì dùng luôn phần đó làm tên ("Bưu điện Cửa Lò"),
    // không ghép thành "Bưu điện Bưu điện …".
    const head = (addr.normalize('NFC').split(',')[0] || '').trim();
    if (head.toLowerCase().startsWith(GENERIC_POST) && head.length > GENERIC_POST.length) return head;
    const where = communeOf(addr) || addr;
    return where ? `Bưu điện ${where}` : (name || '(chưa có tên)');
}

const NEW_ACTIONS = {ingest: 'Yêu cầu mới từ BTCOM', source_update: 'Yêu cầu SỬA từ BTCOM'};
const PARTNER_ACTIONS = ['receive_handover', 'stock_in', 'deliver', 'reject', 'delivery_failed', 'return_to_warehouse'];
const BASIC_ACTIONS = new Set([...Object.keys(NEW_ACTIONS), ...PARTNER_ACTIONS]);

/** Tin [n] có thuộc chế độ 'basic' không (chỉ theo thao tác; tin dựng sẵn — nhắc, bảng kê, cảnh báo — không thuộc). */
function isBasic(n){
    return !!n && !n.zalo_text && BASIC_ACTIONS.has(n.action);
}

/**
 * Dòng số kiện / số lượng của yêu cầu mới: "Số kiện: n · Khối lượng: x kg" khi bật số kiện (xeca-khovan.packs.enabled) và mọi dòng có số
 * kiện Lilog; không thì "<tổng số lượng> đơn vị · <số mặt hàng> mặt hàng · Khối lượng: x kg".
 */
function amountLine(lines, weight, packsOn){
    const live = lines.filter(l => Number(l.qty) > 0);
    const s = packs.summary(live);
    const w = `Khối lượng: ${kg(weight)} kg`;
    if (packsOn && s.total != null && !s.missing.length) return `Số kiện: ${packs.fmt(s.total)} · ${w}`;
    const qty = live.reduce((t, l) => t + Number(l.qty), 0);
    const items = new Set(live.map(l => l.product_code)).size;
    return `${packs.fmt(qty) || '0'} đơn vị · ${items} mặt hàng · ${w}`;
}

/** Tin yêu cầu mới / sửa từ BTCOM. */
function newRequestText(n, req, lines, packsOn){
    const hub = req.hub_name || '(chưa có kho trung chuyển)';
    const route = Number(req.leg) === 2
        ? `Chặng 2: ${hub} → ${nameOf(req.drop_point) || '(chưa có bưu điện)'}${addrOf(req.drop_point) ? ` (${addrOf(req.drop_point)})` : ''}`
        : `Chặng 1: ${nameOf(req.pickup) || '(chưa có kho lấy hàng)'} → ${hub}`;
    return [
        `[XECA] ${NEW_ACTIONS[n.action]} — ${req.code}`,
        route,
        amountLine(lines, req.total_weight, packsOn),
        `Ngày cần đi: ${vnDate(req.requested_date) || '(chưa có)'}`,
    ].join('\n');
}

/** Tin xác nhận của đối tác (một dòng). [cp] = mốc của thao tác: {at, meta}; [cpLines] = dòng số thực tế của mốc. */
function partnerText(n, req, {cp, lines, cpLines, packsOn}){
    const who = req.partner || req.hub_name || 'Đối tác';
    const at = vnTime(cp && cp.at);
    const head = `[XECA] ${req.code} — ${who}`;
    const tail = at ? ` · ${at}` : '';
    const reason = `Lý do: ${n.reason || '(không ghi)'}`;
    switch (n.action){
    case 'receive_handover':
        return `${head} ĐÃ NHẬN HÀNG tại bến${tail}`;
    case 'stock_in': {
        const diff = Number(n.diff) > 0 || !!(n.flags && (n.flags.expired || n.flags.damaged));
        return `${head} ĐÃ NHẬP KHO · ${kg(weightOf(lines, cpLines))} kg${tail}${diff ? ' · có chênh lệch' : ''}`;
    }
    case 'deliver': {
        const counted = cp && cp.meta && cp.meta.packs && Number.isInteger(cp.meta.packs.received) ? cp.meta.packs.received : null;
        const amount = packsOn && counted != null
            ? `${counted} kiện`
            : `${packs.fmt(cpLines.reduce((t, l) => t + Number(l.qty || 0), 0)) || '0'} đơn vị`;
        return `${head} ĐÃ GIAO BƯU ĐIỆN ${postName(req.drop_point)} · ${amount}${tail}`;
    }
    case 'reject':
        return `${head} TỪ CHỐI yêu cầu · ${reason}${tail}`;
    case 'delivery_failed':
        return `${head} GIAO BƯU ĐIỆN KHÔNG ĐƯỢC · ${reason}${tail}`;
    case 'return_to_warehouse':
        return `${head} TRẢ HÀNG VỀ KHO${tail}`;
    default:
        return null;
    }
}

/**
 * Nội dung tin 'basic' của [n]; null khi không thuộc chế độ basic hoặc không còn yêu cầu.
 * Đọc yêu cầu, kho, dòng hàng; với tin của đối tác đọc mốc mới nhất của thao tác (giờ: giờ máy, đồng hồ lệch thì giờ máy chủ).
 */
async function basicText(db, n){
    if (!isBasic(n) || !n.request_id) return null;
    const req = (await db.pool.query(
        `SELECT r.id, r.code, r.leg, r.pickup, r.drop_point, r.requested_date, r.total_weight, h.name AS hub_name, h.partner
         FROM kv_request r LEFT JOIN kv_hub h ON h.id = r.hub WHERE r.id = $1`, [n.request_id])).rows[0];
    if (!req) return null;
    const lines = (await db.pool.query(
        `SELECT id, product_code, qty, weight, unit_weight, qty_box, box_group FROM kv_request_line WHERE request = $1 ORDER BY sort_order, id`,
        [req.id])).rows;
    const packsOn = await packs.isOn(db.pool);
    if (NEW_ACTIONS[n.action]) return newRequestText(n, req, lines, packsOn);
    const cp = (await db.pool.query(
        `SELECT id, CASE WHEN clock_flag OR client_time IS NULL THEN server_time ELSE client_time END AS at, meta
         FROM kv_checkpoint WHERE request = $1 AND action = $2 ORDER BY server_time DESC LIMIT 1`, [req.id, n.action])).rows[0] || null;
    const cpLines = cp ? (await db.pool.query('SELECT request_line, qty FROM kv_checkpoint_line WHERE checkpoint = $1', [cp.id])).rows : [];
    return partnerText(n, req, {cp, lines, cpLines, packsOn});
}

module.exports = {BASIC_ACTIONS, NEW_ACTIONS, isBasic, basicText, newRequestText, partnerText, amountLine, vnDate, vnTime, communeOf, postName};
