/**
 * Engine chuyển trạng thái yêu cầu vận chuyển (ADR XK-0004, SPEC mục 3).
 *
 * Mọi thay đổi status đi qua act(). Trong MỘT transaction:
 *   khoá dòng (FOR UPDATE) -> kiểm phạm vi, version, from, vai trò, guard
 *   -> UPDATE status + version -> INSERT checkpoint (+ lines) -> INSERT outbox
 * Sau commit mới enqueue gửi sự kiện + thông báo.
 * Idempotent theo ctx.op_id (unique trên kv_checkpoint).
 */
const crypto = require('crypto');
const sm = require('./state-machine');
const access = require('./access');
const tokhai = require('./tokhai');
const hubs = require('./hubs');
const {assertValid} = require('./validators');
const {KvError, CODES} = require('./errors');
const queues = require('./queues');
const auth = require('../auth');
const {driverHasType} = require('./drivers');

const LATE_SYNC_MS = 120 * 1000;
const PICKUP_STEP = 7;

// Mốc tham chiếu số lượng cho từng action (so với số thực tế ghi ở bước trước).
const REF_STEP = {receive_handover: 7, stock_in: 9, deliver: 17};
/** Thao tác b9 có thể lên server trước b8 khi cả hai tài xế ngoại tuyến tại bến (URD 8.1). */
const WAITING_B8 = ['receive_handover', 'refuse_handover'];
// Cột được phép patch qua guard.
const PATCHABLE = ['sn_driver', 'hn_driver', 'pickup_time', 'hn_arrive_time', 'trip'];

function canFn(db, user){
    return perm => !!(user && db.app.auth.user_can(user, perm));
}

async function loadScope(client, db, user){
    const can = canFn(db, user);
    const party = user && user.party_id;
    let owners = [];
    let trips = [];
    // Kho trung chuyển được gán (SPEC §2c) — tra cả khi có kv_view_all: người của đối tác vẫn chỉ trong hub của mình.
    const hubList = await hubs.hubsOfParty(client, party);
    if (party && (hubList.length || !can(auth.VIEW_ALL.id))){
        owners = (await client.query('SELECT storer FROM wh_storer_user WHERE party = $1', [party])).rows.map(r => r.storer);
        trips = (await client.query('SELECT id FROM kv_trip WHERE driver = $1', [party])).rows.map(r => r.id);
    }
    return access.buildScope(user, can, owners, trips, hubList);
}


/** Chặng 1, b8–b12: chỉ làm khi Lilog đã xuất kho xong ở b7 (SPEC §3.1). */
function afterPickup(def){
    return def.leg === sm.LEG.HN_TO_SN && def.step > PICKUP_STEP;
}

/**
 * Sự kiện picked_up phải đã gửi Lilog thành công (Lilog chỉ trả 2xx khi ship() đủ mọi dòng).
 * Sự cố TRF.2610.0004: Lilog xuất 1/2 dòng ở b7 nhưng tài xế vẫn đi tới b12.
 */
async function assertPickupSynced(client, requestId){
    const rs = await client.query(
        "SELECT status, last_error FROM kv_outbox WHERE request = $1 AND event_type = 'transport_request.picked_up' ORDER BY seq DESC LIMIT 1",
        [requestId]);
    const row = rs.rows[0];
    if (!row || row.status === 'sent') return;
    const details = ['Kho BTCOM (Lilog) chưa xuất kho xong ở bước 7 — chờ vận hành xử lý rồi thao tác lại'];
    if (row.last_error) details.push(`Lỗi phía Lilog: ${row.last_error}`);
    throw new KvError(CODES.WAITING_SOURCE, details);
}

async function loadRefQty(client, requestId, step){
    const ref = new Map();
    if (!step) return ref;
    const cp = await client.query(
        'SELECT id FROM kv_checkpoint WHERE request = $1 AND step = $2 ORDER BY server_time DESC LIMIT 1', [requestId, step]);
    if (cp.rowCount === 0) return ref;
    const lines = await client.query('SELECT request_line, qty FROM kv_checkpoint_line WHERE checkpoint = $1', [cp.rows[0].id]);
    for (const l of lines.rows) ref.set(l.request_line, Number(l.qty));
    return ref;
}

/**
 * URL ảnh đầy đủ cho sự kiện gửi Lilog (SPEC §10.6): ghép {xeca-khovan.public_url} vào URL tương đối.
 * URL đã có http(s):// giữ nguyên. Thiếu baseUrl thì trả nguyên (bên gọi ghi cảnh báo).
 */
function absolutePhotos(photos, baseUrl){
    if (!Array.isArray(photos) || !photos.length) return photos;
    const base = String(baseUrl || '').replace(/\/+$/, '');
    if (!base) return photos;
    return photos.map(p => (p && typeof p.url === 'string' && p.url.startsWith('/') && !p.url.startsWith('//'))
        ? Object.assign({}, p, {url: base + p.url}) : p);
}

let warnedNoPublicUrl = false;
async function loadPublicUrl(client, logger){
    const rs = await client.query("SELECT _value FROM res_setting WHERE id = 'xeca-khovan.public_url'");
    const v = rs.rowCount ? String(rs.rows[0]._value || '').trim() : '';
    if (/^https?:\/\//.test(v)) return v;
    if (!warnedNoPublicUrl && logger){
        warnedNoPublicUrl = true;
        logger.warn('xeca-khovan.public_url chưa đặt — URL ảnh gửi Lilog là đường dẫn tương đối');
    }
    return '';
}

function envelope(eventType, req, cp, lines, linesById, seq, publicUrl){
    return {
        event_type: eventType,
        event_id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        source: 'xeca-khovan',
        version: 'v1',
        payload: {
            request_code: req.code,
            seq, // thứ tự sự kiện trong yêu cầu — bên nhận dùng để phát hiện thiếu/đảo thứ tự
            source_system: req.source_system,
            source_id: req.source_id,
            inventory_id: req.source_inv_id,
            leg: req.leg,
            step: cp.step,
            status: cp.to_status,
            occurred_at: (cp.client_time || cp.server_time),
            late_sync: cp.late_sync,
            actor: cp.actor,
            reason: cp.reason || undefined,
            confirm_by: cp.confirm_by || undefined,
            photos: cp.photos && cp.photos.length ? absolutePhotos(cp.photos, publicUrl) : undefined,
            lines: lines.length ? lines.map(l => ({
                source_line_id: linesById.get(l.request_line).source_line_id,
                product_code: linesById.get(l.request_line).product_code,
                qty: l.qty, reason: l.reason || undefined, lot: l.lot || undefined,
                expired_date: l.expired_date || undefined, mfg_date: l.mfg_date || undefined,
            })) : undefined,
        },
    };
}

async function insertCheckpoint(client, cp, lines){
    await client.query(
        `INSERT INTO kv_checkpoint (id, request, step, action, from_status, to_status, actor, actor_party,
            client_time, server_time, late_sync, lat, lng, device, photos, notes, reason, confirm_method,
            confirm_by, op_id, meta, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,NOW(),NOW())`,
        [cp.id, cp.request, cp.step, cp.action, cp.from_status, cp.to_status, cp.actor, cp.actor_party || null,
            cp.client_time || null, cp.server_time, cp.late_sync, cp.lat ?? null, cp.lng ?? null, cp.device || null,
            JSON.stringify(cp.photos || []), cp.notes || null, cp.reason || null, cp.confirm_method || null,
            cp.confirm_by || null, cp.op_id || null, JSON.stringify(cp.meta || {})]);
    for (const l of lines){
        await client.query(
            `INSERT INTO kv_checkpoint_line (id, checkpoint, request_line, qty, reason, lot, expired_date, mfg_date, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),NOW())`,
            [crypto.randomUUID(), cp.id, l.request_line, l.qty, l.reason, l.lot, l.expired_date, l.mfg_date]);
    }
}

async function nextSeq(client, requestId){
    return (await client.query('SELECT COALESCE(MAX(seq), 0) + 1 AS n FROM kv_outbox WHERE request = $1', [requestId])).rows[0].n;
}

async function insertOutbox(client, requestId, env){
    const seq = env.payload.seq;
    const id = crypto.randomUUID();
    await client.query(
        `INSERT INTO kv_outbox (id, event_id, event_type, request, seq, payload, status, attempts, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,'pending',0,NOW(),NOW())`,
        [id, env.event_id, env.event_type, requestId, seq, JSON.stringify(env)]);
    return id;
}

/**
 * @param {object} db     Db của Lilog (db.pool, db.app.auth)
 * @param {object} user   người dùng đăng nhập (username, party_id, permissions)
 * @param {string} id     kv_request.id
 * @param {string} action tên action trong state-machine
 * @param {object} input  dữ liệu nghiệp vụ (SPEC 4.2)
 * @param {object} ctx    {op_id, client_time, lat, lng, device, expected_version}
 */
async function act(db, user, id, action, input = {}, ctx = {}){
    assertValid('actInput', input);
    assertValid('actCtx', ctx);
    const photoErrors = sm.checkPhotos(input.photos);
    if (photoErrors.length) throw new KvError(CODES.VALIDATION, photoErrors);

    const client = await db.pool.connect();
    const post = {outbox: [], notify: null};
    let result;
    try {
        await client.query('BEGIN');

        if (ctx.op_id){
            const dup = await client.query('SELECT id, request FROM kv_checkpoint WHERE op_id = $1', [ctx.op_id]);
            if (dup.rowCount > 0){
                await client.query('ROLLBACK');
                if (dup.rows[0].request !== id) throw new KvError(CODES.OP_ID_REUSED, 'op_id đã dùng cho yêu cầu khác');
                const cur = (await db.pool.query('SELECT status, version FROM kv_request WHERE id = $1', [id])).rows[0];
                return {id, status: cur.status, version: cur.version, checkpoint_id: dup.rows[0].id, duplicate: true};
            }
        }

        const found = await client.query('SELECT * FROM kv_request WHERE id = $1 FOR UPDATE', [id]);
        if (found.rowCount === 0) throw new KvError(CODES.NOT_FOUND);
        const req = found.rows[0];

        const scope = await loadScope(client, db, user);
        if (!access.inScope(scope, req)) throw new KvError(CODES.NOT_FOUND);

        if (ctx.expected_version !== undefined && ctx.expected_version !== req.version){
            throw new KvError(CODES.VERSION_CONFLICT, `version hiện tại ${req.version}`);
        }
        const def = sm.getAction(req.leg, action);
        if (!def) throw new KvError(CODES.INVALID_ACTION, `Không có thao tác ${action} cho chặng ${req.leg}`);
        if (!def.from.includes(req.status) && WAITING_B8.includes(action) && req.status === sm.S.PICKED_UP){
            throw new KvError(CODES.WAITING_COUNTERPART, 'Chờ tài xế XECA đồng bộ yêu cầu bàn giao (b8)');
        }
        if (!def.from.includes(req.status)){
            throw new KvError(CODES.INVALID_TRANSITION, `Không thể ${action} khi đang ở "${sm.STATUS_TEXT[req.status] || req.status}"`);
        }

        let trip = null;
        const tripId = action === 'assign_trip' ? input.trip : req.trip;
        if (tripId){
            trip = (await client.query('SELECT * FROM kv_trip WHERE id = $1', [tripId])).rows[0] || null;
        }
        // Quyền của action (ADR XK-0009); bước tài xế thêm: phải là tài xế được giao. Phạm vi xem đã kiểm ở trên (inScope).
        const can = canFn(db, user);
        if (!can(auth.stepPermId(def))){
            throw new KvError(CODES.FORBIDDEN_ROLE, `Thiếu quyền "${auth.STEP_TEXT[auth.stepPermId(def)] || auth.stepPermId(def)}"`);
        }
        const assigned = access.assignedRoles(user, req, req.trip && trip ? trip.driver : null);
        if (!access.canAct(def, can, assigned)){
            throw new KvError(CODES.FORBIDDEN_ROLE, `Thao tác ${action}: bạn không phải người được giao việc này`);
        }
        if (afterPickup(def)) await assertPickupSynced(client, id);

        const lines = (await client.query('SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order, id', [id])).rows;
        const driverId = input.sn_driver || input.hn_driver;
        const deps = {
            lines,
            ref_qty: await loadRefQty(client, id, REF_STEP[action]),
            // Tài xế đối tác phải thuộc kho trung chuyển của yêu cầu (SPEC §2c).
            drivers_ok: driverId && def.driverType ? await driverHasType(client, driverId, def.driverType, req.hub) : false,
            trip,
            trip_weight: trip ? Number((await client.query(
                'SELECT COALESCE(SUM(total_weight), 0) AS w FROM kv_request WHERE trip = $1 AND id <> $2', [trip.id, id])).rows[0].w) : 0,
            // Geofence theo kho trung chuyển của yêu cầu (ADR XK-0006).
            geo: hubs.geoFor(await hubs.loadHub(client, req.hub)),
            now: new Date(),
        };

        const g = def.guard(req, input, deps, ctx) || {};
        if (g.errors && g.errors.length) throw new KvError(CODES.VALIDATION, g.errors);

        const toStatus = g.to || def.to || req.status;
        const eventType = g.event !== undefined ? g.event : def.event;
        const meta = Object.assign({}, req.meta || {}, g.meta || {});
        if (toStatus !== req.status) meta.status_at = deps.now.toISOString();
        // b9: sinh tờ khai gửi hàng hóa điện tử (Luật Đường bộ 2024 Điều 68, SPEC §6.4) — chụp 1 lần, cùng transaction.
        if (action === 'receive_handover' && !meta.tokhai){
            meta.tokhai = await tokhai.snapshot(client, {req, lines, received: g.lines, user, input, at: deps.now});
        }

        const sets = ['status = $3', 'version = version + 1', 'meta = $4', 'updated_at = NOW()'];
        const vals = [id, req.version, toStatus, JSON.stringify(meta)];
        for (const [k, v] of Object.entries(g.patch || {})){
            if (!PATCHABLE.includes(k)) continue;
            vals.push(v);
            sets.push(`${k} = $${vals.length}`);
        }
        const upd = await client.query(
            `UPDATE kv_request SET ${sets.join(', ')} WHERE id = $1 AND version = $2 RETURNING *`, vals);
        if (upd.rowCount === 0) throw new KvError(CODES.VERSION_CONFLICT);
        const updated = upd.rows[0];

        const clientTime = ctx.client_time ? new Date(ctx.client_time) : null;
        const cp = {
            id: crypto.randomUUID(), request: id, step: def.step, action,
            from_status: req.status, to_status: toStatus,
            actor: user.username, actor_party: user.party_id,
            client_time: clientTime ? clientTime.toISOString() : null,
            server_time: deps.now.toISOString(),
            late_sync: !!(clientTime && deps.now - clientTime > LATE_SYNC_MS),
            lat: ctx.lat, lng: ctx.lng, device: ctx.device,
            photos: input.photos || [], notes: input.notes, reason: input.reason,
            confirm_method: input.confirm_method, confirm_by: input.confirm_by,
            op_id: ctx.op_id, meta: g.meta && g.meta.handover ? {handover_issued: true} : {},
        };
        const cpLines = g.lines || [];
        await insertCheckpoint(client, cp, cpLines);

        if (def.follow_up_step){
            await insertCheckpoint(client, {
                id: crypto.randomUUID(), request: id, step: def.follow_up_step, action: 'system_notify',
                from_status: toStatus, to_status: toStatus, actor: 'system', server_time: deps.now.toISOString(),
                late_sync: false, photos: [], meta: {}}, []);
        }

        if (eventType){
            const linesById = new Map(lines.map(l => [l.id, l]));
            const publicUrl = cp.photos && cp.photos.length ? await loadPublicUrl(client, db.app && db.app.logger) : '';
            const env = envelope(eventType, updated, cp, cpLines, linesById, Number(await nextSeq(client, id)), publicUrl);
            post.outbox.push(await insertOutbox(client, id, env));
        }

        await client.query('COMMIT');
        post.notify = {request_id: id, code: updated.code, leg: updated.leg, step: def.step, action,
            from_status: req.status, to_status: toStatus, actor: user.username,
            diff: cpLines.filter(l => l.reason).length};
        result = {id, status: toStatus, version: updated.version, checkpoint_id: cp.id, duplicate: false};
    } catch (e){
        await client.query('ROLLBACK').catch(() => {});
        if (e && e.code === '23505' && /op_id/.test(e.constraint || e.detail || '')){
            // Hai request cùng op_id chạy song song -> bản sau coi như trùng.
            throw new KvError(CODES.VERSION_CONFLICT, 'Thao tác đang được xử lý, thử lại');
        }
        throw e;
    } finally {
        client.release();
    }

    for (const oid of post.outbox){
        await queues.enqueueOutbox(db, oid).catch(err => db.app.logger.error({err: err.message, oid}, 'kv outbox enqueue failed'));
    }
    if (post.notify){
        await queues.enqueueNotify(db, post.notify).catch(err => db.app.logger.error({err: err.message}, 'kv notify enqueue failed'));
    }
    return result;
}

module.exports = {act, loadScope, absolutePhotos, afterPickup, assertPickupSynced, REF_STEP};
