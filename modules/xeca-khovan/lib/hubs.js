/**
 * Kho trung chuyển (hub) của đối tác — ADR XK-0006, SPEC §2b.
 *  - Ingest: payload.hub -> upsert kv_hub theo code (chỉ trường Lilog gửi; không ghi đè trường vận hành nhập).
 *  - Geofence b8/b11 + tờ khai b9 lấy theo hub của yêu cầu (không có setting dự phòng — chưa có dữ liệu thật).
 */
const crypto = require('crypto');

/**
 * Upsert hub theo code: chỉ các trường Lilog gửi (code, name, partner, address, lat, lng);
 * trường vận hành nhập trên web (điểm bàn giao, bán kính, thông tin tờ khai) không bị ghi đè.
 * @returns {Promise<string>} id hub
 */
async function upsertHub(client, hub){
    const rs = await client.query(
        `INSERT INTO kv_hub (id, code, name, partner, address, lat, lng, active, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, true, NOW(), NOW())
         ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, partner = COALESCE(EXCLUDED.partner, kv_hub.partner),
            address = COALESCE(EXCLUDED.address, kv_hub.address), lat = COALESCE(EXCLUDED.lat, kv_hub.lat),
            lng = COALESCE(EXCLUDED.lng, kv_hub.lng), updated_at = NOW()
         RETURNING id`,
        [crypto.randomUUID(), String(hub.code), hub.name || String(hub.code), hub.partner || null, hub.address || null,
            hub.lat ?? null, hub.lng ?? null]);
    return rs.rows[0].id;
}

async function loadHub(client, id){
    if (!id) return null;
    return (await client.query('SELECT * FROM kv_hub WHERE id = $1', [id])).rows[0] || null;
}

const point = (lat, lng) => (lat != null && lng != null && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))
    ? {lat: Number(lat), lng: Number(lng)} : null);

const DEFAULT_RADIUS_M = 500;

/** Geofence của yêu cầu theo hub: thiếu toạ độ = không kiểm (không lấy toạ độ chỗ khác). */
function geoFor(hub){
    if (!hub) return {station: null, warehouse: null, radius_m: DEFAULT_RADIUS_M};
    return {
        station: point(hub.station_lat, hub.station_lng),
        warehouse: point(hub.lat, hub.lng),
        radius_m: Number(hub.radius_m) > 0 ? Number(hub.radius_m) : DEFAULT_RADIUS_M,
        hub_name: hub.name,
    };
}

/** Thông tin tờ khai: người gửi (BTCOM) từ setting; người nhận / đơn vị vận tải / tuyến từ hub. */
function partiesFor(hub, sender){
    const v = x => (x == null ? '' : String(x));
    const h = hub || {};
    return {
        sender,
        receiver: {name: v(h.receiver_name || h.name), address: v(h.receiver_address || h.address),
            id_no: v(h.receiver_id_no), phone: v(h.receiver_phone)},
        carrier: {name: v(h.carrier_name || (h.partner ? `Nhà xe ${h.partner}` : '')),
            address: v(h.carrier_address), phone: v(h.carrier_phone)},
        route: v(h.route),
    };
}

/**
 * Kho trung chuyển [party] được gán (kv_hub_user — SPEC §2c). Bảng chưa sync (42P01) thì coi như chưa gán: code mới chạy
 * trước khi chạy `setup.js db --sync -m kv.hub.user` không làm hỏng cả app, người dùng giữ phạm vi cũ.
 */
async function hubsOfParty(client, party){
    if (!party) return [];
    try {
        return (await client.query('SELECT hub FROM kv_hub_user WHERE party = $1', [party])).rows.map(r => r.hub);
    } catch (e){
        if (e.code === '42P01') return [];
        throw e;
    }
}

module.exports = {upsertHub, loadHub, geoFor, partiesFor, hubsOfParty};
