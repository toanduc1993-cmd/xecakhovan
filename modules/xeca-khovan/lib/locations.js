/**
 * YCBS-03 đợt 3, Gói E phần 2 (tài liệu mục 9.2.1) — cổng vị trí hàng cho Lilog: kv.request.locations({source_ids}), CHỈ ĐỌC, quyền nhận yêu cầu
 * (tài khoản dịch vụ Lilog đang dùng — kv_b01_ingest). Tối đa 200 vận đơn một lần. Mỗi vận đơn: bước hiện tại và tên trạng thái; bên đang giữ hàng
 * (kho tổng, tài xế XECA, tài xế đối tác, kho trung chuyển, bưu điện); họ tên người đang giữ — KHÔNG trả số điện thoại; thời điểm mốc gần nhất;
 * cảnh báo chậm (lib/sla.js). Bốn câu truy vấn cho cả lô (không truy vấn theo từng đơn). Đặc tả: SPEC-ycbs03-dot3-goi-E-hang-dang-di-duong.md mục 2.
 */
const sm = require('./state-machine');
const sla = require('./sla');
const calendar = require('./calendar');
const {KvError, CODES} = require('./errors');

const MAX = 200;
const S = sm.S;

/** Bên đang giữ hàng theo chặng và trạng thái. */
function holderOf(r){
    if (r.leg === sm.LEG.HN_TO_SN){
        // Đối tác từ chối nhận tại bến: hàng vẫn ở tài xế XECA.
        if ([S.PICKED_UP, S.AWAITING_HANDOVER, S.HANDOVER_REFUSED].includes(r.status)) return 'xeca_driver';
        if ([S.HANDED_OVER, S.IN_TRANSIT, S.AWAITING_STOCK_IN].includes(r.status)) return 'partner_driver';
        if ([S.CLOSED, S.COMPLETED, S.ARCHIVED].includes(r.status)) return 'hub';
        return 'warehouse';
    }
    if ([S.SHIPPED].includes(r.status)) return 'partner_driver';
    if ([S.DELIVERED, S.COMPLETED, S.ARCHIVED].includes(r.status)) return 'post';
    return 'hub';
}
const HOLDER_TEXT = {warehouse: 'Kho tổng', xeca_driver: 'Tài xế XECA', partner_driver: 'Tài xế đối tác', hub: 'Kho trung chuyển', post: 'Bưu điện'};

/**
 * @param {object} pool
 * @param {{source_ids: Array<string|number>, source_system?: string}} args
 * @param {Date} [now]
 */
async function locations(pool, args, now = new Date()){
    const ids = [...new Set(((args && args.source_ids) || []).map(x => String(x)))];
    if (!ids.length) return {items: []};
    if (ids.length > MAX) throw new KvError(CODES.VALIDATION, `Tối đa ${MAX} vận đơn một lần`);
    const source = (args && args.source_system) || 'lilog-btcom';
    const reqs = (await pool.query(
        `SELECT r.id, r.code, r.leg, r.status, r.source_id, r.hub, r.hn_driver, r.sn_driver, r.trip, r.drop_point, r.meta, r.updated_at,
                h.name AS hub_name, h.partner, t.driver AS trip_driver
         FROM kv_request r LEFT JOIN kv_hub h ON h.id = r.hub LEFT JOIN kv_trip t ON t.id = r.trip
         WHERE r.source_system = $1 AND r.source_id = ANY($2::text[])`, [source, ids])).rows;
    const parties = [...new Set(reqs.flatMap(r => [r.hn_driver, r.sn_driver, r.trip_driver]).filter(Boolean))];
    const names = new Map(parties.length ? (await pool.query('SELECT id, name FROM res_party WHERE id = ANY($1::int[])', [parties])).rows.map(p => [p.id, p.name]) : []);
    const last = new Map(reqs.length ? (await pool.query(
        `SELECT DISTINCT ON (request) request, step, server_time FROM kv_checkpoint WHERE request = ANY($1::uuid[]) ORDER BY request, server_time DESC`,
        [reqs.map(r => r.id)])).rows.map(c => [c.request, c]) : []);
    const holidays = await calendar.holidays(pool).catch(() => new Set());
    const items = reqs.map(r => {
        const h = holderOf(r);
        const who = h === 'xeca_driver' ? names.get(r.hn_driver)
            : h === 'partner_driver' ? names.get(r.leg === sm.LEG.HN_TO_SN ? r.sn_driver : r.trip_driver)
                : h === 'hub' ? r.hub_name : h === 'post' ? (r.drop_point && r.drop_point.name) : 'Kho tổng BTCOM';
        const cp = last.get(r.id);
        const warnings = sla.SLA_STATUSES.includes(r.status) ? sla.evaluate(r, now, holidays).map(d => d.text) : [];
        return {source_id: r.source_id, code: r.code, leg: r.leg, step: cp ? cp.step : null, status: r.status,
            status_text: sm.statusText(r.status, r.partner), holder: h, holder_text: HOLDER_TEXT[h], holder_name: who || null,
            last_at: cp ? new Date(cp.server_time).toISOString() : (r.updated_at ? new Date(r.updated_at).toISOString() : null), warnings};
    });
    return {items, missing: ids.filter(id => !reqs.some(r => r.source_id === id))};
}

module.exports = {locations, holderOf, HOLDER_TEXT, MAX};
