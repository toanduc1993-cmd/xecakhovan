/**
 * Integration test luồng 20 bước trên PostgreSQL thật (không chạy trong `npm test` mặc định).
 *
 *   XK_PG_DB=xeca_khovan_test node --test modules/xeca-khovan/test/it_flow.js
 *
 * DB test phải được dựng bằng scripts/xk/setup-db.sh. Test XOÁ dữ liệu kv_* và fixture của nó.
 */
const {describe, it, before, after} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const path = require('path');
const pino = require('pino');

if (!/_test$/.test(process.env.XK_PG_DB || '')){
    throw new Error('Chỉ chạy trên DB có hậu tố _test (đặt XK_PG_DB=xeca_khovan_test)');
}
const config = require('../../../config');

// Kiểm tra DB THỰC SỰ sẽ kết nối (config có thể cố định DB, bỏ qua biến môi trường).
function targetDb(pg){
    if (typeof pg === 'string') return decodeURIComponent(new URL(pg).pathname.replace(/^\//, ''));
    if (pg && pg.connectionString) return targetDb(pg.connectionString);
    return (pg && pg.database) || '';
}
const TARGET_DB = targetDb(config.database.pg);
if (!/_test$/.test(TARGET_DB) || TARGET_DB !== process.env.XK_PG_DB){
    throw new Error(`Từ chối chạy: config trỏ tới DB "${TARGET_DB}", không phải DB test "${process.env.XK_PG_DB}"`);
}
const DB = require('../../../core/db');
const outbox = require('../lib/outbox');
const LilogProvider = require('../providers/lilog-btcom');
const {S} = require('../lib/state-machine');

const MODELS = ['kv.trip', 'kv.request', 'kv.request.line', 'kv.checkpoint', 'kv.checkpoint.line', 'kv.outbox', 'kv.inbox'];
let db;
const U = {};
const P = {};
const OWNER = {};
// Kho trung chuyển của đối tác (ADR XK-0006) — payload tạo yêu cầu bắt buộc có hub.
const HUB = {code: 'IT_HUB_SN', name: 'Kho Nghi Lộc', partner: 'Sao Nghệ', address: 'Nghi Lộc, Nghệ An'};

const {DEFAULT_ROLES} = require('../lib/roles');
const grantsOf = name => DEFAULT_ROLES.find(r => r.name === name).grants;

function user(name, party, perms){
    return {username: name, party_id: party, admin: false, perms};
}
function model(u){
    return db.getModel('kv.request', {user: u});
}
async function act(u, id, action, input = {}, ctx = {}){
    return model(u).act(id, action, input, ctx);
}
async function rejects(promise, code){
    await assert.rejects(promise, e => {
        assert.equal(e.code || e.message, code, `mong đợi ${code}, nhận ${e.code}: ${(e.details || []).join('; ')}`);
        return true;
    });
}
function env(type, payload){
    return {event_type: type, event_id: crypto.randomUUID(), timestamp: new Date().toISOString(),
        source: 'lilog-btcom', version: 'v1', payload};
}
function ymd(d){
    return d.toISOString().slice(0, 10);
}
async function q(sql, params){
    return (await db.pool.query(sql, params)).rows;
}

before(async () => {
    const logger = pino({level: 'silent'});
    const app = {
        config, logger,
        auth: {user_can: (u, p) => !!u && (u.admin || (u.perms || []).includes(typeof p === 'object' ? p.id : p))},
        getContext: () => ({}),
    };
    db = new DB(app);
    db.connect({pg: config.database.pg});
    for (const m of MODELS) db.register(m, require(path.join(__dirname, '..', 'models', m)));

    await db.pool.query(`TRUNCATE kv_hub_user, kv_inbox, kv_outbox, kv_checkpoint_line, kv_checkpoint, kv_request_line, kv_request, kv_trip CASCADE`);
    await db.pool.query(`DELETE FROM wh_storer_user; DELETE FROM account WHERE username LIKE 'it\\_%'; DELETE FROM tp_driver; DELETE FROM wh_storer WHERE code IN ('BTCOM','OTHER');`);
    for (const code of ['BTCOM', 'OTHER']){
        OWNER[code] = (await q(`INSERT INTO wh_storer (name, code, email) VALUES ($1, $1, '-') RETURNING id`, [code]))[0].id;
    }
    for (const name of ['sn_ops', 'other_ops', 'xeca_ops', 'hn_drv', 'sn_drv', 'sn_drv2']){
        P[name] = (await q(`INSERT INTO res_party (name) VALUES ($1) RETURNING id`, ['it_' + name]))[0].id;
    }
    for (const d of ['hn_drv', 'sn_drv', 'sn_drv2']) await q('INSERT INTO tp_driver (id) VALUES ($1)', [P[d]]);
    // Tài khoản thật cho tài xế (loại tài xế đọc từ role khi vận hành gán việc).
    await q("DELETE FROM account WHERE username LIKE 'it\\_%'");
    await q("DELETE FROM role WHERE name LIKE 'IT %'");
    // Quyền theo bước (ADR XK-0009): role test dùng đúng bộ quyền của role mặc định.
    const roleXeca = (await q("INSERT INTO role (name, granted) VALUES ('IT Tài xế XECA', $1) RETURNING id", [grantsOf('XECA - Tài xế XECA').join(',')]))[0].id;
    const role3pl = (await q("INSERT INTO role (name, granted) VALUES ('IT Tài xế SN', $1) RETURNING id", [grantsOf('XECA - Tài xế đối tác').join(',')]))[0].id;
    for (const [d, role] of [['hn_drv', roleXeca], ['sn_drv', role3pl], ['sn_drv2', role3pl]]){
        const acc = (await q(`INSERT INTO account (name, username, password, active, admin, is_external, party_id)
            VALUES ($1, $1, 'x', true, false, false, $2) RETURNING id`, ['it_' + d, P[d]]))[0].id;
        await q('INSERT INTO account_role (role_id, user_id) VALUES ($1, $2)', [role, acc]);
    }
    await q('INSERT INTO wh_storer_user (storer, party) VALUES ($1, $2)', [OWNER.BTCOM, P.sn_ops]);
    await q('INSERT INTO wh_storer_user (storer, party) VALUES ($1, $2)', [OWNER.OTHER, P.other_ops]);

    U.src = user('svc-lilog-btcom', null, grantsOf('XECA - Lilog BTCOM'));
    U.sn_ops = user('sn_ops', P.sn_ops, grantsOf('XECA - Vận hành đối tác'));
    U.other_ops = user('other_ops', P.other_ops, grantsOf('XECA - Vận hành đối tác'));
    U.xeca_ops = user('xeca_ops', P.xeca_ops, grantsOf('XECA - Vận hành XECA'));
    U.hn = user('hn_drv', P.hn_drv, grantsOf('XECA - Tài xế XECA'));
    U.sn = user('sn_drv', P.sn_drv, grantsOf('XECA - Tài xế đối tác'));
    U.sn2 = user('sn_drv2', P.sn_drv2, grantsOf('XECA - Tài xế đối tác'));
});

after(async () => {
    if (db) await db.pool.end();
});

describe('Chặng 1 — Kho tổng BTCOM → bến → Kho Sao Nghệ (b1–b13)', () => {
    const t = {};
    const pickupAt = new Date(Date.now() + 6 * 3600 * 1000);

    it('should ingest a transport request idempotently (b1–b2)', async () => {
        const e = env('transport_request.created', {
            source_id: 'VD-1001', source_code: 'VD1001', inventory_id: 501, inventory_code: 'PCK501', leg: 1,
            owner_code: 'BTCOM', requested_date: ymd(pickupAt),
            pickup: {name: 'Kho tổng BTCOM', address: 'Hà Nội'}, drop_point: {name: 'Kho Sao Nghệ', address: 'Nghi Lộc'}, hub: HUB,
            lines: [
                {source_line_id: 1, product_code: 'GAO25', product_name: 'Gạo 25kg', unit: 'Bao', qty: 40, weight: 1000},
                {source_line_id: 2, product_code: 'DAU1L', product_name: 'Dầu ăn 1L', unit: 'Thùng', qty: 10, weight: 120},
            ],
        });
        const noHub = JSON.parse(JSON.stringify(e));
        delete noHub.payload.hub;
        noHub.event_id = crypto.randomUUID();
        await rejects(model(U.src).ingest(noHub), 'VALIDATION');
        const r = await model(U.src).ingest(e);
        assert.equal(r.status, S.WAITING_CONFIRM);
        assert.match(r.code, /^KV1-\d{6}-\d{5}$/);
        t.id = r.request_id;
        const hub = (await q('SELECT h.code, h.partner FROM kv_request r JOIN kv_hub h ON h.id = r.hub WHERE r.id = $1', [t.id]))[0];
        assert.deepEqual(hub, {code: 'IT_HUB_SN', partner: 'Sao Nghệ'}, 'yêu cầu gắn kho trung chuyển');
        const again = await model(U.src).ingest(e);
        assert.equal(again.duplicate, true);
        assert.equal(again.request_id, t.id);
        const sameSource = await model(U.src).ingest(Object.assign({}, e, {event_id: crypto.randomUUID()}));
        assert.equal(sameSource.duplicate, true, 'cùng source_id -> không tạo bản ghi mới');
        assert.equal((await q('SELECT count(*)::int n FROM kv_request'))[0].n, 1);
        const cps = await q('SELECT step FROM kv_checkpoint WHERE request = $1 ORDER BY step', [t.id]);
        assert.deepEqual(cps.map(c => c.step), [1, 2]);
        t.lines = await q('SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order', [t.id]);
    });

    it('should NOT return BTCOM requests to ops of another owner, nor to unassigned drivers', async () => {
        assert.equal((await model(U.other_ops).search([])).length, 0);
        assert.equal((await model(U.hn).search([])).length, 0);
        assert.equal((await model(U.sn_ops).search([])).length, 1);
        assert.equal((await model(U.xeca_ops).search([])).length, 1);
        await rejects(act(U.other_ops, t.id, 'confirm', {sn_driver: P.sn_drv}), 'NOT_FOUND');
        await rejects(model(U.other_ops).detail(t.id), 'NOT_FOUND');
    });

    it('should forbid XECA ops from doing a 3PL step (role check)', async () => {
        await rejects(act(U.xeca_ops, t.id, 'confirm', {sn_driver: P.sn_drv}), 'FORBIDDEN_ROLE');
    });

    it('should refuse assigning a XECA driver as the Sao Nghệ driver (b3)', async () => {
        await rejects(act(U.sn_ops, t.id, 'confirm', {sn_driver: P.hn_drv}), 'VALIDATION');
        const list = (await model(U.sn_ops).drivers('3pl')).map(d => d.id);
        assert.ok(list.includes(P.sn_drv) && !list.includes(P.hn_drv), 'danh sách chọn chỉ có Tài xế Sao Nghệ');
    });

    it('should let Sao Nghệ confirm and assign its driver (b3)', async () => {
        const r = await act(U.sn_ops, t.id, 'confirm', {sn_driver: P.sn_drv});
        assert.equal(r.status, S.CONFIRMED);
        assert.equal((await model(U.sn).search([])).length, 1, 'tài xế SN thấy việc sau khi được gán');
    });

    it('should let the assigned Sao Nghệ driver schedule pickup (b4) but not another driver', async () => {
        await rejects(act(U.sn2, t.id, 'schedule', {pickup_time: pickupAt.toISOString()}), 'NOT_FOUND');
        const r = await act(U.sn, t.id, 'schedule', {pickup_time: pickupAt.toISOString()});
        assert.equal(r.status, S.SCHEDULED);
    });

    it('should list only the driver own jobs with driver actions (app tài xế)', async () => {
        const mine = await model(U.sn).my_jobs('active');
        assert.equal(mine.length, 1);
        assert.deepEqual(mine[0].my_roles, ['drv_sn']);
        assert.deepEqual(mine[0].actions, [], 'đã chốt lịch (b4) — đang chờ XECA phân công');
        assert.equal((await model(U.sn2).my_jobs('active')).length, 0, 'tài xế khác không thấy');
        assert.equal((await model(U.hn).my_jobs('active')).length, 0, 'tài xế XECA chưa được gán');
        const me = await model(U.sn).me();
        assert.equal(me.is_driver, true);
        assert.deepEqual(me.driver_types, ['3pl']);
        assert.equal(me.party_id, P.sn_drv);
        const det = await model(U.sn).detail(t.id);
        assert.deepEqual(det.driver_actions, []);
        assert.equal((await model(U.sn).my_jobs('done')).length, 0);
    });

    it('should let XECA ops assign a XECA driver (b5) and the driver accept (b6)', async () => {
        const arrive = new Date(pickupAt.getTime() - 60 * 60 * 1000);
        await rejects(act(U.xeca_ops, t.id, 'assign_hn', {hn_driver: P.hn_drv, hn_arrive_time: pickupAt.toISOString()}), 'VALIDATION');
        await rejects(act(U.xeca_ops, t.id, 'assign_hn', {hn_driver: P.sn_drv, hn_arrive_time: arrive.toISOString()}), 'VALIDATION');
        assert.deepEqual((await model(U.xeca_ops).drivers('xeca')).map(d => d.id), [P.hn_drv]);
        assert.equal((await act(U.xeca_ops, t.id, 'assign_hn', {hn_driver: P.hn_drv, hn_arrive_time: arrive.toISOString()})).status, S.HN_ASSIGNED);
        // Hồi quy KV1-261015-00025: tài xế đối tác của đơn có thêm quyền tài xế XECA vẫn không nhận việc thay tài xế XECA được giao.
        const dual = user('sn_drv', P.sn_drv, grantsOf('XECA - Tài xế đối tác').concat(grantsOf('XECA - Tài xế XECA')));
        await rejects(act(dual, t.id, 'accept_hn'), 'FORBIDDEN_ROLE');
        assert.equal((await act(U.hn, t.id, 'accept_hn')).status, S.HN_ACCEPTED);
    });

    it('should record pick-up at BTCOM warehouse with keeper confirmation and lock source edits (b7)', async () => {
        await rejects(act(U.hn, t.id, 'pick_up', {lines: [{request_line: t.lines[0].id, qty: 40}]}), 'VALIDATION');
        const r = await act(U.hn, t.id, 'pick_up', {
            lines: [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9, reason: 'Kho tổng thiếu 1 thùng'}],
            photos: [{url: '/attachments/it/load.jpg', kind: 'goods'}], confirm_method: 'pin', confirm_by: 'Thủ kho Hà',
        }, {lat: 21.0, lng: 105.8, client_time: new Date().toISOString(), op_id: 'op-pickup-0001'});
        assert.equal(r.status, S.PICKED_UP);
        await rejects(model(U.src).ingest(env('transport_request.cancelled', {source_id: 'VD-1001'})), 'LOCKED');
    });

    // Sự cố TRF.2610.0004: Lilog xuất 1/2 dòng ở b7 nhưng tài xế vẫn đi tới b12 (SPEC §3.1 — chặn sau b7).
    it('should block b8–b12 with WAITING_SOURCE until Lilog accepted picked_up', async () => {
        await rejects(act(U.hn, t.id, 'request_handover', {reason: 'Chưa cấu hình toạ độ bến', handover_code: '042917'}), 'WAITING_SOURCE');
        const rows = await q('SELECT id, event_type FROM kv_outbox WHERE request = $1 ORDER BY seq', [t.id]);
        assert.deepEqual(rows.map(r => r.event_type), ['transport_request.accepted', 'transport_request.picked_up']);
        const provider = new LilogProvider({mode: 'log', logger: db.app.logger});
        await assert.rejects(outbox.send(db, rows[0].id), e => e.code === 'PROVIDER_NOT_CONFIGURED');
        await assert.rejects(outbox.send(db, rows[1].id, {provider}), /WAIT_PREVIOUS/);
        await rejects(act(U.hn, t.id, 'request_handover', {reason: 'Chưa cấu hình toạ độ bến', handover_code: '042917'}), 'WAITING_SOURCE');
        for (const r of rows) assert.equal((await outbox.send(db, r.id, {provider})).sent, true);
    });

    // URD 8.1: hai tài xế cùng ngoại tuyến tại bến — b9 của tài xế SN có thể lên server trước b8 (SPEC §6.3).
    it('should answer WAITING_COUNTERPART when b9 arrives before b8 is synced', async () => {
        await rejects(act(U.sn, t.id, 'receive_handover',
            {lines: [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9}], handover_code: '042917'}), 'WAITING_COUNTERPART');
        await rejects(act(U.sn, t.id, 'start_transit'), 'INVALID_TRANSITION');
    });

    it('should issue a handover code visible to the XECA driver only (b8), keeping the device-generated code', async () => {
        const r = await act(U.hn, t.id, 'request_handover', {reason: 'Chưa cấu hình toạ độ bến', handover_code: '042917'},
            {client_time: new Date(Date.now() - 20 * 60 * 1000).toISOString(), op_id: 'op-handover-offline-1'});
        assert.equal(r.status, S.AWAITING_HANDOVER);
        const forHn = await model(U.hn).detail(t.id);
        const forSn = await model(U.sn).detail(t.id);
        assert.equal(forHn.request.meta.handover.code, '042917');
        const b8 = forHn.checkpoints.find(c => c.step === 8);
        assert.equal(b8.late_sync, true, 'thao tác ngoại tuyến đồng bộ muộn được gắn cờ');
        assert.equal(forSn.request.meta.handover.code, undefined);
        assert.deepEqual(forSn.actions.sort(), ['receive_handover', 'refuse_handover']);
        t.code = forHn.request.meta.handover.code;
        t.version = forHn.request.version;
    });

    it('should cap b9 quantities at b7, check the code and reject stale versions (b9)', async () => {
        const lines = [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9, reason: 'Theo b7'}];
        await rejects(act(U.sn, t.id, 'receive_handover', {lines: [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 10}]}), 'VALIDATION');
        await rejects(act(U.sn, t.id, 'receive_handover', {lines: lines.map(l => ({request_line: l.request_line, qty: l.qty})), handover_code: '000000'}), 'VALIDATION');
        await rejects(act(U.sn, t.id, 'receive_handover', {lines: lines.map(l => ({request_line: l.request_line, qty: l.qty}))}, {expected_version: t.version - 1}), 'VERSION_CONFLICT');
        const ok = [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9}];
        const r = await act(U.sn, t.id, 'receive_handover', {lines: ok, handover_code: t.code, vehicle_plate: '37B-012.34'},
            {expected_version: t.version});
        assert.equal(r.status, S.HANDED_OVER);
        // Tờ khai gửi hàng hóa sinh tại b9 theo số thực nhận (SPEC §6.4)
        const printed = await model(U.sn_ops)._read_for_print([['id', '=', t.id]]);
        assert.equal(printed[0].vehicle_plate, '37B-012.34');
        assert.deepEqual(printed[0].lines.map(l => l.qty), [40, 9]);
        assert.match(printed[0].no, /^TK-KV1-/);
    });

    it('should be idempotent on op_id for offline replays (b10)', async () => {
        const ctx = {op_id: 'op-transit-0001', client_time: new Date(Date.now() - 10 * 60 * 1000).toISOString()};
        const a = await act(U.sn, t.id, 'start_transit', {}, ctx);
        const b = await act(U.sn, t.id, 'start_transit', {}, ctx);
        assert.equal(a.status, S.IN_TRANSIT);
        assert.equal(b.duplicate, true);
        assert.equal(b.checkpoint_id, a.checkpoint_id);
        const cp = (await q('SELECT late_sync FROM kv_checkpoint WHERE id = $1', [a.checkpoint_id]))[0];
        assert.equal(cp.late_sync, true, 'thao tác gửi trễ 10 phút phải gắn cờ đồng bộ trễ');
    });

    it('should request stock-in and record lots at the warehouse, closing the request (b11–b13)', async () => {
        assert.equal((await act(U.sn, t.id, 'request_stock_in', {reason: 'Chưa cấu hình toạ độ kho'})).status, S.AWAITING_STOCK_IN);
        await rejects(act(U.sn_ops, t.id, 'stock_in', {lines: [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9}]}), 'VALIDATION');
        const r = await act(U.sn_ops, t.id, 'stock_in', {
            lines: [
                {request_line: t.lines[0].id, qty: 39, reason: 'Rách 1 bao', lot: 'G2610', expired_date: '2027-10-01'},
                {request_line: t.lines[1].id, qty: 9, lot: 'D2609', expired_date: '2027-03-01'},
            ],
            photos: [{url: '/attachments/it/torn.jpg', kind: 'damage'}],
        });
        assert.equal(r.status, S.CLOSED);
        const steps = (await q('SELECT step FROM kv_checkpoint WHERE request = $1 ORDER BY server_time, step', [t.id])).map(c => c.step);
        assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    });

    it('should queue ordered outbound events to Lilog BTCOM with per-line data', async () => {
        const rows = await q('SELECT id, event_type, seq, payload FROM kv_outbox WHERE request = $1 ORDER BY seq', [t.id]);
        assert.deepEqual(rows.map(r => r.event_type), [
            'transport_request.accepted', 'transport_request.picked_up', 'transport_request.handed_over', 'transport_request.stocked_in']);
        const stocked = rows[3].payload.payload;
        assert.equal(stocked.step, 12);
        assert.deepEqual(rows.map(r => r.payload.payload.seq), [1, 2, 3, 4], 'payload mang seq khớp thứ tự outbox');
        assert.deepEqual(stocked.lines.map(l => [l.source_line_id, l.qty, l.lot]), [['1', 39, 'G2610'], ['2', 9, 'D2609']]);
        const provider = new LilogProvider({mode: 'log', logger: db.app.logger});
        // accepted + picked_up đã gửi ở bước chặn sau b7; gửi nốt handed_over, stocked_in
        for (const r of rows.slice(2)) assert.equal((await outbox.send(db, r.id, {provider})).sent, true);
        assert.equal((await q("SELECT count(*)::int n FROM kv_outbox WHERE request = $1 AND status = 'sent'", [t.id]))[0].n, 4);
    });

    it('should never allow direct writes to kv.request', async () => {
        await assert.rejects(model(U.xeca_ops).write({id: t.id, status: S.CANCELLED}), /không ghi trực tiếp/);
    });
});

describe('Chặng 2 — Kho Sao Nghệ → bưu điện huyện (b14–b20)', () => {
    const t = {};

    it('should require BTCOM-selected lots on leg-2 lines (b14)', async () => {
        const payload = {source_id: 'VD-2001', leg: 2, owner_code: 'BTCOM', requested_date: ymd(new Date()),
            pickup: {name: 'Kho Sao Nghệ'}, drop_point: {name: 'Bưu điện Nghi Lộc'}, hub: HUB,
            lines: [{source_line_id: 11, product_code: 'GAO25', product_name: 'Gạo 25kg', qty: 20, weight: 500}]};
        await rejects(model(U.src).ingest(env('transport_request.created', payload)), 'VALIDATION');
        payload.lines[0].lot = 'G2610';
        payload.lines[0].expired_date = '2027-10-01';
        const r = await model(U.src).ingest(env('transport_request.created', payload));
        assert.equal(r.status, S.WAITING_CONFIRM);
        t.id = r.request_id;
        t.lines = await q('SELECT * FROM kv_request_line WHERE request = $1', [t.id]);
    });

    it('should confirm, propose a lot change without changing status (b15)', async () => {
        await rejects(act(U.sn_ops, t.id, 'confirm', {}, {op_id: 'op-transit-0001'}), 'OP_ID_REUSED');
        assert.equal((await act(U.sn_ops, t.id, 'confirm')).status, S.CONFIRMED);
        const r = await act(U.sn_ops, t.id, 'propose_lot_change',
            {lines: [{request_line: t.lines[0].id, reason: 'Lô G2610 móp', suggested_lot: 'G2611'}], photos: [{url: '/x.jpg'}]});
        assert.equal(r.status, S.CONFIRMED);
        const ev = await q("SELECT payload FROM kv_outbox WHERE request = $1 AND event_type = 'lot_change.proposed'", [t.id]);
        assert.equal(ev[0].payload.payload.lines[0].lot, 'G2611');
    });

    it('should enforce trip capacity when grouping into a trip (b16)', async () => {
        const Trip = db.getModel('kv.trip', {user: U.sn_ops});
        await rejects(Trip.write({delivery_date: ymd(new Date()), driver: P.hn_drv, capacity_kg: 100}), 'VALIDATION');
        const small = await Trip.write({delivery_date: ymd(new Date()), driver: P.sn_drv, capacity_kg: 100});
        await rejects(act(U.sn_ops, t.id, 'assign_trip', {trip: small.id}), 'VALIDATION');
        const big = await Trip.write({delivery_date: ymd(new Date()), driver: P.sn_drv, capacity_kg: 1500});
        assert.equal((await act(U.sn_ops, t.id, 'assign_trip', {trip: big.id})).status, S.ASSIGNED);
        assert.equal((await db.getModel('kv.trip', {user: U.sn2}).search([])).length, 0, 'tài xế khác không thấy chuyến');
    });

    it('should require printing before ship and only the trip driver can ship (b17)', async () => {
        const lines = [{request_line: t.lines[0].id, qty: 20}];
        await rejects(act(U.sn, t.id, 'ship', {lines}), 'VALIDATION');
        await act(U.sn_ops, t.id, 'mark_printed');
        await rejects(act(U.sn2, t.id, 'ship', {lines}), 'NOT_FOUND');
        assert.equal((await act(U.sn, t.id, 'ship', {lines})).status, S.SHIPPED);
        await rejects(model(U.src).ingest(env('transport_request.updated', {source_id: 'VD-2001', requested_date: ymd(new Date())})), 'LOCKED');
    });

    it('should deliver, complete with photos and archive (b18–b20)', async () => {
        await rejects(act(U.sn, t.id, 'deliver', {lines: [{request_line: t.lines[0].id, qty: 20}]}, {lat: 18.8, lng: 105.6}), 'VALIDATION');
        assert.equal((await act(U.sn, t.id, 'deliver',
            {lines: [{request_line: t.lines[0].id, qty: 18, reason: 'VNPOST nhận thiếu 2'}], confirm_by: 'Chị Lan - BĐ Nghi Lộc'},
            {lat: 18.8, lng: 105.6})).status, S.DELIVERED);
        await rejects(act(U.sn, t.id, 'complete', {photos: [{url: '/a.jpg', kind: 'goods'}]}), 'VALIDATION');
        assert.equal((await act(U.sn, t.id, 'complete',
            {photos: [{url: '/a.jpg', kind: 'goods'}, {url: '/b.jpg', kind: 'receipt'}]})).status, S.COMPLETED);
        assert.equal((await act(U.sn_ops, t.id, 'archive')).status, S.ARCHIVED);
    });

    it('should cancel from source before lock and reopen rejected requests on update', async () => {
        const base = {leg: 2, owner_code: 'BTCOM', requested_date: ymd(new Date()), pickup: {name: 'Kho SN'}, drop_point: {name: 'BĐ'}, hub: HUB,
            lines: [{source_line_id: 21, product_code: 'X', product_name: 'X', qty: 1, weight: 1, lot: 'L'}]};
        const a = await model(U.src).ingest(env('transport_request.created', Object.assign({source_id: 'VD-3001'}, base)));
        await act(U.sn_ops, a.request_id, 'reject', {reason: 'Thiếu tồn'});
        const up = await model(U.src).ingest(env('transport_request.updated', {source_id: 'VD-3001', lines: base.lines}));
        assert.equal(up.status, S.WAITING_CONFIRM);
        const c = await model(U.src).ingest(env('transport_request.cancelled', {source_id: 'VD-3001', reason: 'BTCOM huỷ'}));
        assert.equal(c.status, S.CANCELLED);
    });
});

// SPEC §2c: hai đối tác cùng chạy hàng BTCOM — người của hub nào chỉ thấy / thao tác yêu cầu, chuyến của hub đó.
describe('Cách ly theo kho trung chuyển — Sao Nghệ / Văn Minh (SPEC §2c)', () => {
    const HUB_VM = {code: 'IT_HUB_VM', name: 'Kho Văn Minh', partner: 'Văn Minh', address: 'Vinh, Nghệ An'};
    const v = {};
    const leg1 = (sourceId, hub) => env('transport_request.created', {
        source_id: sourceId, leg: 1, owner_code: 'BTCOM', requested_date: ymd(new Date(Date.now() + 86400000)),
        pickup: {name: 'Kho tổng BTCOM'}, drop_point: {name: hub.name}, hub,
        lines: [{source_line_id: 91, product_code: 'X', product_name: 'X', qty: 1, weight: 1}]});
    const ids = rows => rows.map(r => r.id);

    it('setup: một yêu cầu mỗi hub; vận hành + tài xế gán theo hub', async () => {
        v.sn = (await model(U.src).ingest(leg1('VD-9001', HUB))).request_id;
        v.vm = (await model(U.src).ingest(leg1('VD-9002', HUB_VM))).request_id;
        const hubs = await q('SELECT id, code FROM kv_hub WHERE code = ANY($1)', [[HUB.code, HUB_VM.code]]);
        v.hubSN = hubs.find(h => h.code === HUB.code).id;
        v.hubVM = hubs.find(h => h.code === HUB_VM.code).id;
        for (const name of ['vm_ops', 'vm_drv']){
            P[name] = (await q('INSERT INTO res_party (name) VALUES ($1) RETURNING id', ['it_' + name]))[0].id;
        }
        await q('INSERT INTO tp_driver (id) VALUES ($1)', [P.vm_drv]);
        const role3pl = (await q("SELECT id FROM role WHERE name = 'IT Tài xế SN'"))[0].id;
        const acc = (await q(`INSERT INTO account (name, username, password, active, admin, is_external, party_id)
            VALUES ('it_vm_drv', 'it_vm_drv', 'x', true, false, false, $1) RETURNING id`, [P.vm_drv]))[0].id;
        await q('INSERT INTO account_role (role_id, user_id) VALUES ($1, $2)', [role3pl, acc]);
        const member = (hub, party) => q('INSERT INTO kv_hub_user (id, hub, party, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())',
            [crypto.randomUUID(), hub, party]);
        await member(v.hubSN, P.sn_ops);
        await member(v.hubSN, P.sn_drv);
        await member(v.hubVM, P.vm_ops);
        await member(v.hubVM, P.vm_drv);
        U.vm_ops = user('vm_ops', P.vm_ops, grantsOf('XECA - Vận hành đối tác'));
    });

    it('should NOT return Văn Minh requests to Sao Nghệ ops and vice versa (same owner BTCOM)', async () => {
        const sn = ids(await model(U.sn_ops).search([['kv_request.id', 'IN', [v.sn, v.vm]]]));
        const vm = ids(await model(U.vm_ops).search([['kv_request.id', 'IN', [v.sn, v.vm]]]));
        assert.deepEqual(sn, [v.sn]);
        assert.deepEqual(vm, [v.vm], 'vận hành Văn Minh không gán chủ hàng vẫn thấy yêu cầu của hub mình');
    });

    it('should answer NOT_FOUND when one partner reads or acts on the other partner\'s request', async () => {
        await rejects(model(U.sn_ops).detail(v.vm), 'NOT_FOUND');
        await rejects(act(U.sn_ops, v.vm, 'confirm', {sn_driver: P.sn_drv}), 'NOT_FOUND');
        await rejects(act(U.vm_ops, v.sn, 'reject', {reason: 'thử'}), 'NOT_FOUND');
    });

    it('should keep the hub boundary even with kv_view_all', async () => {
        const wide = user('sn_ops', P.sn_ops, grantsOf('XECA - Vận hành đối tác').concat(['kv_view_all']));
        assert.deepEqual(ids(await model(wide).search([['kv_request.id', 'IN', [v.sn, v.vm]]])), [v.sn]);
    });

    it('should keep users without hub (XECA ops) seeing both partners', async () => {
        assert.deepEqual(ids(await model(U.xeca_ops).search([['kv_request.id', 'IN', [v.sn, v.vm]]])).sort(), [v.sn, v.vm].sort());
    });

    it('should list and accept only partner drivers of the request hub', async () => {
        const forVM = (await model(U.vm_ops).drivers('3pl', v.hubVM)).map(d => d.id);
        assert.ok(forVM.includes(P.vm_drv));
        assert.ok(!forVM.includes(P.sn_drv), 'không có tài xế Sao Nghệ');
        assert.ok(!forVM.includes(P.sn_drv2), 'hub đã gán tài xế thì tài xế chưa thuộc hub nào không được chọn');
        await rejects(act(U.vm_ops, v.vm, 'confirm', {sn_driver: P.sn_drv}), 'VALIDATION');
        await rejects(act(U.vm_ops, v.vm, 'confirm', {sn_driver: P.sn_drv2}), 'VALIDATION');
        // Vận hành đối tác không thấy tài xế XECA, tài xế hub khác, hay danh sách tất cả.
        assert.deepEqual(await model(U.vm_ops).drivers('xeca'), []);
        assert.deepEqual(await model(U.vm_ops).drivers(), []);
        assert.deepEqual(await model(U.vm_ops).drivers('3pl', v.hubSN), []);
        assert.deepEqual((await model(U.vm_ops).drivers('3pl')).map(d => d.id), [P.vm_drv], 'một hub thì tự lấy hub của mình');
        assert.ok((await model(U.xeca_ops).drivers('xeca')).length > 0, 'vận hành XECA vẫn thấy tài xế XECA');
        // Người của đối tác có thêm role tài xế XECA (vd taixe.sn01 trên lab) vẫn không hiện / không chọn được ở b5.
        const roleXeca = (await q("SELECT id FROM role WHERE name = 'IT Tài xế XECA'"))[0].id;
        const vmAcc = (await q("SELECT id FROM account WHERE username = 'it_vm_drv'"))[0].id;
        await q('INSERT INTO account_role (role_id, user_id) VALUES ($1, $2)', [roleXeca, vmAcc]);
        const xecaList = (await model(U.xeca_ops).drivers('xeca')).map(d => d.id);
        assert.ok(xecaList.includes(P.hn_drv) && !xecaList.includes(P.vm_drv), 'b5 không có tài xế của đối tác');
        assert.equal(await require('../lib/drivers').driverHasType(db.pool, P.vm_drv, 'xeca'), false);
        await q('DELETE FROM account_role WHERE role_id = $1 AND user_id = $2', [roleXeca, vmAcc]);
        assert.equal((await act(U.vm_ops, v.vm, 'confirm', {sn_driver: P.vm_drv})).status, S.CONFIRMED);
        const d = await model(U.vm_ops).detail(v.vm);
        assert.equal(d.driver_names[P.vm_drv], 'it_vm_drv', 'tên tài xế đang gán trả kèm chi tiết');
    });

    it('should isolate trips by hub and refuse cross-hub trip drivers', async () => {
        const Trip = u => db.getModel('kv.trip', {user: u});
        await rejects(Trip(U.vm_ops).write({delivery_date: ymd(new Date()), driver: P.sn_drv}), 'VALIDATION');
        await assert.rejects(Trip(U.vm_ops).write({delivery_date: ymd(new Date())}),
            e => e.code === 'VALIDATION' && /Chọn tài xế cho chuyến/.test(e.details.join(' ')), 'thiếu tài xế báo rõ, không phải lỗi DB');
        const t = await Trip(U.vm_ops).write({delivery_date: ymd(new Date()), driver: P.vm_drv});
        assert.match(t.code, /^KVT-/, 'kết quả tạo chuyến có mã để màn chi tiết báo lại');
        const row = (await q('SELECT hub FROM kv_trip WHERE id = $1', [t.id]))[0];
        assert.equal(row.hub, v.hubVM, 'gán một hub thì chuyến tự nhận hub đó');
        assert.ok(!ids(await Trip(U.sn_ops).search([])).includes(t.id), 'Sao Nghệ không thấy chuyến của Văn Minh');
        assert.ok(ids(await Trip(U.vm_ops).search([])).includes(t.id));
        await rejects(Trip(U.sn_ops).close(t.id), 'INVALID_TRANSITION');
        await rejects(Trip(U.sn_ops).write({id: t.id, note: 'x'}), 'NOT_FOUND');
        await rejects(Trip(U.vm_ops).write({delivery_date: ymd(new Date()), driver: P.vm_drv, hub: v.hubSN}), 'VALIDATION');
    });

    // SPEC §6.5 / URD b2: đơn mới tự về hệ thống phải báo vận hành của đúng đối tác (chuông thông báo trên web).
    it('should notify only the partner ops of the request hub on a new request (b2)', async () => {
        const {notifyOne} = require('../lib/notifier');
        const roleOps = (await q("INSERT INTO role (name, granted) VALUES ('IT Vận hành đối tác', $1) RETURNING id",
            [grantsOf('XECA - Vận hành đối tác').join(',')]))[0].id;
        const acc = {};
        for (const name of ['sn_ops', 'vm_ops']){
            acc[name] = (await q(`INSERT INTO account (name, username, password, active, admin, is_external, party_id)
                VALUES ($1, $1, 'x', true, false, false, $2) RETURNING id`, ['it_' + name, P[name]]))[0].id;
            await q('INSERT INTO account_role (role_id, user_id) VALUES ($1, $2)', [roleOps, acc[name]]);
        }
        const fresh = (await model(U.src).ingest(leg1('VD-9003', HUB))).request_id;
        const n = {request_id: fresh, step: 2, action: 'ingest'};
        const out = await notifyOne(db, 'system', n);
        assert.ok(out.sent >= 1);
        const got = await q("SELECT receiver, message, target_url FROM sys_notification WHERE meta->>'request_id' = $1", [fresh]);
        const receivers = got.map(r => r.receiver);
        assert.ok(receivers.includes(acc.sn_ops), 'vận hành Sao Nghệ nhận thông báo');
        assert.ok(!receivers.includes(acc.vm_ops), 'vận hành Văn Minh KHÔNG nhận thông báo đơn của Sao Nghệ');
        const mine = got.find(r => r.receiver === acc.sn_ops);
        assert.match(mine.message, /Cần: Xác nhận \/ Từ chối/);
        assert.equal(mine.target_url, `/admin/xeca-khovan/request?id=${fresh}`);
        assert.deepEqual(await notifyOne(db, 'system', n), {skipped: 'duplicate'}, 'job chạy lại không gửi trùng');
        await q("DELETE FROM sys_notification WHERE meta->>'request_id' = $1", [fresh]);
        await q('DELETE FROM account_role WHERE role_id = $1', [roleOps]);
        await q('DELETE FROM account WHERE id = ANY($1::int[])', [Object.values(acc)]);
        await q('DELETE FROM role WHERE id = $1', [roleOps]);
    });
});

