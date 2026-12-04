/**
 * YCBS-03 đợt 3, Gói D (YC3-03, YC3-06) — khối "Người nhận" / "Người giao" theo người xem, sự kiện đổi người nhận từ Lilog.
 * Đặc tả: docs/xeca/spec/SPEC-ycbs03-dot3-goi-D-nguoi-nhan.md.
 *
 * Mọi thứ ở đây chỉ chạy khi bật xeca-khovan.receiver.enabled (mặc định tắt) — tắt thì chi tiết yêu cầu, ứng dụng như bản đang chạy.
 *  - Chặng 1, tài xế XECA: người nhận tại bến = tài xế đối tác được gán ở bước 3; chưa gán thì người nhận BTCOM nhập ở bước 1.
 *  - Chặng 1, tài xế đối tác: người nhận = kho trung chuyển (tên kho, người phụ trách, số điện thoại của kho); người giao = tài xế XECA được gán.
 *  - Chặng 2: người nhận tại bưu điện = điểm giao Lilog gửi (contact_name / contact_phone; đổi được bằng transport_request.receiver_updated).
 *  - Số điện thoại: tài xế được gán khi đơn chưa đóng; Vận hành XECA; Vận hành đối tác chỉ khi bật xeca-khovan.receiver.partner_ops_phone.
 *  - Thiếu người nhận: chỉ cảnh báo; từ ngày xeca-khovan.receiver.block_from (nếu đặt) thì chặn bước tài xế XECA nhận việc (b6).
 */
const sm = require('./state-machine');

const SETTING = {
    ENABLED: 'xeca-khovan.receiver.enabled',
    PARTNER_OPS_PHONE: 'xeca-khovan.receiver.partner_ops_phone',
    BLOCK_FROM: 'xeca-khovan.receiver.block_from',
    // Ngày chặn đã báo Telegram lần gần nhất (hệ thống tự ghi) — lùi ngày thì báo nhóm XECA.
    BLOCK_FROM_NOTIFIED: 'xeca-khovan.receiver.block_from_notified',
};

const TRUE = ['1', 'true', 'on', 'yes'];
async function readSetting(client, id){
    const rs = await client.query('SELECT _value FROM res_setting WHERE id = $1', [id]);
    const v = rs.rows.length ? rs.rows[0]._value : null;
    return v == null || v === '-' ? null : String(v).trim();
}
const isTrue = v => v != null && TRUE.includes(String(v).toLowerCase());
const isOn = async client => isTrue(await readSetting(client, SETTING.ENABLED));

/** Ngày chặn 'YYYY-MM-DD' (giờ Việt Nam) hoặc null. */
function parseDay(v){
    return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}
const vnDay = now => new Date(now.getTime() + 7 * 3600e3).toISOString().slice(0, 10);

/**
 * Khối người nhận cho một người xem (thuần — kiểm thử).
 * @param {object} req kv_request (có receiver_phone đọc riêng)
 * @param {{roles: string[], isXecaOps: boolean, isPartnerOps: boolean, partnerOpsPhone: boolean,
 *   parties: Map<number, {name, mobile}>, hub: object|null}} ctx
 * @returns {{receiver: {kind, title, name, person?, phone?, address, time?, note?}, deliverer?: {title, name, phone?},
 *   missing: boolean, phone_visible: boolean, changed_at: string|null}}
 */
function build(req, ctx){
    const roles = ctx.roles || [];
    const terminal = sm.TERMINAL_STATUSES.includes(req.status);
    const assigned = roles.length > 0;
    const phoneVisible = assigned ? !terminal : (ctx.isXecaOps || (ctx.isPartnerOps && ctx.partnerOpsPhone));
    const party = id => (id && ctx.parties && ctx.parties.get(id)) || null;
    const hub = ctx.hub || {};
    let receiver;
    let deliverer;
    if (req.leg === sm.LEG.HN_TO_SN){
        if (roles.includes(sm.ROLE.DRV_SN) && !roles.includes(sm.ROLE.DRV_HN)){
            // Tài xế đối tác: giao về kho trung chuyển; người giao tại bến là tài xế XECA.
            receiver = {kind: 'hub', title: 'Kho trung chuyển nhận hàng', name: hub.name || '', person: hub.receiver_name || '',
                phone: hub.receiver_phone || '', address: hub.address || ''};
            const hn = party(req.hn_driver);
            deliverer = {title: 'Người giao tại bến (tài xế XECA)', name: hn ? hn.name : '', phone: hn ? hn.mobile || '' : ''};
        } else {
            const sn = party(req.sn_driver);
            receiver = sn
                ? {kind: 'partner_driver', title: 'Người nhận tại bến (tài xế đối tác)', name: sn.name || '', phone: sn.mobile || ''}
                : {kind: 'btcom_input', title: 'Người nhận tại bến (BTCOM nhập, chưa gán tài xế đối tác)', name: req.receiver_name || '',
                    phone: req.receiver_phone || '', note: req.receiver_note || ''};
            Object.assign(receiver, {address: hub.station_name || 'Bến xe', time: req.pickup_time || req.receiver_time || null});
        }
    } else {
        const d = req.drop_point || {};
        receiver = {kind: 'post', title: 'Người nhận tại bưu điện', name: d.contact_name || '', phone: d.contact_phone || '',
            address: [d.name, d.address].filter(Boolean).join(' · '), note: req.receiver_note || ''};
    }
    const missing = !String(receiver.name || receiver.person || '').trim() || !String(receiver.phone || '').trim();
    if (!phoneVisible){
        delete receiver.phone;
        if (deliverer) delete deliverer.phone;
    }
    return {receiver, ...(deliverer ? {deliverer} : {}), missing, phone_visible: !!phoneVisible,
        changed_at: req.receiver_changed_at ? new Date(req.receiver_changed_at).toISOString() : null};
}

/** Họ tên, số di động của các tài xế (res_party). */
async function partiesOf(client, ids){
    const list = [...new Set(ids.filter(Boolean))];
    if (!list.length) return new Map();
    const rs = await client.query('SELECT id, name, mobile FROM res_party WHERE id = ANY($1::int[])', [list]);
    return new Map(rs.rows.map(r => [r.id, {name: r.name, mobile: r.mobile}]));
}

/**
 * Khối người nhận cho chi tiết yêu cầu (đúng chỗ models/kv.request.js detail gọi). null khi tắt thiết lập.
 * @param {object} client pg
 * @param {object} req kv_request (cần receiver_phone — đọc lại vì search() bỏ cột này)
 */
async function blockFor(client, req, {roles, isXecaOps, isPartnerOps, hub}){
    if (!(await isOn(client))) return null;
    const full = Object.assign({}, req, (await client.query('SELECT receiver_phone, receiver_note, receiver_changed_at FROM kv_request WHERE id = $1',
        [req.id])).rows[0] || {});
    const partnerOpsPhone = isTrue(await readSetting(client, SETTING.PARTNER_OPS_PHONE));
    return build(full, {roles, isXecaOps, isPartnerOps, partnerOpsPhone, hub, parties: await partiesOf(client, [req.hn_driver, req.sn_driver])});
}

/**
 * Kiểm thiếu người nhận khi tài xế XECA nhận việc (b6, chặng 1). Trả lỗi (chuỗi) khi phải chặn, null nếu không.
 * Chưa tới ngày chặn (hoặc không đặt ngày): không chặn — chi tiết yêu cầu đã cảnh báo (missing).
 */
async function acceptBlock(client, req, now = new Date()){
    if (req.leg !== sm.LEG.HN_TO_SN || !(await isOn(client))) return null;
    const from = parseDay(await readSetting(client, SETTING.BLOCK_FROM));
    if (!from || vnDay(now) < from) return null;
    const full = Object.assign({}, req, (await client.query('SELECT receiver_name, receiver_phone FROM kv_request WHERE id = $1', [req.id])).rows[0] || {});
    const b = build(full, {roles: [sm.ROLE.DRV_HN], parties: await partiesOf(client, [req.sn_driver]), hub: null});
    return b.missing ? `Chưa có người nhận tại bến (họ tên và số điện thoại) — Vận hành XECA bổ sung trước khi nhận việc (chặn từ ${from})` : null;
}

/**
 * Việc hằng ngày: ngày chặn bị lùi (so với lần đã báo) thì báo nhóm Telegram XECA, rồi ghi lại ngày đã báo.
 * @param {(text: string) => Promise} sendOps gửi nhóm Telegram vận hành XECA
 * @param {(id: string, value: string) => Promise} saveSetting ghi res_setting qua model
 */
async function notifyBlockDate(client, sendOps, saveSetting){
    const cur = parseDay(await readSetting(client, SETTING.BLOCK_FROM));
    const seen = parseDay(await readSetting(client, SETTING.BLOCK_FROM_NOTIFIED));
    if (!cur || cur === seen) return {skipped: true};
    if (seen && cur > seen) await sendOps(`Ngày bắt đầu chặn nhận việc khi thiếu người nhận được lùi từ ${seen} sang ${cur}`);
    await saveSetting(SETTING.BLOCK_FROM_NOTIFIED, cur);
    return {notified: !!(seen && cur > seen), from: seen, to: cur};
}

module.exports = {SETTING, build, blockFor, acceptBlock, notifyBlockDate, partiesOf, isOn, parseDay};
