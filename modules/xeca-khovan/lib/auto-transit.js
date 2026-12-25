/**
 * Đợt B (B8, anh Toàn duyệt 24/12/2026) — bước 10 "bắt đầu chở về kho" tự động.
 * Tài xế đối tác nhận hàng tại bến (receive_handover, bước 9) thì hệ thống ghi luôn mốc bước 10 (người làm: system) và chuyển
 * "Đang về kho" trong CÙNG giao dịch. Sự kiện gửi Lilog không đổi: "đã nhận tại bến" vẫn dựng từ mốc bước 9 (trạng thái handed_over);
 * bước 10 không phát sự kiện (như bản đang chạy). Tin Zalo / Telegram không đổi (tin của bước 9).
 *
 * Bật bằng thiết lập xeca-khovan.flow.auto_start_transit (mặc định TẮT — tắt thì như bản đang chạy). Khi bật:
 *  - start_transit tới khi đơn đã "Đang về kho" (ứng dụng cũ, hàng đợi ngoại tuyến) trả thành công, không ghi gì — chỉ đúng trường hợp
 *    này (Q3); mọi kiểm tra quyền, phạm vi, bản ứng dụng vẫn như cũ;
 *  - nhắc "đang về kho quá lâu" đếm từ lúc nhận ở bến (mốc bước 9 = lúc vào "Đang về kho"), ngưỡng xeca-khovan.sla.transit_hours (Q2).
 * Đơn đang ở "đã nhận tại bến" lúc bật: giữ nguyên, không tự chuyển — thao tác start_transit vẫn dùng được.
 */
const {S, LEG} = require('./state-machine');
const {isTrue} = require('./driver-events');

const SETTING = 'xeca-khovan.flow.auto_start_transit';
const HOURS_SETTING = 'xeca-khovan.sla.transit_hours';
/** Ngưỡng nhắc "đang về kho quá lâu" khi chưa đặt thiết lập: như bản đang chạy khi tắt; 24 giờ khi bật (Q2). */
const DEFAULT_HOURS = {off: 18, on: 24};

async function readSetting(client, id){
    try {
        const rs = await client.query('SELECT _value FROM res_setting WHERE id = $1', [id]);
        return rs.rowCount ? rs.rows[0]._value : null;
    } catch (e){
        if (e.code === '42P01') return null;
        throw e;
    }
}

async function isOn(client){
    return isTrue(await readSetting(client, SETTING));
}

/** Số giờ của nhắc "đang về kho quá lâu": thiết lập là số dương thì dùng, không thì theo [on]. */
async function transitHours(client, on){
    const v = Number(String(await readSetting(client, HOURS_SETTING) ?? '').replace(',', '.'));
    return Number.isFinite(v) && v > 0 ? v : (on ? DEFAULT_HOURS.on : DEFAULT_HOURS.off);
}

/** Lần chuyển này có kèm bước 10 tự động không (chưa xét thiết lập). */
function applies(req, action, toStatus){
    return !!req && req.leg === LEG.HN_TO_SN && action === 'receive_handover' && toStatus === S.HANDED_OVER;
}

/** start_transit tới khi đơn đã "Đang về kho" và đang bật: coi như đã làm (Q3). */
function isNoop(req, action, on){
    return !!on && !!req && req.leg === LEG.HN_TO_SN && action === 'start_transit' && req.status === S.IN_TRANSIT;
}

/**
 * Ghi bước 10 ngay sau bước 9, trong giao dịch của bước 9. [updated]: dòng kv_request vừa chuyển sang handed_over.
 * Không đổi meta (meta.status_at = lúc nhận ở bến — nhắc "đang về kho" đếm từ đây). Trả về dòng kv_request sau khi chuyển.
 */
async function apply(client, {updated, now, insertCheckpoint, uuid}){
    const upd = await client.query(
        `UPDATE kv_request SET status = $3, version = version + 1, updated_at = NOW() WHERE id = $1 AND version = $2 AND status = $4 RETURNING *`,
        [updated.id, updated.version, S.IN_TRANSIT, S.HANDED_OVER]);
    if (!upd.rowCount) return updated;
    await insertCheckpoint(client, {
        id: uuid(), request: updated.id, step: 10, action: 'start_transit',
        from_status: S.HANDED_OVER, to_status: S.IN_TRANSIT, actor: 'system', server_time: now.toISOString(),
        late_sync: false, photos: [], meta: {auto: true}}, []);
    return upd.rows[0];
}

module.exports = {SETTING, HOURS_SETTING, DEFAULT_HOURS, isOn, transitHours, applies, isNoop, apply};
