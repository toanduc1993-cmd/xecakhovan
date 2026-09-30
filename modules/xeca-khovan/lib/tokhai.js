/**
 * Tờ khai gửi hàng hóa điện tử tại b9 (SPEC §6.4; Luật Đường bộ 2024 Điều 68; TT 36/2024/TT-BGTVT).
 * Chụp dữ liệu 1 lần khi Sao Nghệ nhận hàng tại bến -> kv_request.meta.tokhai (không đổi về sau).
 * Thông tin các bên lấy từ setting xeca-khovan.tokhai.* (quyết định D11 — hệ thống không tự quyết pháp nhân).
 */
const PARTY_FIELDS = {
    sender: ['name', 'address', 'id_no', 'phone'],
    receiver: ['name', 'address', 'id_no', 'phone'],
    carrier: ['name', 'address', 'phone'],
};
const DEFAULTS = {
    'sender.name': 'Công ty BTCOM',
    'receiver.name': 'Kho Sao Nghệ',
    'carrier.name': 'Nhà xe Sao Nghệ',
    route: 'Bến xe Nước Ngầm (Hà Nội) → Kho Sao Nghệ (Nghi Lộc, Nghệ An)',
};
const LABEL = {
    sender: 'Người gửi', receiver: 'Người nhận', carrier: 'Đơn vị vận tải',
    name: 'tên', address: 'địa chỉ', id_no: 'số định danh cá nhân / MST', phone: 'điện thoại',
};

/** Danh sách setting cho install(): {id, name, description, _value}. */
function settingDefs(){
    const out = [];
    for (const [party, fields] of Object.entries(PARTY_FIELDS)){
        for (const f of fields){
            const key = `${party}.${f}`;
            out.push({id: `xeca-khovan.tokhai.${key}`, name: `Tờ khai gửi hàng — ${LABEL[party]}: ${LABEL[f]}`,
                description: 'In trên tờ khai gửi hàng hóa tại b9 (Luật Đường bộ 2024 Điều 68)', _value: DEFAULTS[key] || '-'});
        }
    }
    out.push({id: 'xeca-khovan.tokhai.route', name: 'Tờ khai gửi hàng — tuyến', description: 'Điểm nhận hàng → điểm đến', _value: DEFAULTS.route});
    return out;
}

async function loadParties(client){
    const rs = await client.query("SELECT id, _value FROM res_setting WHERE id LIKE 'xeca-khovan.tokhai.%'");
    const v = Object.fromEntries(rs.rows.map(r => [r.id.replace('xeca-khovan.tokhai.', ''), r._value === '-' ? '' : r._value]));
    const out = {route: v.route || DEFAULTS.route};
    for (const [party, fields] of Object.entries(PARTY_FIELDS)){
        out[party] = Object.fromEntries(fields.map(f => [f, v[`${party}.${f}`] ?? DEFAULTS[`${party}.${f}`] ?? '']));
    }
    return out;
}

const pad = n => String(n).padStart(2, '0');
/** Giờ Việt Nam dạng DD/MM/YYYY HH:mm (dữ liệu in đi qua JSON nên không giữ kiểu Date). */
function vnTime(d){
    const t = new Date(d.getTime() + 7 * 3600 * 1000);
    return `${pad(t.getUTCDate())}/${pad(t.getUTCMonth() + 1)}/${t.getUTCFullYear()} ${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`;
}
const round3 = n => Math.round(Number(n || 0) * 1000) / 1000;

/**
 * Dựng tờ khai (thuần — không truy cập DB).
 * @param {object} p {req, lines (kv_request_line), received [{request_line, qty}], parties, handedBy, receivedBy, vehiclePlate, at}
 */
function buildToKhai(p){
    const qtyOf = new Map((p.received || []).map(l => [l.request_line, Number(l.qty)]));
    const items = [];
    for (const l of p.lines){
        const qty = qtyOf.has(l.id) ? qtyOf.get(l.id) : Number(l.qty);
        if (!(qty > 0)) continue; // dòng không nhận thì không ký gửi
        const perUnit = Number(l.qty) > 0 && l.weight != null ? Number(l.weight) / Number(l.qty) : null;
        items.push({code: l.product_code, name: l.product_name, unit: l.unit || '', qty: round3(qty),
            weight_kg: perUnit == null ? '' : round3(perUnit * qty), lot: l.lot || ''});
    }
    return {
        no: `TK-${p.req.code}`,
        request_code: p.req.code,
        issued_at: p.at.toISOString(),
        issued_text: vnTime(p.at),
        sender: p.parties.sender, receiver: p.parties.receiver, carrier: p.parties.carrier,
        route: p.parties.route,
        vehicle_plate: p.vehiclePlate || '',
        lines: items,
        total_qty: round3(items.reduce((s, i) => s + i.qty, 0)),
        total_weight: round3(items.reduce((s, i) => s + (Number(i.weight_kg) || 0), 0)),
        handed_by: p.handedBy || '',
        received_by: p.receivedBy || '',
        qrcode: `xeca:kv=${p.req.code}`,
    };
}

/** Chụp tờ khai trong transaction b9. */
async function snapshot(client, {req, lines, received, user, input, at}){
    const parties = await loadParties(client);
    const names = await client.query('SELECT id, name FROM res_party WHERE id = ANY($1)', [[req.hn_driver, user.party_id].filter(Boolean)]);
    const nameOf = id => (names.rows.find(r => r.id === id) || {}).name || '';
    return buildToKhai({req, lines, received, parties, at, vehiclePlate: input.vehicle_plate,
        handedBy: nameOf(req.hn_driver), receivedBy: nameOf(user.party_id) || user.username});
}

module.exports = {settingDefs, loadParties, buildToKhai, snapshot, vnTime, PRINT_CATEGORY: 'xk.printable.tokhai'};
