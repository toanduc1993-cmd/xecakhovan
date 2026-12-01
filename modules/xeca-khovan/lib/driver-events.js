/**
 * Sự kiện tài xế XECA gửi Lilog (YCBS-03 Gói H, quyết định 01/12/2026 lần 2 — xecakhovan/docs/xeca/spec/SPEC-ycbs03-goi-H-van-don-cho-xac-nhan.md §11).
 * Lilog chỉ được "Xuất kho XECA" (bước 7) khi tài xế XECA đã nhận việc (bước 6) — XECA từ chối báo xuất kho trước đó (lib/ingest.js
 * handleStockShipped). Các bước 4–6 vốn không gửi sự kiện, nên Lilog không biết lúc nào được xuất kho.
 *
 *  - transport_request.driver_accepted : chặng 1 vào "Tài xế XECA đã nhận việc" (accept_hn, bước 6).
 *  - transport_request.driver_released : chặng 1 rời "Tài xế XECA đã nhận việc" mà KHÔNG phải nhận hàng (về Đã xác nhận / Đã có lịch /
 *    Đã phân công) — tài xế bị gỡ hoặc đổi. Hiện máy trạng thái không có thao tác nào như vậy (đổi tài xế chỉ xảy ra trước bước 6;
 *    Lilog sửa / huỷ đơn thì Lilog tự biết); quy tắc chung để thao tác thêm sau này tự gửi.
 * Bật bằng thiết lập xeca-khovan.lilog.driver_events (mặc định TẮT). Chỉ bật SAU khi gói integ-xeca trên Lilog nhận được hai loại
 * sự kiện này (gói cũ trả 400 "loại sự kiện lạ": sự kiện hỏng ngay và chặn các sự kiện sau của cùng yêu cầu).
 */
const {S, LEG} = require('./state-machine');

const SETTING = 'xeca-khovan.lilog.driver_events';
const ACCEPTED = 'transport_request.driver_accepted';
const RELEASED = 'transport_request.driver_released';
const RELEASE_TO = [S.WAITING_CONFIRM, S.CONFIRMED, S.SCHEDULED, S.HN_ASSIGNED];

const isTrue = v => ['true', '1', 'bat', 'bật', 'on', 'yes'].includes(String(v == null ? '' : v).trim().toLowerCase());

async function isOn(client){
    try {
        const rs = await client.query('SELECT _value FROM res_setting WHERE id = $1', [SETTING]);
        return rs.rowCount > 0 && isTrue(rs.rows[0]._value);
    } catch (e){
        if (e.code === '42P01') return false;
        throw e;
    }
}

/** Sự kiện tài xế của một lần chuyển trạng thái (chưa xét thiết lập), hoặc null. */
function eventFor(leg, fromStatus, toStatus){
    if (leg !== LEG.HN_TO_SN || fromStatus === toStatus) return null;
    if (toStatus === S.HN_ACCEPTED) return ACCEPTED;
    if (fromStatus === S.HN_ACCEPTED && RELEASE_TO.includes(toStatus)) return RELEASED;
    return null;
}

/**
 * Gửi bù lúc bật thiết lập (ghi chú phát hành Gói H): yêu cầu chặng 1 đang "Tài xế XECA đã nhận việc", chưa nhận báo xuất kho,
 * chưa có sự kiện driver_accepted trong outbox -> thêm một sự kiện vào outbox (dựng từ điểm kiểm accept_hn gần nhất). Không đổi
 * trạng thái, không thêm điểm kiểm. Bộ quét outbox gửi trong vài phút.
 * @returns {{items: Array<{code, source_id, seq}>, applied: boolean}}
 */
async function backfill(client, {apply = false} = {}){
    const transition = require('./transition');
    const rows = (await client.query(
        `SELECT r.* FROM kv_request r
         WHERE r.leg = $1 AND r.status = $2 AND COALESCE(r.shipped_report_no, 0) = 0
           AND NOT EXISTS (SELECT 1 FROM kv_outbox o WHERE o.request = r.id AND o.event_type = $3)
         ORDER BY r.created_at FOR UPDATE`, [LEG.HN_TO_SN, S.HN_ACCEPTED, ACCEPTED])).rows;
    const items = [];
    for (const r of rows){
        const cp = (await client.query(
            `SELECT * FROM kv_checkpoint WHERE request = $1 AND to_status = $2 ORDER BY server_time DESC LIMIT 1`, [r.id, S.HN_ACCEPTED])).rows[0];
        if (!cp) continue;
        const seq = Number(await transition.nextSeq(client, r.id));
        if (apply){
            const env = transition.envelope(ACCEPTED, r, Object.assign({}, cp, {photos: []}), [], new Map(), seq, '');
            await transition.insertOutbox(client, r.id, env);
        }
        items.push({code: r.code, source_id: r.source_id, seq});
    }
    return {items, applied: apply};
}

module.exports = {SETTING, ACCEPTED, RELEASED, RELEASE_TO, isOn, eventFor, backfill, isTrue};
