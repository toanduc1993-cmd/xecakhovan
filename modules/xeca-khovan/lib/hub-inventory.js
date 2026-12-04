/**
 * YCBS-03 đợt 3, Gói F (YC3-08; tài liệu mục 10.2) — tồn kho hiện tại, nhật ký nhập xuất, báo cáo nhập – xuất – tồn, đối chiếu tồn và phiếu
 * "Báo lệch tồn" của kho trung chuyển. Lilog vẫn là sổ tồn kho: XECA chỉ đọc (lib/stock.js qua cổng tra tồn, cổng nhật ký của gói 2.2.0),
 * KHÔNG sửa số trên Lilog. Đặc tả: docs/xeca/spec/SPEC-ycbs03-dot3-goi-F-ton-kho-trung-chuyen.md.
 *  - Phạm vi: Vận hành đối tác chỉ kho của đối tác mình (kv_hub_user); Vận hành XECA mọi kho.
 *  - Chỉ khi bật xeca-khovan.hub_inventory.enabled (menu đọc lúc khởi động).
 */
const {getProvider, SETTING: PROVIDERS} = require('./providers');
const {KvError, CODES} = require('./errors');
const stock = require('./stock');

const SETTING = 'xeca-khovan.hub_inventory.enabled';
const MAX_DAYS = 31;
// Báo cáo nhập – xuất – tồn cần nhật ký từ đầu kỳ tới hôm nay: tối đa 3 lần gọi (93 ngày trở lại).
const MAX_BACK_DAYS = 93;

const r3 = n => Math.round(Number(n || 0) * 1000) / 1000;
const vnToday = (now = new Date()) => new Date(now.getTime() + 7 * 3600e3).toISOString().slice(0, 10);
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400e3);
const isDay = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

async function isOn(client){
    const rs = await client.query('SELECT _value FROM res_setting WHERE id = $1', [SETTING]);
    return rs.rows.length > 0 && ['1', 'true', 'on', 'yes'].includes(String(rs.rows[0]._value).trim().toLowerCase());
}

/** Kho người dùng được xem: allHubs = Vận hành XECA / xem tất cả; ngược lại kho của đối tác (kv_hub_user). */
async function visibleHubs(pool, {allHubs, partyHubs}){
    const rs = await pool.query('SELECT id, code, name, partner FROM kv_hub WHERE active ORDER BY partner, name');
    return allHubs ? rs.rows : rs.rows.filter(h => (partyHubs || []).includes(h.id));
}

function checkRange(from, to){
    if (!isDay(from) || !isDay(to)) throw new KvError(CODES.VALIDATION, 'Chọn từ ngày, đến ngày (YYYY-MM-DD)');
    if (to < from) throw new KvError(CODES.VALIDATION, 'Đến ngày phải từ từ ngày trở đi');
    if (daysBetween(from, to) + 1 > MAX_DAYS) throw new KvError(CODES.VALIDATION, `Tối đa ${MAX_DAYS} ngày một lần`);
}

const keyOf = l => `${l.product_code}|${l.lot || ''}|${l.expired_date || ''}`;
/** Tồn thực tế trong kho = khả dụng + đang giữ cho lệnh giao chặng 2 (giữ lô không phải xuất). Gói cũ không trả held -> chỉ khả dụng. */
const onHand = l => r3(Number(l.available || 0) + Number(l.held || 0));

/** Tồn hiện tại + số kiện quy đổi (số lượng ÷ quy cách Lilog, 2 chữ số; không có quy cách thì trống). */
async function stockView(db, hubId, opts = {}){
    const s = await stock.hubStock(db, hubId, opts);
    // Số kiện quy đổi chỉ khi bật số kiện (xeca-khovan.packs.enabled) — tắt thì không có chữ "kiện" nào (lỗi kiểm thử lab 03/12 số 1).
    const packsOn = await require('./packs').isOn(db.pool);
    return Object.assign({}, s, {packs_enabled: packsOn, lines: (s.lines || []).map(l => Object.assign({}, l, {on_hand: onHand(l), held: r3(l.held || 0)},
        packsOn ? {packs_converted: Number(l.items_per_box) > 0 ? Math.round(onHand(l) / Number(l.items_per_box) * 100) / 100 : null} : {}))});
}

/** Nhật ký một kho trong [from, to] (≤ 31 ngày), mỗi dòng gắn yêu cầu XECA (theo mã yêu cầu hoặc mã phiếu). */
async function journal(db, hub, from, to, provider){
    checkRange(from, to);
    const p = provider || await getProvider(db, PROVIDERS.LILOG);
    if (!p || typeof p.journal !== 'function') throw new KvError(CODES.VALIDATION, 'Chưa cấu hình kết nối Lilog BTCOM');
    const lines = await p.journal(hub.code, from, to);
    const codes = [...new Set(lines.map(l => l.xeca_code).filter(Boolean))];
    const invs = [...new Set(lines.map(l => l.inventory_code).filter(Boolean))];
    const reqs = codes.length || invs.length ? (await db.pool.query(
        'SELECT id, code, source_inv_code FROM kv_request WHERE code = ANY($1::text[]) OR source_inv_code = ANY($2::text[])', [codes, invs])).rows : [];
    return lines.map(l => {
        const r = reqs.find(x => (l.xeca_code && x.code === l.xeca_code) || (l.inventory_code && x.source_inv_code === l.inventory_code));
        return Object.assign({}, l, {qty: r3(l.qty), request_id: r ? r.id : null, request_code: r ? r.code : (l.xeca_code || null)});
    });
}

/**
 * Nhập – xuất – tồn theo mặt hàng, lô, hạn dùng cho kỳ [from, to] (≤ 31 ngày, to ≤ hôm nay). Tồn cuối kỳ = tồn hiện tại trên Lilog − biến động sau
 * kỳ; tồn đầu kỳ = tồn cuối kỳ − (nhập − xuất + điều chỉnh) trong kỳ ⇒ đầu kỳ + nhập − xuất + điều chỉnh = cuối kỳ cho từng dòng.
 * @returns {{rows: Array<{product_code, product_name, lot, expired_date, unit, opening, in, out, adjust, closing}>, from, to, fetched_at}}
 */
async function nxt(db, hub, from, to, {provider, now} = {}){
    checkRange(from, to);
    const today = vnToday(now);
    if (to > today) throw new KvError(CODES.VALIDATION, 'Đến ngày không được sau hôm nay');
    if (daysBetween(from, today) + 1 > MAX_BACK_DAYS) throw new KvError(CODES.VALIDATION, `Từ ngày tối đa ${MAX_BACK_DAYS} ngày trước hôm nay`);
    const p = provider || await getProvider(db, PROVIDERS.LILOG);
    if (!p || typeof p.journal !== 'function') throw new KvError(CODES.VALIDATION, 'Chưa cấu hình kết nối Lilog BTCOM');
    // Nhật ký từ đầu kỳ tới hôm nay, từng đoạn ≤ 31 ngày.
    const moves = [];
    for (let a = from; a <= today; a = addDays(a, MAX_DAYS)){
        const b = addDays(a, MAX_DAYS - 1) < today ? addDays(a, MAX_DAYS - 1) : today;
        moves.push(...await p.journal(hub.code, a, b));
    }
    const cur = await stock.hubStock(db, hub.id, {refresh: true, provider: p});
    const m = new Map();
    const row = l => {
        const k = keyOf(l);
        if (!m.has(k)) m.set(k, {product_code: l.product_code, product_name: l.product_name, lot: l.lot || null, expired_date: l.expired_date || null,
            unit: l.unit || null, now: 0, after: 0, in: 0, out: 0, adjust: 0});
        return m.get(k);
    };
    for (const l of cur.lines || []) row(l).now = r3(row(l).now + onHand(l));
    for (const l of moves){
        const x = row(l);
        const day = vnToday(new Date(l.at));
        const q = Number(l.qty);
        if (day > to) x.after = r3(x.after + q);
        else if (day >= from){
            if (l.kind === 'dieu_chinh') x.adjust = r3(x.adjust + q);
            else if (q >= 0) x.in = r3(x.in + q);
            else x.out = r3(x.out - q);
        }
    }
    const rows = [...m.values()].map(x => {
        const closing = r3(x.now - x.after);
        const opening = r3(closing - x.in + x.out - x.adjust);
        return {product_code: x.product_code, product_name: x.product_name, lot: x.lot, expired_date: x.expired_date, unit: x.unit,
            opening, in: x.in, out: x.out, adjust: x.adjust, closing};
    }).filter(r => r.opening || r.in || r.out || r.adjust || r.closing)
        .sort((a, b) => a.product_code.localeCompare(b.product_code) || String(a.lot).localeCompare(String(b.lot)));
    return {hub: {id: hub.id, code: hub.code, name: hub.name}, from, to, fetched_at: cur.fetched_at, rows};
}

/**
 * Đối chiếu tồn: số kiểm đếm thực tế của Vận hành đối tác so với số Lilog (tra mới). Trả các dòng lệch (kể cả lô Lilog không có, và lô Lilog có mà
 * không được đếm khi includeMissing). Không sửa Lilog.
 * @param {Array<{product_code, lot, expired_date, counted}>} counts
 */
function compare(lilogLines, counts, {includeMissing = false} = {}){
    const lilog = new Map((lilogLines || []).map(l => [keyOf(l), l]));
    const out = [];
    const seen = new Set();
    for (const c of counts || []){
        if (c.counted === '' || c.counted == null || !Number.isFinite(Number(c.counted))) continue;
        const k = keyOf(c);
        seen.add(k);
        const l = lilog.get(k);
        const lilogQty = l ? onHand(l) : 0;
        const diff = r3(Number(c.counted) - lilogQty);
        if (diff !== 0) out.push({product_code: c.product_code, product_name: (l && l.product_name) || c.product_name || '', lot: c.lot || null,
            expired_date: c.expired_date || null, unit: (l && l.unit) || c.unit || null, lilog_qty: lilogQty, counted_qty: r3(c.counted), diff});
    }
    if (includeMissing){
        for (const [k, l] of lilog){
            if (!seen.has(k)) out.push({product_code: l.product_code, product_name: l.product_name, lot: l.lot, expired_date: l.expired_date, unit: l.unit,
                lilog_qty: onHand(l), counted_qty: 0, diff: -onHand(l)});
        }
    }
    return out;
}

/** Tin Telegram "Báo lệch tồn". */
function reportText(rep, hub){
    const head = `[XECA] Báo lệch tồn ${rep.code} — ${[hub.partner, hub.name].filter(Boolean).join(' · ')}`;
    const lines = rep.lines.slice(0, 20).map(l => `${l.product_code} lô ${l.lot || '—'}: Lilog ${l.lilog_qty}, đếm ${l.counted_qty} (${l.diff > 0 ? '+' : ''}${l.diff})`);
    return [head, `Người báo: ${rep.created_by}`, ...(rep.note ? [`Ghi chú: ${rep.note}`] : []), ...lines,
        ...(rep.lines.length > 20 ? [`… và ${rep.lines.length - 20} dòng khác`] : []), 'XECA không sửa số trên Lilog — BTCOM kiểm và điều chỉnh trên Lilog'].join('\n');
}

/** CSV UTF-8 có BOM (Excel đọc đúng tiếng Việt). */
function csv(header, data){
    const esc = v => {
        const s = v == null ? '' : String(v);
        return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const vn = v => (typeof v === 'number' ? String(v).replace('.', ',') : v);
    return '﻿' + [header.map(h => esc(h[1]))].concat(data.map(r => header.map(h => esc(vn(typeof h[0] === 'function' ? h[0](r) : r[h[0]])))))
        .map(r => r.join(',')).join('\r\n') + '\r\n';
}
const KIND_TEXT = {nhap: 'Nhập', xuat: 'Xuất', dieu_chinh: 'Điều chỉnh'};
const JOURNAL_COLS = [[r => (r.at ? new Date(new Date(r.at).getTime() + 7 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : ''), 'Thời điểm'],
    [r => KIND_TEXT[r.kind] || r.kind, 'Loại'], ['inventory_code', 'Phiếu kho'], ['order_code', 'Vận đơn'], ['request_code', 'Yêu cầu XECA'],
    ['product_code', 'Mã hàng'], ['product_name', 'Tên hàng'], ['lot', 'Lô'], ['expired_date', 'Hạn dùng'], ['qty', 'Số lượng'], ['unit', 'Đơn vị']];
const NXT_COLS = [['product_code', 'Mã hàng'], ['product_name', 'Tên hàng'], ['lot', 'Lô'], ['expired_date', 'Hạn dùng'], ['unit', 'Đơn vị'],
    ['opening', 'Tồn đầu kỳ'], ['in', 'Nhập'], ['out', 'Xuất'], ['adjust', 'Điều chỉnh'], ['closing', 'Tồn cuối kỳ']];

module.exports = {onHand, SETTING, MAX_DAYS, MAX_BACK_DAYS, isOn, visibleHubs, stockView, journal, nxt, compare, reportText, csv, JOURNAL_COLS, NXT_COLS,
    checkRange, vnToday, addDays};
