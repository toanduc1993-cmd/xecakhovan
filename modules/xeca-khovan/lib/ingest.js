/**
 * Nhận yêu cầu xuất kho/vận chuyển từ Lilog BTCOM (ADR XK-0003, SPEC 4.1).
 *  - created   : tạo kv_request + dòng (bản sao chỉ đọc), trạng thái waiting_confirm (b1–b2 / b14).
 *  - updated   : thay dòng + thông tin khi còn trước bước khoá sửa; rejected -> waiting_confirm.
 *  - cancelled : huỷ khi còn trước bước khoá sửa.
 * Idempotent theo event_id (kv_inbox) và (source_system, source_id).
 */
const crypto = require('crypto');
const {upsertHub} = require('./hubs');
const moment = require('moment');
const sm = require('./state-machine');
const {assertValid} = require('./validators');
const {KvError, CODES} = require('./errors');
const queues = require('./queues');

function totalWeight(lines){
    return lines.reduce((s, l) => s + Number(l.weight || 0), 0);
}

function checkLeg2Lots(leg, lines){
    if (leg !== sm.LEG.SN_TO_POST) return [];
    return lines.filter(l => !l.lot).map(l => `Dòng ${l.product_code}: chặng 2 phải có lô do BTCOM chọn`);
}

async function insertLines(client, requestId, lines){
    let i = 0;
    for (const l of lines){
        await client.query(
            `INSERT INTO kv_request_line (id, request, source_line_id, product_code, product_name, unit, qty, weight,
                lot, expired_date, sort_order, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NOW(),NOW())`,
            [crypto.randomUUID(), requestId, String(l.source_line_id), l.product_code, l.product_name, l.unit || null,
                l.qty, l.weight, l.lot || null, l.expired_date || null, i++]);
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
                    expired_date=$8, sort_order=$9, updated_at=NOW() WHERE id=$1`,
                [existing, l.product_code, l.product_name, l.unit || null, l.qty, l.weight, l.lot || null, l.expired_date || null, i++]);
        } else {
            await insertLines(client, requestId, [l]);
            i++;
        }
    }
    const remove = cur.filter(r => !keep.has(r.id)).map(r => r.id);
    if (remove.length) await client.query('DELETE FROM kv_request_line WHERE id = ANY($1::uuid[])', [remove]);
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

    const exist = await client.query(
        'SELECT id, code, status FROM kv_request WHERE source_system = $1 AND source_id = $2', [env.source, String(p.source_id)]);
    if (exist.rowCount > 0){
        const r = exist.rows[0];
        return {request_id: r.id, code: r.code, status: r.status, existed: true};
    }
    const owner = await resolveOwner(client, p.owner_code);
    const hub = await upsertHub(client, p.hub);
    const seq = (await client.query("SELECT nextval('kv_request_code_seq') AS n")).rows[0].n;
    const code = `KV${p.leg}-${moment().format('YYMMDD')}-${String(seq).padStart(5, '0')}`;
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await client.query(
        `INSERT INTO kv_request (id, code, leg, status, version, source_system, source_id, source_code, source_inv_id,
            source_inv_code, owner, pickup, drop_point, requested_date, total_weight, meta, hub, created_at, updated_at)
         VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NOW(),NOW())`,
        [id, code, p.leg, sm.S.WAITING_CONFIRM, env.source, String(p.source_id), p.source_code || null,
            p.inventory_id !== undefined ? String(p.inventory_id) : null, p.inventory_code || null, owner,
            JSON.stringify(p.pickup), JSON.stringify(p.drop_point), p.requested_date, totalWeight(p.lines),
            JSON.stringify({status_at: now}), hub]);
    await insertLines(client, id, p.lines);
    if (p.leg === sm.LEG.HN_TO_SN){
        await checkpoint(client, id, 1, 'ingest', null, 'created', user.username, {meta: {event_id: env.event_id}});
        await checkpoint(client, id, 2, 'dispatch', 'created', sm.S.WAITING_CONFIRM, 'system');
    } else {
        await checkpoint(client, id, 14, 'ingest', null, sm.S.WAITING_CONFIRM, user.username, {meta: {event_id: env.event_id}});
    }
    return {request_id: id, code, status: sm.S.WAITING_CONFIRM, notify: {step: p.leg === 1 ? 2 : 14, action: 'ingest'}};
}

async function findForChange(client, env){
    const rs = await client.query(
        'SELECT * FROM kv_request WHERE source_system = $1 AND source_id = $2 FOR UPDATE', [env.source, String(env.payload.source_id)]);
    if (rs.rowCount === 0) throw new KvError(CODES.NOT_FOUND, `Không có yêu cầu nguồn ${env.payload.source_id}`);
    const req = rs.rows[0];
    if (sm.isLocked(req.leg, req.status)){
        throw new KvError(CODES.LOCKED, `Yêu cầu ${req.code} đã ở "${sm.STATUS_TEXT[req.status]}", không sửa/huỷ được`);
    }
    return req;
}

async function handleUpdated(client, env, user){
    const p = env.payload;
    const req = await findForChange(client, env);
    if (p.lines){
        const lotErrors = checkLeg2Lots(req.leg, p.lines);
        if (lotErrors.length) throw new KvError(CODES.VALIDATION, lotErrors);
        await upsertLines(client, req.id, p.lines);
    }
    const to = req.status === sm.S.REJECTED ? sm.S.WAITING_CONFIRM : req.status;
    const meta = Object.assign({}, req.meta || {});
    if (to !== req.status) meta.status_at = new Date().toISOString();
    if (req.leg === sm.LEG.SN_TO_POST) meta.printed_at = null; // phiếu giao phải in lại theo dữ liệu mới
    const weight = p.lines ? totalWeight(p.lines) : req.total_weight;
    const hub = p.hub ? await upsertHub(client, p.hub) : null;
    await client.query(
        `UPDATE kv_request SET status=$2, version=version+1, requested_date=COALESCE($3, requested_date),
            pickup=COALESCE($4, pickup), drop_point=COALESCE($5, drop_point), total_weight=$6, meta=$7,
            source_code=COALESCE($8, source_code), hub=COALESCE($9, hub), updated_at=NOW() WHERE id=$1`,
        [req.id, to, p.requested_date || null, p.pickup ? JSON.stringify(p.pickup) : null,
            p.drop_point ? JSON.stringify(p.drop_point) : null, weight, JSON.stringify(meta), p.source_code || null, hub]);
    await checkpoint(client, req.id, req.leg === 1 ? 1 : 14, 'source_update', req.status, to, user.username,
        {reason: p.reason, meta: {event_id: env.event_id}});
    return {request_id: req.id, code: req.code, status: to, notify: {step: req.leg === 1 ? 1 : 14, action: 'source_update'}};
}

async function handleCancelled(client, env, user){
    const req = await findForChange(client, env);
    const meta = Object.assign({}, req.meta || {}, {status_at: new Date().toISOString()});
    await client.query(
        'UPDATE kv_request SET status=$2, version=version+1, trip=NULL, meta=$3, updated_at=NOW() WHERE id=$1',
        [req.id, sm.S.CANCELLED, JSON.stringify(meta)]);
    await checkpoint(client, req.id, req.leg === 1 ? 1 : 14, 'source_cancel', req.status, sm.S.CANCELLED, user.username,
        {reason: env.payload.reason, meta: {event_id: env.event_id}});
    return {request_id: req.id, code: req.code, status: sm.S.CANCELLED, notify: {step: 0, action: 'source_cancel'}};
}

const HANDLERS = {
    'transport_request.created': handleCreated,
    'transport_request.updated': handleUpdated,
    'transport_request.cancelled': handleCancelled,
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
            action: result.notify.action, to_status: result.status, actor: user.username, diff: 0})
            .catch(err => db.app.logger.error({err: err.message}, 'kv notify enqueue failed'));
    }
    return {request_id: result.request_id, code: result.code, status: result.status, duplicate: !!result.existed};
}

module.exports = {ingest};
