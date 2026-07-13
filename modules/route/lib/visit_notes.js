/**
 * lib/visit_notes.js — Đọc GHI CHÚ sale ghi khi viếng thăm (bước 5) từ rt_visit_step.
 *
 * Payload bước 'note': { text, competitor_price } — LẦN NÀY CHỈ lấy `text`
 * (competitor_price làm đợt sau, chốt user). Dùng CHUNG cho 3 chỗ hiển thị:
 * báo cáo viếng thăm · màn Check-in điểm bán · panel điểm bán tab Viếng thăm —
 * tránh mỗi chỗ tự query. Mọi hàm SOFT-FAIL: dữ liệu hỏng/DB lỗi → ''/{},
 * KHÔNG ném lỗi làm vỡ cả báo cáo.
 */

/**
 * payload (object hoặc CHUỖI JSON — lịch sử ghi không đồng nhất, xem ghi chú save_step)
 * → nội dung ghi chú. Hỏng → ''.
 */
function noteText(payload) {
    let p = payload;
    if (typeof p === 'string') {
        try { p = JSON.parse(p); } catch (e) { return ''; }
    }
    if (!p || typeof p !== 'object') return '';
    if (p.text == null) return '';
    return String(p.text).trim();
}

/**
 * { [visitId]: 'nội dung ghi chú' } — MỘT truy vấn cho cả danh sách (tránh N+1).
 * Visit không có bước note → không có khoá trong map.
 */
async function notesByVisit(db, visitIds) {
    const out = {};
    const ids = [...new Set((visitIds || []).filter((x) => x != null))];
    if (!ids.length) return out;
    try {
        const Step = db.getModel('rt.visit.step');
        const steps = await Step.search([['visit', 'IN', ids], ['step', '=', 'note']], { limit: 20000 });
        for (const s of steps) out[s.visit] = noteText(s.payload);
    } catch (e) {
        if (db.app && db.app.logger) db.app.logger.warn({ err: e.message }, 'visit_notes.notesByVisit soft-fail');
    }
    return out;
}

/**
 * { [client_uuid]: 'nội dung ghi chú' } — map cho các bản ghi bt_saleman_checkin
 * (cầu nối check-in ↔ visit là client_uuid, xem rt.visit._bridge_checkin).
 * Ghi chú được ghi SAU check-in (bước 5) nên PHẢI đọc tại thời điểm truy vấn,
 * không copy vào bt_saleman_checkin lúc check-in. 2 truy vấn tổng cho cả danh sách.
 */
async function notesByClientUuid(db, clientUuids) {
    const out = {};
    const uuids = [...new Set((clientUuids || []).filter(Boolean))];
    if (!uuids.length) return out;
    try {
        const Visit = db.getModel('rt.visit');
        const visits = await Visit.search([['client_uuid', 'IN', uuids]], { fields: ['id', 'client_uuid'], limit: 20000 });
        if (!visits.length) return out;
        const notes = await notesByVisit(db, visits.map((v) => v.id));
        for (const v of visits) out[v.client_uuid] = notes[v.id] || '';
    } catch (e) {
        if (db.app && db.app.logger) db.app.logger.warn({ err: e.message }, 'visit_notes.notesByClientUuid soft-fail');
    }
    return out;
}

module.exports = { noteText, notesByVisit, notesByClientUuid };
