/**
 * Nhận yêu cầu xuất kho/vận chuyển từ Lilog BTCOM (ADR XK-0003, SPEC 4.1, YCBS-01 §11.2).
 *  - created       : tạo kv_request + dòng (bản sao chỉ đọc), trạng thái waiting_confirm (b1–b2 / b14).
 *  - updated       : sửa khi hàng chưa đi (YCBS-01 §5.8) -> về "Chờ đối tác xác nhận", gỡ tài xế (KV1) / vô hiệu phiếu PX (KV2).
 *  - cancelled     : huỷ khi hàng chưa đi.
 *  - stock_shipped : Lilog đã xuất phiếu chuyển kho ở b7 (L3) — thay dòng đơn bằng dòng theo lô (SPEC-ycbs01 T2).
 *  - lot_updated   : BTCOM sửa lô / hạn dùng sau b7 (L4).
 * Idempotent theo event_id (kv_inbox) và (source_system, source_id).
 */
const crypto = require('crypto');
const {upsertHub} = require('./hubs');
const moment = require('moment');
const sm = require('./state-machine');
const {assertValid} = require('./validators');
const {KvError, CODES} = require('./errors');
const queues = require('./queues');
const documents = require('./documents');
const shortage = require('./shortage');

const MAX_KV1_KG = 1500; // sức chứa khoang hàng xe khách — cảnh báo, không chặn (YCBS-01 §5.1)
const round3 = n => Math.round(Number(n || 0) * 1000) / 1000;

function totalWeight(lines){
    return round3(lines.reduce((s, l) => s + Number(l.weight || 0), 0));
}

/**
 * Khối lượng theo danh mục (YCBS-01 §6.1): weight = qty × kg/đơn vị tại lúc phát hành. Mọi dòng phải có qty > 0 và kg/đơn vị > 0;
 * thiếu thì từ chối cả đơn và nêu mã hàng. Bản Lilog cũ chỉ gửi weight (tổng dòng) -> suy kg/đơn vị = weight / qty.
 */
function normalizeLines(lines){
    const errors = [];
    const out = lines.map(l => {
        const qty = Number(l.qty);
        const per = l.unit_weight != null ? Number(l.unit_weight) : (qty > 0 && l.weight != null ? Number(l.weight) / qty : 0);
        if (!(qty > 0)) errors.push(`Dòng ${l.product_code || l.source_line_id}: số lượng phải > 0`);
        if (!l.product_code || !l.product_name) errors.push(`Dòng ${l.source_line_id}: thiếu mã / tên hàng`);
        return Object.assign({}, l, {unit_weight: per, weight: round3(qty * per)});
    });
    const zero = out.filter(l => !(Number(l.unit_weight) > 0)).map(l => l.product_code);
    if (zero.length) errors.push(`Mã hàng chưa có khối lượng sản phẩm (kg/đơn vị) trên Lilog: ${[...new Set(zero)].join(', ')}`);
    return {errors, lines: out};
}

function checkLeg2Lots(leg, lines){
    if (leg !== sm.LEG.SN_TO_POST) return [];
    return lines.filter(l => !l.lot).map(l => `Dòng ${l.product_code}: chặng 2 phải có lô do BTCOM chọn`);
}

/** YCBS-03 đợt 3 (việc 12): chỉ lưu 'package' (gói tính); số Lilog để trống như trước. */
const sourceOf = l => (l.qty_box != null && l.qty_box_source === 'package' ? 'package' : null);

async function insertLines(client, requestId, lines){
    let i = 0;
    for (const l of lines){
        await client.query(
            `INSERT INTO kv_request_line (id, request, source_line_id, product_code, product_name, unit, qty, weight,
                lot, expired_date, sort_order, unit_weight, unit_price, pack_size, qty_box, box_group, qty_box_source, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,NOW(),NOW())`,
            [crypto.randomUUID(), requestId, String(l.source_line_id), l.product_code, l.product_name, l.unit || null,
                l.qty, l.weight, l.lot || null, l.expired_date || null, l.sort_order ?? i, l.unit_weight ?? null,
                l.unit_price ?? null, l.pack_size ?? null, l.qty_box ?? null, l.box_group ?? null, sourceOf(l)]);
        i++;
    }
}

/** Cập nhật dòng theo source_line_id: sửa dòng còn, xoá dòng mất, thêm dòng mới. */
async function upsertLines(client, requestId, lines){
    const cur = (await client.query('SELECT id, source_line_id FROM kv_request_line WHERE request = $1', [requestId])).rows;
    const bySource = new Map(cur.map(r => [r.source_line_id, r.id]));
    let i = 0;
    const keep = new Set();
    for (const l of lines){
        const sid = String(l.source_line_id);
        const existing = bySource.get(sid);
        if (existing){
            keep.add(existing);
            await client.query(
                `UPDATE kv_request_line SET product_code=$2, product_name=$3, unit=$4, qty=$5, weight=$6, lot=$7,
                    expired_date=$8, sort_order=$9, unit_weight=$10, unit_price=$11, pack_size=$12, qty_box=$13, box_group=$14,
                    qty_box_source=$15, updated_at=NOW() WHERE id=$1`,
                [existing, l.product_code, l.product_name, l.unit || null, l.qty, l.weight, l.lot || null, l.expired_date || null, i++,
                    l.unit_weight ?? null, l.unit_price ?? null, l.pack_size ?? null, l.qty_box ?? null, l.box_group ?? null, sourceOf(l)]);
        } else {
            await insertLines(client, requestId, [l]);
            i++;
        }
    }
    const remove = cur.filter(r => !keep.has(r.id)).map(r => r.id);
    if (remove.length) await client.query('DELETE FROM kv_request_line WHERE id = ANY($1::uuid[])', [remove]);
}

function receiverCols(r){
    if (!r) return {};
    const out = {};
    if (r.name !== undefined) out.receiver_name = String(r.name || '').trim() || null;
    if (r.phone !== undefined) out.receiver_phone = String(r.phone || '').replace(/[\s.]/g, '') || null;
    if (r.time !== undefined) out.receiver_time = r.time || null;
    if (r.note !== undefined) out.receiver_note = String(r.note || '').trim() || null;
    if (Object.keys(out).length) out.receiver_changed_at = new Date().toISOString();
    return out;
}

async function checkpoint(client, requestId, step, action, from, to, actor, extra = {}){
    await client.query(
        `INSERT INTO kv_checkpoint (id, request, step, action, from_status, to_status, actor, server_time, late_sync,
            photos, reason, meta, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,NOW(),false,'[]',$8,$9,NOW(),NOW())`,
        [crypto.randomUUID(), requestId, step, action, from, to, actor, extra.reason || null, JSON.stringify(extra.meta || {})]);
}

async function resolveOwner(client, code){
    let ownerCode = code;
    if (!ownerCode){
        const s = await client.query("SELECT _value FROM res_setting WHERE id = 'xeca-khovan.owner.default'");
        ownerCode = s.rowCount ? s.rows[0]._value : null;
    }
    if (!ownerCode) throw new KvError(CODES.VALIDATION, 'Thiếu owner_code (chủ hàng)');
    const rs = await client.query('SELECT id FROM wh_storer WHERE code = $1', [ownerCode]);
    if (rs.rowCount === 0) throw new KvError(CODES.VALIDATION, `Chủ hàng ${ownerCode} chưa khai báo trên XECA`);
    return rs.rows[0].id;
}

async function handleCreated(client, env, user){
    const p = env.payload;
    const missing = ['leg', 'requested_date', 'pickup', 'drop_point', 'lines', 'hub'].filter(k => p[k] === undefined);
    if (missing.length) throw new KvError(CODES.VALIDATION, missing.map(k => `Thiếu ${k}`));
    const lotErrors = checkLeg2Lots(p.leg, p.lines);
    if (lotErrors.length) throw new KvError(CODES.VALIDATION, lotErrors);
    const norm = normalizeLines(p.lines);
    if (norm.errors.length) throw new KvError(CODES.VALIDATION, norm.errors);
    p.lines = norm.lines;

    const exist = await client.query(
        'SELECT id, code, status FROM kv_request WHERE source_system = $1 AND source_id = $2', [env.source, String(p.source_id)]);
    if (exist.rowCount > 0){
        const r = exist.rows[0];
        return {request_id: r.id, code: r.code, status: r.status, existed: true};
    }
    if (p.leg === sm.LEG.SN_TO_POST && p.inventory_code){
        // Một phiếu xuất kho chỉ gắn một lệnh giao đang mở (YCBS-01 §5.6).
        const open = await client.query(
            `SELECT code FROM kv_request WHERE leg = 2 AND source_inv_code = $1 AND status NOT IN ('cancelled', 'archived', 'returned') LIMIT 1`,
            [p.inventory_code]);
        if (open.rowCount) throw new KvError(CODES.CONFLICT, `Phiếu xuất kho ${p.inventory_code} đã gắn lệnh giao ${open.rows[0].code} đang mở`);
    }
    const owner = await resolveOwner(client, p.owner_code);
    const hub = await upsertHub(client, p.hub);
    const seq = (await client.query("SELECT nextval('kv_request_code_seq') AS n")).rows[0].n;
    const code = `KV${p.leg}-${moment().format('YYMMDD')}-${String(seq).padStart(5, '0')}`;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const rc = receiverCols(p.receiver);
    const weight = totalWeight(p.lines);
    await client.query(
        `INSERT INTO kv_request (id, code, leg, status, version, source_system, source_id, source_code, source_inv_id,
            source_inv_code, owner, pickup, drop_point, requested_date, total_weight, meta, hub, group_code, v4_order_code,
            receiver_name, receiver_phone, receiver_time, receiver_note, shipped_report_no, delivery_attempts, created_at, updated_at)
         VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,0,0,NOW(),NOW())`,
        [id, code, p.leg, sm.S.WAITING_CONFIRM, env.source, String(p.source_id), p.source_code || null,
            p.inventory_id !== undefined ? String(p.inventory_id) : null, p.inventory_code || null, owner,
            JSON.stringify(p.pickup), JSON.stringify(p.drop_point), p.requested_date, weight,
            JSON.stringify({status_at: now}), hub, p.group_code || null, p.v4_order_code || null,
            rc.receiver_name || null, rc.receiver_phone || null, rc.receiver_time || null, rc.receiver_note || null]);
    await insertLines(client, id, p.lines);
    const warnings = p.leg === sm.LEG.HN_TO_SN && weight > MAX_KV1_KG
        ? [`Tổng ${weight} kg vượt ${MAX_KV1_KG} kg sức chứa khoang hàng xe khách`] : [];
    if (p.leg === sm.LEG.HN_TO_SN){
        await checkpoint(client, id, 1, 'ingest', null, 'created', user.username, {meta: {event_id: env.event_id}});
        await checkpoint(client, id, 2, 'dispatch', 'created', sm.S.WAITING_CONFIRM, 'system');
    } else {
        await checkpoint(client, id, 14, 'ingest', null, sm.S.WAITING_CONFIRM, user.username, {meta: {event_id: env.event_id}});
    }
    return {request_id: id, code, status: sm.S.WAITING_CONFIRM, warnings, notify: {step: p.leg === 1 ? 2 : 14, action: 'ingest'}};
}

async function findForChange(client, env, opts = {}){
    const rs = await client.query(
        'SELECT * FROM kv_request WHERE source_system = $1 AND source_id = $2 FOR UPDATE', [env.source, String(env.payload.source_id)]);
    if (rs.rowCount === 0) throw new KvError(CODES.NOT_FOUND, `Không có yêu cầu nguồn ${env.payload.source_id}`);
    const req = rs.rows[0];
    // YCBS-03 Gói J (quyết định 4): tài xế báo không có hàng nào ở b7 -> BTCOM huỷ vận đơn trên Lilog; cho huỷ dù kho tổng đã xuất kho.
    const emptyPickup = opts.cancel && shortage.pending(req) && req.meta.shortage.all_zero;
    if (!emptyPickup && sm.isLocked(req.leg, req.status, req)){
        const why = req.leg === sm.LEG.HN_TO_SN && Number(req.shipped_report_no) > 0
            ? 'kho tổng đã xuất kho (bước 7)' : `đã ở "${sm.STATUS_TEXT[req.status]}"`;
        throw new KvError(CODES.LOCKED, `Yêu cầu ${req.code} ${why} — không sửa/huỷ được trên hệ thống, liên hệ Vận hành XECA`);
    }
    return req;
}

async function handleUpdated(client, env, user){
    const p = env.payload;
    const req = await findForChange(client, env);
    if (p.lines){
        const lotErrors = checkLeg2Lots(req.leg, p.lines);
        if (lotErrors.length) throw new KvError(CODES.VALIDATION, lotErrors);
        const norm = normalizeLines(p.lines);
        if (norm.errors.length) throw new KvError(CODES.VALIDATION, norm.errors);
        p.lines = norm.lines;
        await upsertLines(client, req.id, p.lines);
    }
    // Sửa trên Lilog khi hàng chưa đi (YCBS-01 §5.8): đơn quay về "Chờ đối tác xác nhận", đối tác xác nhận lại.
    // KV1: gỡ tài xế đối tác và tài xế XECA (báo cả hai); KV2: gỡ khỏi chuyến, phiếu PX đã in bị vô hiệu.
    const to = sm.S.WAITING_CONFIRM;
    const meta = Object.assign({}, req.meta || {}, {status_at: new Date().toISOString(),
        edit_no: p.edit_no !== undefined ? p.edit_no : Number((req.meta || {}).edit_no || 0) + 1});
    delete meta.handover;
    const unassigned = [req.sn_driver, req.hn_driver].filter(Boolean);
    const weight = p.lines ? totalWeight(p.lines) : req.total_weight;
    const hub = p.hub ? await upsertHub(client, p.hub) : null;
    const rc = receiverCols(p.receiver);
    await client.query(
        `UPDATE kv_request SET status=$2, version=version+1, requested_date=COALESCE($3, requested_date),
            pickup=COALESCE($4, pickup), drop_point=COALESCE($5, drop_point), total_weight=$6, meta=$7,
            source_code=COALESCE($8, source_code), hub=COALESCE($9, hub), group_code=COALESCE($10, group_code),
            v4_order_code=COALESCE($11, v4_order_code),
            receiver_name=COALESCE($12, receiver_name), receiver_phone=COALESCE($13, receiver_phone),
            receiver_time=COALESCE($14, receiver_time), receiver_note=COALESCE($15, receiver_note),
            receiver_changed_at=COALESCE($16, receiver_changed_at),
            sn_driver=NULL, hn_driver=NULL, pickup_time=NULL, hn_arrive_time=NULL, trip=NULL, updated_at=NOW() WHERE id=$1`,
        [req.id, to, p.requested_date || null, p.pickup ? JSON.stringify(p.pickup) : null,
            p.drop_point ? JSON.stringify(p.drop_point) : null, weight, JSON.stringify(meta), p.source_code || null, hub,
            p.group_code || null, p.v4_order_code || null, rc.receiver_name || null, rc.receiver_phone || null,
            rc.receiver_time || null, rc.receiver_note || null, rc.receiver_changed_at || null]);
    await documents.cancelOpen(client, req.id, ['px'], 'Lilog sửa lệnh giao — in lại sau khi xác nhận');
    await checkpoint(client, req.id, req.leg === 1 ? 1 : 14, 'source_update', req.status, to, user.username,
        {reason: p.reason, meta: {event_id: env.event_id, edit_no: meta.edit_no, unassigned}});
    return {request_id: req.id, code: req.code, status: to,
        notify: {step: req.leg === 1 ? 1 : 14, action: 'source_update', unassigned}};
}

async function handleCancelled(client, env, user){
    const req = await findForChange(client, env, {cancel: true});
    const meta = Object.assign({}, req.meta || {}, {status_at: new Date().toISOString()});
    await client.query(
        'UPDATE kv_request SET status=$2, version=version+1, trip=NULL, meta=$3, updated_at=NOW() WHERE id=$1',
        [req.id, sm.S.CANCELLED, JSON.stringify(meta)]);
    await documents.cancelOpen(client, req.id, ['px', 'tokhai'], 'Lilog huỷ đơn');
    await checkpoint(client, req.id, req.leg === 1 ? 1 : 14, 'source_cancel', req.status, sm.S.CANCELLED, user.username,
        {reason: env.payload.reason, meta: {event_id: env.event_id}});
    return {request_id: req.id, code: req.code, status: sm.S.CANCELLED, notify: {step: 0, action: 'source_cancel'}};
}

/**
 * L3 — Lilog đã xuất phiếu chuyển kho ở b7 (YCBS-01 §5.3, §11.2): dòng phiếu đã xuất theo lô. XECA gộp theo (dòng đơn, lô, HSD)
 * — các vị trí cùng lô thành một dòng, khác lô tách dòng — và thay dòng đơn bằng dòng theo lô (SPEC-ycbs01 T2).
 * Báo lần n+1 (thủ kho nhập lại phần chênh): thay số, tự huỷ tờ khai đang có (cấp lại hậu tố -A).
 */
async function handleStockShipped(client, env, user){
    const p = env.payload;
    const rs = await client.query('SELECT * FROM kv_request WHERE source_system = $1 AND source_id = $2 FOR UPDATE',
        [env.source, String(p.source_id)]);
    if (rs.rowCount === 0) throw new KvError(CODES.NOT_FOUND, `Không có yêu cầu nguồn ${p.source_id}`);
    const req = rs.rows[0];
    if (req.leg !== sm.LEG.HN_TO_SN) throw new KvError(CODES.VALIDATION, 'Báo xuất kho phiếu chuyển kho chỉ cho đơn giao kho (KV1)');
    if (req.status !== sm.S.HN_ACCEPTED){
        throw new KvError(CODES.LOCKED, `Đơn ${req.code} đang ở "${sm.STATUS_TEXT[req.status]}" — chỉ xuất kho khi tài xế XECA đã nhận việc và chưa nhận hàng`);
    }
    const reportNo = Number(p.report_no || 1);
    if (reportNo <= Number(req.shipped_report_no || 0)){
        return {request_id: req.id, code: req.code, status: req.status, stale: true};
    }
    const cur = (await client.query('SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order, id', [req.id])).rows;
    const meta = Object.assign({}, req.meta || {});
    // Dòng đơn gốc (trước lần báo đầu) giữ trong meta để đối chiếu.
    if (!meta.order_lines){
        meta.order_lines = cur.map(l => ({source_line_id: l.source_line_id, product_code: l.product_code, product_name: l.product_name,
            unit: l.unit, qty: Number(l.qty), unit_weight: l.unit_weight == null ? null : Number(l.unit_weight)}));
    }
    const orders = new Map(meta.order_lines.map(o => [String(o.source_line_id), o]));
    const groups = new Map();
    const errors = [];
    for (const l of p.lines){
        const orderId = String(l.source_line_id).split(':')[0];
        const o = orders.get(orderId);
        if (!o){
            errors.push(`Dòng phiếu ${l.source_line_id} không thuộc đơn ${req.code}`);
            continue;
        }
        const lot = l.lot == null ? '' : String(l.lot);
        const exp = l.expired_date || null;
        const key = `${orderId}:${lot}:${exp || ''}`;
        const g = groups.get(key) || {source_line_id: `${orderId}:${lot || '-'}${exp ? ':' + exp : ''}`, product_code: o.product_code,
            product_name: o.product_name, unit: o.unit, qty: 0, unit_weight: o.unit_weight, lot: lot || null, expired_date: exp, qty_box: 0};
        g.qty = round3(g.qty + Number(l.qty || 0));
        // YCBS-03 Gói C: số kiện Lilog của lô (gói đã cộng qty_box các dòng đã xuất cùng lô); một phần không có số -> cả lô không có số.
        g.qty_box = g.qty_box == null || l.qty_box == null ? null : Math.round((g.qty_box + Number(l.qty_box)) * 10000) / 10000;
        // YCBS-03 đợt 3 (việc 12): một phần của lô do gói tính -> cả lô mang dấu "gói tính".
        if (l.qty_box_source === 'package') g.qty_box_source = 'package';
        groups.set(key, g);
    }
    if (errors.length) throw new KvError(CODES.VALIDATION, errors);
    const lines = [...groups.values()].filter(g => g.qty > 0).map((g, i) => Object.assign(g, {
        weight: round3(g.qty * Number(g.unit_weight || 0)), sort_order: i}));
    if (!lines.length) throw new KvError(CODES.VALIDATION, 'Báo xuất kho không có dòng nào');
    await upsertLines(client, req.id, lines);
    meta.shipped = {report_no: reportNo, inventory_code: p.inventory_code || req.source_inv_code, at: p.shipped_at || new Date().toISOString()};
    // YCBS-03 Gói J: Lilog đã cập nhật số xuất kho sau khi tài xế báo thiếu — hết chờ, mở khoá nhận hàng.
    // YCBS-03 Gói C: "Tổng số kiện thực giao" thủ kho nhập khi "Xuất kho XECA" (không bắt buộc) — số kiện phải nhận ở b7, b9.
    // Không gửi (gói cũ, hoặc thủ kho để trống) thì giữ số đang có.
    if (Number.isInteger(p.handover_packs)){
        meta.packs = Object.assign({}, meta.packs || {}, {handover: p.handover_packs, handover_source: 'lilog', handover_by: p.by || 'thủ kho (Lilog)',
            handover_at: new Date().toISOString()});
    }
    const afterShortage = !!(meta.shortage && Number(meta.shortage.report_no) < reportNo);
    if (afterShortage) delete meta.shortage;
    await client.query(
        `UPDATE kv_request SET shipped_report_no = $2, shipped_at = NOW(), total_weight = $3, meta = $4, version = version + 1,
            source_inv_code = COALESCE($5, source_inv_code), updated_at = NOW() WHERE id = $1`,
        [req.id, reportNo, totalWeight(lines), JSON.stringify(meta), p.inventory_code || null]);
    const cancelled = reportNo > 1
        ? await documents.cancelOpen(client, req.id, ['tokhai'], `Điều chỉnh xuất kho lần ${reportNo - 1}`) : 0;
    await checkpoint(client, req.id, 7, 'lilog_shipped', req.status, req.status, user.username,
        {meta: {event_id: env.event_id, report_no: reportNo, inventory_code: p.inventory_code || null, tokhai_cancelled: cancelled,
            after_shortage: afterShortage || undefined}});
    return {request_id: req.id, code: req.code, status: req.status,
        notify: {step: 7, action: reportNo > 1 ? 'lilog_adjusted' : 'lilog_shipped'}};
}

/**
 * YCBS-03 Gói J — thủ kho kho tổng "Không đồng ý" số tài xế báo thiếu (Lilog, chế độ approve): {source_id, report_no, reason, by}.
 * Mở khoá nhận hàng, ghi điểm kiểm (lịch sử), báo tài xế XECA và nhóm XECA, BTCOM. Báo cho lần báo thiếu đã cũ / đã xử lý -> bỏ qua.
 */
async function handleShortageDeclined(client, env, user){
    const p = env.payload;
    const rs = await client.query('SELECT * FROM kv_request WHERE source_system = $1 AND source_id = $2 FOR UPDATE',
        [env.source, String(p.source_id)]);
    if (rs.rowCount === 0) throw new KvError(CODES.NOT_FOUND, `Không có yêu cầu nguồn ${p.source_id}`);
    const req = rs.rows[0];
    if (!(p.reason || '').trim()) throw new KvError(CODES.VALIDATION, 'Phải có lý do không đồng ý');
    const s = req.meta && req.meta.shortage;
    if (!s || s.declined_at || Number(s.report_no) !== Number(p.report_no || 0)){
        return {request_id: req.id, code: req.code, status: req.status, stale: true};
    }
    const meta = Object.assign({}, req.meta, {shortage: Object.assign({}, s, {declined_at: new Date().toISOString(),
        declined_reason: String(p.reason).slice(0, 250), declined_by: p.by || null})});
    await client.query('UPDATE kv_request SET meta = $2, version = version + 1, updated_at = NOW() WHERE id = $1', [req.id, JSON.stringify(meta)]);
    await checkpoint(client, req.id, 7, 'lilog_shortage_declined', req.status, req.status, user.username,
        {reason: String(p.reason).slice(0, 250), meta: {event_id: env.event_id, report_no: s.report_no, by: p.by || null}});
    return {request_id: req.id, code: req.code, status: req.status, notify: {step: 7, action: 'lilog_shortage_declined', reason: p.reason}};
}

/**
 * L4 — BTCOM sửa lô / hạn dùng sau b7 (YCBS-01 §5.5). Dòng nhận diện theo (dòng đơn, lô cũ): {source_line_id: "<dòng đơn>",
 * old_lot, lot, expired_date}. Trước b12: ghi đè lô và HSD; sau b12: chỉ cập nhật HSD, không đổi lô đã nhập. Ghi nhật ký trước – sau.
 */
async function handleLotUpdated(client, env, user){
    const p = env.payload;
    const rs = await client.query('SELECT * FROM kv_request WHERE source_system = $1 AND source_id = $2 FOR UPDATE',
        [env.source, String(p.source_id)]);
    if (rs.rowCount === 0) throw new KvError(CODES.NOT_FOUND, `Không có yêu cầu nguồn ${p.source_id}`);
    const req = rs.rows[0];
    if (req.leg !== sm.LEG.HN_TO_SN) throw new KvError(CODES.VALIDATION, 'Sửa lô sau xuất kho chỉ cho đơn giao kho (KV1); KV2 sửa qua phiếu xuất kho');
    const stocked = req.status === sm.S.CLOSED;
    const lines = (await client.query('SELECT * FROM kv_request_line WHERE request = $1', [req.id])).rows;
    const changes = [];
    const errors = [];
    for (const l of p.lines){
        const orderId = String(l.source_line_id).split(':')[0];
        const oldLot = l.old_lot == null ? (l.lot == null ? '' : String(l.lot)) : String(l.old_lot);
        const line = lines.find(x => String(x.source_line_id).split(':')[0] === orderId && String(x.lot || '') === oldLot);
        if (!line){
            errors.push(`Không có dòng ${orderId} lô ${oldLot || '(trống)'} trên đơn ${req.code}`);
            continue;
        }
        const newLot = l.lot == null ? line.lot : String(l.lot);
        if (stocked && newLot !== line.lot){
            errors.push(`Đơn ${req.code} đã nhập kho: chỉ sửa được hạn dùng, không đổi lô ${line.lot}`);
            continue;
        }
        const before = {lot: line.lot, expired_date: line.expired_date ? sm.isoDate(new Date(line.expired_date)) : null};
        const after = {lot: newLot, expired_date: l.expired_date || null};
        await client.query(
            'UPDATE kv_request_line SET lot = $2, expired_date = $3, missing_expiry = CASE WHEN $3::date IS NULL THEN missing_expiry ELSE false END, updated_at = NOW() WHERE id = $1',
            [line.id, after.lot, after.expired_date]);
        changes.push({line: line.id, product_code: line.product_code, before, after});
    }
    if (errors.length) throw new KvError(CODES.VALIDATION, errors);
    await client.query('UPDATE kv_request SET version = version + 1, updated_at = NOW() WHERE id = $1', [req.id]);
    await checkpoint(client, req.id, stocked ? 12 : 7, 'lilog_lot_updated', req.status, req.status, user.username,
        {meta: {event_id: env.event_id, changes}});
    return {request_id: req.id, code: req.code, status: req.status, notify: {step: stocked ? 12 : 7, action: 'lilog_lot_updated'}};
}

/**
 * YCBS-03 đợt 3, Gói D: Lilog đổi người nhận (họ tên, số điện thoại, ghi chú) — kể cả sau bước 14 khi vận đơn Lilog đã khoá. Không đổi trạng
 * thái, không đổi dòng hàng. Chặng 2: điểm giao (contact_name, contact_phone, contact); chặng 1: người nhận tại bến do BTCOM nhập.
 * Ghi nhật ký yêu cầu (mốc receiver_updated, trước / sau), báo tài xế đang giữ đơn.
 */
async function handleReceiverUpdated(client, env, user){
    const p = env.payload;
    const rs = await client.query('SELECT * FROM kv_request WHERE source_system = $1 AND source_id = $2 FOR UPDATE', [env.source, String(p.source_id)]);
    if (rs.rowCount === 0) throw new KvError(CODES.NOT_FOUND, `Không có yêu cầu nguồn ${p.source_id}`);
    const req = rs.rows[0];
    if (sm.TERMINAL_STATUSES.includes(req.status)){
        throw new KvError(CODES.LOCKED, `Yêu cầu ${req.code} đã ở "${sm.STATUS_TEXT[req.status]}" — không đổi người nhận được`);
    }
    const r = p.receiver || {};
    const name = String(r.name || '').trim() || null;
    const phone = String(r.phone || '').replace(/[\s.]/g, '') || null;
    const note = r.note === undefined ? undefined : (String(r.note || '').trim() || null);
    if (!name || !phone) throw new KvError(CODES.VALIDATION, 'Đổi người nhận phải có họ tên và số điện thoại');
    let before;
    if (req.leg === sm.LEG.SN_TO_POST){
        const d = Object.assign({}, req.drop_point || {});
        before = {name: d.contact_name || null, phone: d.contact_phone || null, note: req.receiver_note || null};
        Object.assign(d, {contact_name: name, contact_phone: phone, contact: [name, phone].join(' · ')});
        await client.query(`UPDATE kv_request SET drop_point = $2, receiver_note = COALESCE($3, receiver_note), receiver_changed_at = NOW(),
            version = version + 1, updated_at = NOW() WHERE id = $1`, [req.id, JSON.stringify(d), note === undefined ? null : note]);
    } else {
        before = {name: req.receiver_name || null, phone: req.receiver_phone || null, note: req.receiver_note || null};
        await client.query(`UPDATE kv_request SET receiver_name = $2, receiver_phone = $3, receiver_note = COALESCE($4, receiver_note),
            receiver_changed_at = NOW(), version = version + 1, updated_at = NOW() WHERE id = $1`, [req.id, name, phone, note === undefined ? null : note]);
    }
    const after = {name, phone, note: note === undefined ? before.note : note};
    const step = req.leg === 1 ? 1 : 14;
    await checkpoint(client, req.id, step, 'receiver_updated', req.status, req.status, user.username,
        {reason: p.reason, meta: {event_id: env.event_id, by: p.by || null, before, after}});
    return {request_id: req.id, code: req.code, status: req.status, notify: {step, action: 'receiver_updated'}};
}

const HANDLERS = {
    'transport_request.created': handleCreated,
    'transport_request.updated': handleUpdated,
    'transport_request.cancelled': handleCancelled,
    'transport_request.stock_shipped': handleStockShipped,
    'transport_request.lot_updated': handleLotUpdated,
    'transport_request.shortage_declined': handleShortageDeclined,
    'transport_request.receiver_updated': handleReceiverUpdated,
};

async function ingest(db, user, env){
    assertValid('ingest', env);
    const client = await db.pool.connect();
    let result;
    try {
        await client.query('BEGIN');
        const seen = await client.query('SELECT result FROM kv_inbox WHERE event_id = $1', [env.event_id]);
        if (seen.rowCount > 0){
            await client.query('ROLLBACK');
            return Object.assign({}, seen.rows[0].result, {duplicate: true});
        }
        result = await HANDLERS[env.event_type](client, env, user);
        const stored = {request_id: result.request_id, code: result.code, status: result.status};
        await client.query(
            `INSERT INTO kv_inbox (event_id, event_type, source, request, result, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,NOW(),NOW())`,
            [env.event_id, env.event_type, env.source, result.request_id, JSON.stringify(stored)]);
        await client.query('COMMIT');
    } catch (e){
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
    if (result.notify){
        await queues.enqueueNotify(db, {request_id: result.request_id, code: result.code, step: result.notify.step,
            action: result.notify.action, to_status: result.status, actor: user.username, diff: 0, reason: result.notify.reason || undefined,
            unassigned: result.notify.unassigned || undefined})
            .catch(err => db.app.logger.error({err: err.message}, 'kv notify enqueue failed'));
    }
    return {request_id: result.request_id, code: result.code, status: result.status, duplicate: !!result.existed,
        warnings: result.warnings && result.warnings.length ? result.warnings : undefined};
}

// handleShortageDeclined, handleCancelled, handleStockShipped: kiểm thử đi đường thật của Gói J (test/test_shortage_path.js).
// _insertLines: cho kiểm thử (đợt 3 việc 12 — lưu nguồn số kiện).
module.exports = {ingest, handleShortageDeclined, handleCancelled, handleStockShipped, handleReceiverUpdated, _insertLines: insertLines};
