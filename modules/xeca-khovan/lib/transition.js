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
const documents = require('./documents');
const tokhaiAuto = require('./tokhai-auto');
const px = require('./px');
const billing = require('./billing');
const hubs = require('./hubs');
const contact = require('./contact');
const {assertValid} = require('./validators');
const {KvError, CODES} = require('./errors');
const queues = require('./queues');
const auth = require('../auth');
const {driverHasType} = require('./drivers');
const driverEvents = require('./driver-events');
const autoTransit = require('./auto-transit');
const shortage = require('./shortage');
const stationReceiver = require('./station-receiver');
const packs = require('./packs');

const LATE_SYNC_MS = 120 * 1000;
const CLOCK_SKEW_MS = 5 * 60 * 1000; // YCBS-01 §12.1

// Mốc tham chiếu số lượng cho từng action: số thực tế của ACTION trước đó (không theo số bước — một bước có thể có nhiều mốc,
// vd b9 nhận hàng + xác nhận biên bản, b7 báo chênh lệch + nhận hàng, b18 giao không được + giao).
const REF_ACTION = {receive_handover: 'pick_up', stock_in: 'receive_handover', deliver: 'ship', return_to_warehouse: 'ship'};
// YCBS-03 Gói C: thao tác nhập "Tổng số kiện thực giao" chặng 2 của Vận hành đối tác (b17).
const PACK_EDIT_ACTIONS = ['set_packs'];
const REF_STEP = {receive_handover: 7, stock_in: 9, deliver: 17, return_to_warehouse: 17};
/** Thao tác b9 có thể lên server trước b8 khi cả hai tài xế ngoại tuyến tại bến (URD 8.1). */
const WAITING_B8 = ['receive_handover', 'refuse_handover'];
// Bước cần hồ sơ tài xế đối tác (người nhận tại bến, ycbs03.4): 'input' = người vừa chọn, 'req' = người đang gán.
const SN_PROFILE_ACTIONS = {confirm: 'input', reassign_sn: 'input', accept_hn: 'req'};
// Cột được phép patch qua guard.
const PATCHABLE = ['sn_driver', 'hn_driver', 'pickup_time', 'hn_arrive_time', 'trip', 'bus_trip',
    'receiver_name', 'receiver_phone', 'receiver_time', 'receiver_note', 'receiver_changed_at'];

function canFn(db, user){
    return perm => !!(user && db.app.auth.user_can(user, perm));
}

/**
 * Quyền CẤP TƯỜNG MINH qua role — không tính cờ admin của tài khoản (SPEC-ycbs01 T5): Quản trị / Hỗ trợ không thao tác
 * nghiệp vụ (YCBS-01 §8.1, D06). Dùng cho quyền bước kv_bNN_*.
 */
function grantedFn(db, user){
    return perm => {
        if (!user || !user.permissions || typeof user.permissions.get !== 'function') return false;
        const key = db.app.auth.permissionKey && db.app.auth.permissionKey[perm];
        return key !== undefined && !!user.permissions.get(key);
    };
}

/** Bước do người của đối tác làm (vận hành đối tác): phải thuộc kho trung chuyển của yêu cầu (D06). */
function isPartnerOpsStep(def){
    return def.roles.includes(sm.ROLE.OPS3);
}

/** So phiên bản dạng 1.2.3. */
function versionLess(a, b){
    const pa = String(a || '0').split(/[.+]/).map(Number);
    const pb = String(b || '0').split(/[.+]/).map(Number);
    for (let i = 0; i < 3; i++){
        if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0);
    }
    return false;
}

async function readSettingValue(client, id){
    const rs = await client.query('SELECT _value FROM res_setting WHERE id = $1', [id]);
    const v = rs.rowCount ? String(rs.rows[0]._value || '').trim() : '';
    return v && v !== '-' ? v : '';
}

/**
 * Giờ dùng cho quy tắc giờ (YCBS-01 §12.1): giờ bấm trên máy nếu đồng hồ máy lệch máy chủ ≤ 5 phút (đo bằng ctx.device_now
 * lúc gửi); lệch hơn thì giờ máy chủ + cờ "đồng hồ máy lệch".
 */
function effectiveTime(ctx, now){
    const clientTime = ctx.client_time ? new Date(ctx.client_time) : null;
    if (!clientTime || Number.isNaN(clientTime.getTime())) return {at: now, skew: null, flag: false};
    const deviceNow = ctx.device_now ? new Date(ctx.device_now) : null;
    const skew = deviceNow && !Number.isNaN(deviceNow.getTime()) ? deviceNow.getTime() - now.getTime() : null;
    if (skew !== null && Math.abs(skew) > CLOCK_SKEW_MS) return {at: now, skew, flag: true};
    return {at: clientTime, skew, flag: false};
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


/** YCBS-03 Gói C: số kiện thực nhận đã ghi ở bước tham chiếu (null = chưa ghi). */
async function loadRefPacks(client, requestId, refAction){
    if (!refAction) return null;
    const cp = await client.query(
        "SELECT meta->'packs'->>'received' AS r FROM kv_checkpoint WHERE request = $1 AND action = $2 ORDER BY server_time DESC LIMIT 1",
        [requestId, refAction]);
    const r = cp.rows[0] && cp.rows[0].r;
    return r == null ? null : Number(r);
}

/**
 * YCBS-03 Gói C: bước số kiện của act() (tách ra để kiểm thử đi đúng đường thật). Đặt deps.packs_enabled, deps.packs_info;
 * xác nhận nhanh khớp kiện thì tự điền số từng dòng. Lỗi -> KvError VALIDATION.
 * @returns {{input, info}}
 */
async function packsStep(client, {id, action, req, lines, deps, input}){
    const mode = packs.MODES[action];
    deps.packs_enabled = (mode || PACK_EDIT_ACTIONS.includes(action)) ? await packs.isOn(client) : false;
    if (!deps.packs_enabled || !mode) return {input, info: null};
    const prev = await loadRefPacks(client, id, packs.REF_ACTION[action]);
    const refLines = lines.map(l => ({id: l.id, qty: deps.ref_qty.has(l.id) ? deps.ref_qty.get(l.id) : Number(l.qty)}));
    const pr = packs.prepare({action, input, enabled: true, expected: packs.expectedFor(req, prev), refLines});
    if (!pr) return {input, info: null};
    if (pr.errors.length) throw new KvError(CODES.VALIDATION, pr.errors);
    deps.packs_info = pr.info;
    return {input: pr.input, info: pr.info};
}

async function loadRefQty(client, requestId, refAction){
    const ref = new Map();
    if (!refAction) return ref;
    const cp = await client.query(
        'SELECT id FROM kv_checkpoint WHERE request = $1 AND action = $2 ORDER BY server_time DESC LIMIT 1', [requestId, refAction]);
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

function envelope(eventType, req, cp, lines, linesById, seq, publicUrl, extra){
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
            // Số theo lô (YCBS-01 §11.3): lô / hạn dùng là bản sao từ Lilog trên dòng yêu cầu.
            lines: lines.length ? lines.map(l => {
                const src = linesById.get(l.request_line);
                return {
                    source_line_id: src.source_line_id, product_code: src.product_code,
                    qty: l.qty, reason: l.reason || undefined, lot: src.lot || l.lot || undefined,
                    expired_date: (src.expired_date ? String(src.expired_date).slice(0, 10) : null) || l.expired_date || undefined,
                    stock_in_status: l.stock_in_status || undefined,
                };
            }) : undefined,
            tokhai_no: extra && extra.tokhai_no || undefined,
            report_no: extra && extra.report_no || undefined,
            bbcl_no: extra && extra.bbcl_no || undefined,
        },
    };
}

async function insertCheckpoint(client, cp, lines){
    await client.query(
        `INSERT INTO kv_checkpoint (id, request, step, action, from_status, to_status, actor, actor_party,
            client_time, server_time, late_sync, lat, lng, device, photos, notes, reason, confirm_method,
            confirm_by, op_id, meta, clock_skew_ms, clock_flag, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,NOW(),NOW())`,
        [cp.id, cp.request, cp.step, cp.action, cp.from_status, cp.to_status, cp.actor, cp.actor_party || null,
            cp.client_time || null, cp.server_time, cp.late_sync, cp.lat ?? null, cp.lng ?? null, cp.device || null,
            JSON.stringify(cp.photos || []), cp.notes || null, cp.reason || null, cp.confirm_method || null,
            cp.confirm_by || null, cp.op_id || null, JSON.stringify(cp.meta || {}), cp.clock_skew_ms ?? null, !!cp.clock_flag]);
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

/** Dữ liệu mã bàn giao (T4): khoá máy chủ từ config.security.secret. */
function handoverSecret(db){
    const sec = db.app && db.app.config && db.app.config.security;
    return sec && sec.secret ? `kv-handover:${sec.secret}` : null;
}

/** Thứ tự bộ phiếu PX trong chuyến (Bộ i/n — YCBS-01 §7.2): theo thứ tự gắn vào chuyến. */
async function pxSetOf(client, req){
    if (!req.trip) return {i: 1, n: 1};
    const ids = (await client.query(
        "SELECT id FROM kv_request WHERE trip = $1 AND status <> 'cancelled' ORDER BY created_at, code", [req.trip])).rows.map(r => r.id);
    return {i: Math.max(1, ids.indexOf(req.id) + 1), n: Math.max(1, ids.length)};
}

/**
 * Tác dụng phụ chứng từ do guard khai báo (SPEC-ycbs01 §5) — cùng transaction.
 * @returns {{tokhai_no?, bbcl_no?}} thông tin đưa vào sự kiện
 */
async function applyDocs(client, ops, ctx){
    const {req, user, docs, lines, cpLines, hub, at, input, packs: packsInfo} = ctx;
    const info = {};
    for (const op of ops || []){
        if (op.kind === 'tokhai' && op.op === 'handed_over'){
            info.tokhai_no = docs.tokhai.no;
            await documents.setStatus(client, docs.tokhai, 'handed_over');
        } else if (op.kind === 'bbcl' && op.op === 'create'){
            const byId = new Map(lines.map(l => [l.id, l]));
            const data = {step: op.step, by: user.username, at: at.toISOString(), reason: input.reason || null,
                lines: cpLines.filter(l => l.reason || Number(l.qty) !== Number(byId.get(l.request_line).qty)).map(l => ({
                    product_code: byId.get(l.request_line).product_code, lot: byId.get(l.request_line).lot,
                    qty: l.qty, reason: l.reason, stock_in_status: l.stock_in_status || null,
                })), photos: input.photos || [],
                // YCBS-03 Gói C: số kiện phải nhận / thực nhận ghi vào biên bản (không gửi Lilog).
                ...(packsInfo ? {packs: {expected: packsInfo.expected, received: packsInfo.received}} : {})};
            // b9: hai tài xế cùng xác nhận (tài xế XECA confirm_diff_report); b12: vận hành đối tác lập là xong.
            const doc = await documents.createBbcl(client, req, op.step, data, op.step === 9 ? 'pending' : 'confirmed');
            info.bbcl_no = doc.no;
        } else if (op.kind === 'bbcl' && op.op === 'confirm'){
            await documents.setStatus(client, docs.bbcl9, 'confirmed');
        } else if (op.kind === 'px' && op.op === 'print'){
            const set = await pxSetOf(client, req);
            // YCBS-03 Gói C: số kiện Lilog chỉ khi bật xeca-khovan.packs.enabled; tắt thì in như bản đang chạy.
            const data = px.buildPx({req, lines, hub, printedBy: user.name || user.username, at, set, packs_enabled: await packs.isOn(client)});
            let doc = docs.px && docs.px.status === 'printed' ? docs.px : null;
            if (!doc){
                // Số in trên phiếu = mã phiếu OUT của Lilog (data.no). Phiếu bị vô hiệu (KV2 sửa) rồi in lại: bản ghi mới, hậu tố /n.
                const rev = docs.all.filter(d => d.kind === 'px').length;
                const base = req.source_inv_code || req.code;
                doc = await documents.insert(client, {request: req.id, kind: 'px', no: rev ? `${base}/${rev}` : base, revision: rev,
                    status: 'printed', step: 17, data, issued_at: at.toISOString()});
            } else {
                await client.query('UPDATE kv_document SET data = $2, updated_at = NOW() WHERE id = $1', [doc.id, JSON.stringify(data)]);
            }
            info.print_no = await documents.logPrint(client, doc.id, {by: user.username, channel: 'web', reason: input.reason, at});
            info.px_id = doc.id;
        } else if (op.kind === 'px'){
            await documents.setStatus(client, docs.px, op.op);
        }
    }
    return info;
}

/**
 * @param {object} db     Db của Lilog (db.pool, db.app.auth)
 * @param {object} user   người dùng đăng nhập (username, party_id, permissions)
 * @param {string} id     kv_request.id
 * @param {string} action tên action trong state-machine
 * @param {object} input  dữ liệu nghiệp vụ (SPEC 4.2)
 * @param {object} ctx    {op_id, client_time, device_now, lat, lng, device, expected_version, app_version}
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

        // App tài xế bản cũ: buộc cập nhật (YCBS-01 §12.3).
        if (access.isDriverAction(def)){
            const min = await readSettingValue(client, 'xeca-khovan.app.min_version');
            if (min && (!ctx.app_version || versionLess(ctx.app_version, min))){
                throw new KvError(CODES.UPGRADE_REQUIRED, `Ứng dụng cần cập nhật lên bản ${min} trở lên`);
            }
        }
        if (!def.from.includes(req.status) && WAITING_B8.includes(action) && req.status === sm.S.PICKED_UP){
            throw new KvError(CODES.WAITING_COUNTERPART, 'Chờ tài xế XECA đồng bộ yêu cầu bàn giao (b8)');
        }
        // Đợt B (B8): bước 10 tự động — đọc thiết lập chỉ ở hai thao tác liên quan.
        const autoOn = ['receive_handover', 'start_transit'].includes(action) && await autoTransit.isOn(client);
        const noop = autoTransit.isNoop(req, action, autoOn);
        if (!def.from.includes(req.status) && !noop){
            throw new KvError(CODES.INVALID_TRANSITION, `Không thể ${action} khi đang ở "${sm.STATUS_TEXT[req.status] || req.status}"`);
        }

        let trip = null;
        const tripId = action === 'assign_trip' ? input.trip : req.trip;
        if (tripId){
            trip = (await client.query('SELECT * FROM kv_trip WHERE id = $1', [tripId])).rows[0] || null;
        }
        // Quyền của action CẤP TƯỜNG MINH (ADR XK-0009, T5); bước tài xế thêm: phải là tài xế được giao; bước của đối tác:
        // phải thuộc kho trung chuyển của yêu cầu (D06). Phạm vi xem đã kiểm ở trên (inScope).
        const granted = grantedFn(db, user);
        if (!granted(auth.stepPermId(def))){
            throw new KvError(CODES.FORBIDDEN_ROLE, `Thiếu quyền "${auth.STEP_TEXT[auth.stepPermId(def)] || auth.stepPermId(def)}"`);
        }
        const assigned = access.assignedRoles(user, req, req.trip && trip ? trip.driver : null);
        if (!access.canAct(def, granted, assigned)){
            throw new KvError(CODES.FORBIDDEN_ROLE, `Thao tác ${action}: bạn không phải người được giao việc này`);
        }
        if (isPartnerOpsStep(def) && !(scope.hubs || []).includes(req.hub)){
            throw new KvError(CODES.FORBIDDEN_ROLE, 'Bước này do người của đối tác thuộc kho trung chuyển thực hiện (XECA không làm thay — D06)');
        }
        // Q3: ứng dụng cũ / hàng đợi ngoại tuyến gửi "Bắt đầu" khi đơn đã tự sang "Đang về kho" — đã làm, không ghi gì thêm.
        if (noop){
            await client.query('ROLLBACK');
            return {id, status: req.status, version: req.version, checkpoint_id: null, duplicate: true, noop: true};
        }

        const lines = (await client.query('SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order, id', [id])).rows;
        lines.forEach(l => { if (l.expired_date instanceof Date) l.expired_date = sm.isoDate(l.expired_date); });
        const driverId = input.sn_driver || input.hn_driver;
        const now = new Date();
        const clock = effectiveTime(ctx, now);
        const hub = await hubs.loadHub(client, req.hub);
        let docs = await documents.current(client, id);
        // Bản "luồng đúng tròn": b7 không còn chờ in tờ khai — đơn đã có báo xuất kho mà chưa có tờ khai điện tử (nhận báo trước khi lên
        // bản, hoặc lúc đó cấp lỗi) thì cấp ngay ở đây, trong cùng transaction. Mã bàn giao b9 dẫn xuất từ số tờ khai này.
        if (action === 'pick_up' && req.leg === sm.LEG.HN_TO_SN && !docs.tokhai && Number(req.shipped_report_no) > 0){
            await tokhaiAuto.ensure(client, req);
            docs = await documents.current(client, id);
        }
        const secret = handoverSecret(db);
        // ycbs03.4: người nhận tại bến = tài xế đối tác — hồ sơ của người được chọn (b3) hoặc người đang gán (b6).
        const receiverParty = SN_PROFILE_ACTIONS[action] === 'input' ? input.sn_driver : (SN_PROFILE_ACTIONS[action] ? req.sn_driver : null);
        const deps = {
            sn_profile: receiverParty ? await stationReceiver.profile(client, receiverParty) : null,
            lines,
            ref_qty: await loadRefQty(client, id, REF_ACTION[action]),
            // Tài xế đối tác phải thuộc kho trung chuyển của yêu cầu (SPEC §2c).
            drivers_ok: driverId && def.driverType ? await driverHasType(client, driverId, def.driverType, req.hub) : false,
            trip,
            trip_weight: trip ? Number((await client.query(
                'SELECT COALESCE(SUM(total_weight), 0) AS w FROM kv_request WHERE trip = $1 AND id <> $2', [trip.id, id])).rows[0].w) : 0,
            // Geofence theo kho trung chuyển của yêu cầu (ADR XK-0006).
            geo: hubs.geoFor(hub),
            now,
            at: clock.at,
            docs,
            handover_code: secret && docs.tokhai ? sm.handoverCode(secret, id, docs.tokhai.no) : null,
            // Giá trị giữ chỗ lấy từ thiết lập xeca-khovan.print.invalid_values (YCBS-03 gói A).
            px_errors: action === 'print_px' ? px.missingFields(req, lines, {invalid: await contact.loadInvalid(client)}) : [],
        };

        // YCBS-03 Gói C: số kiện (lib/packs.js) — chỉ khi bật xeca-khovan.packs.enabled. Số kiện lưu trên XECA, không gửi Lilog.
        deps.actor = user.username;
        const pk = await packsStep(client, {id, action, req, lines, deps, input});
        input = pk.input;
        const packsInfo = pk.info;

        const g = def.guard(req, input, deps, ctx) || {};
        if (g.errors && g.errors.length) throw new KvError(CODES.VALIDATION, g.errors);

        const toStatus = g.to || def.to || req.status;
        let eventType = g.event !== undefined ? g.event : def.event;
        // YCBS-03 Gói H (phương án A bước 4.3): tài xế XECA nhận việc / bị gỡ ở chặng 1 -> báo Lilog, khi bật thiết lập (lib/driver-events.js).
        if (!eventType){
            const driverEvent = driverEvents.eventFor(req.leg, req.status, toStatus);
            if (driverEvent && await driverEvents.isOn(client)) eventType = driverEvent;
        }
        // YCBS-03 Gói J: tài xế báo thiếu ở b7 -> báo Lilog (khi bật xeca-khovan.lilog.pickup_shortage_events), chờ Lilog cập nhật số xuất kho.
        const shortagePlan = action === 'report_pickup_diff' && req.leg === sm.LEG.HN_TO_SN
            ? shortage.prepare({action, req, cpLines: g.lines || [], lines, mode: await shortage.mode(client), now, user}) : null;
        const shortageInfo = shortagePlan && shortagePlan.info;
        if (shortagePlan) eventType = shortagePlan.eventType;
        const meta = Object.assign({}, req.meta || {}, g.meta || {});
        if (shortagePlan) meta.shortage = shortagePlan.metaShortage;
        if (toStatus !== req.status) meta.status_at = now.toISOString();

        const sets = ['status = $3', 'version = version + 1', 'meta = $4', 'updated_at = NOW()'];
        const vals = [id, req.version, toStatus, JSON.stringify(meta)];
        for (const [k, v] of Object.entries(g.patch || {})){
            if (!PATCHABLE.includes(k)) continue;
            vals.push(v);
            sets.push(`${k} = $${vals.length}`);
        }
        // Lượt giao (b18): giao / giao không được tăng số lượt (D12).
        if (g.charge && ['delivered', 'failed_attempt'].includes(g.charge.kind)) sets.push('delivery_attempts = COALESCE(delivery_attempts, 0) + 1');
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
            server_time: now.toISOString(),
            late_sync: !!(clientTime && now - clientTime > LATE_SYNC_MS),
            lat: ctx.lat, lng: ctx.lng, device: ctx.device,
            photos: input.photos || [], notes: input.notes, reason: input.reason,
            confirm_method: input.confirm_method, confirm_by: input.confirm_by,
            op_id: ctx.op_id, meta: Object.assign(g.meta && g.meta.handover ? {handover_issued: true} : {},
                input.weight_report ? {weight_report: input.weight_report} : {}, packsInfo ? {packs: packsInfo} : {}),
            clock_skew_ms: clock.skew, clock_flag: clock.flag,
        };
        const cpLines = (g.lines || []).map(l => Object.assign({}, l,
            g.line_flags && g.line_flags.get(l.request_line) ? {stock_in_status: g.line_flags.get(l.request_line).stock_in_status} : {}));
        await insertCheckpoint(client, cp, cpLines);

        // b12: cờ theo dòng (hết hạn / hỏng / thiếu / thiếu HSD).
        for (const [lineId, f] of g.line_flags || []){
            await client.query('UPDATE kv_request_line SET stock_in_status = $2, missing_expiry = $3, updated_at = NOW() WHERE id = $1',
                [lineId, f.stock_in_status, !!f.missing_expiry]);
        }
        const docInfo = await applyDocs(client, g.docs, {req: updated, user, docs, lines, cpLines, hub, at: clock.at, input, packs: packsInfo});
        if (g.charge){
            await billing.recordCharge(client, g.charge.kind, {req, lines, cpLines, hub, at: clock.at, by: user.username});
        }

        if (def.follow_up_step){
            await insertCheckpoint(client, {
                id: crypto.randomUUID(), request: id, step: def.follow_up_step, action: 'system_notify',
                from_status: toStatus, to_status: toStatus, actor: 'system', server_time: now.toISOString(),
                late_sync: false, photos: [], meta: {}}, []);
        }

        // Đợt B (B8): nhận tại bến xong thì ghi luôn bước 10, chuyển "Đang về kho". Sự kiện / tin nhắn vẫn là của bước 9 (dựng từ cp, updated).
        const final = autoOn && autoTransit.applies(req, action, toStatus)
            ? await autoTransit.apply(client, {updated, now, insertCheckpoint, uuid: () => crypto.randomUUID()}) : updated;

        if (eventType){
            const linesById = new Map(lines.map(l => [l.id, l]));
            const publicUrl = cp.photos && cp.photos.length ? await loadPublicUrl(client, db.app && db.app.logger) : '';
            const env = envelope(eventType, updated, cp, cpLines, linesById, Number(await nextSeq(client, id)), publicUrl, docInfo);
            if (shortageInfo) shortage.decorate(env, req, shortageInfo);
            post.outbox.push(await insertOutbox(client, id, env));
        }

        await client.query('COMMIT');
        // Gói J: tin "đã gửi Lilog" / "không có hàng nào — huỷ đơn" thay cho tin báo chênh lệch thường.
        const notifyAction = shortagePlan ? shortagePlan.notifyAction : action;
        post.notify = {request_id: id, code: updated.code, leg: updated.leg, step: def.step, action: notifyAction,
            from_status: req.status, to_status: toStatus, actor: user.username,
            // YCBS-03 Gói H (quyết định 6): tin từ chối kèm mã vận đơn Lilog và lý do.
            source_code: updated.source_code || undefined, reason: input.reason || undefined,
            diff: cpLines.filter(l => l.reason).length,
            flags: {expired: cpLines.filter(l => l.stock_in_status === 'expired').length,
                damaged: cpLines.filter(l => l.stock_in_status === 'damaged').length,
                missing_expiry: [...(g.line_flags || new Map()).values()].filter(f => f.missing_expiry).length}};
        result = {id, status: final.status, version: final.version, checkpoint_id: cp.id, duplicate: false,
            print_no: docInfo.print_no, document_id: docInfo.px_id};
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

module.exports = {act, packsStep, loadScope, absolutePhotos, effectiveTime, versionLess, grantedFn, handoverSecret, insertCheckpoint, insertOutbox, nextSeq, envelope,
    REF_STEP, REF_ACTION};
