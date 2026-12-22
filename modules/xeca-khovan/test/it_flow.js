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

const MODELS = ['kv.trip', 'kv.request', 'kv.request.line', 'kv.checkpoint', 'kv.checkpoint.line', 'kv.outbox', 'kv.inbox',
    'kv.document', 'kv.document.print', 'kv.tariff', 'kv.charge', 'kv.statement'];
const tokhaiApi = require('../lib/tokhai-api');
const billing = require('../lib/billing');
const worker = require('../worker');
// Không chạy tiến trình in Aspose trong test luồng: tệp giả (test_tokhai kiểm phần in thật).
const fakeRender = async () => ({buffer: Buffer.from('%PDF-it'), sha256: 'f'.repeat(64)});
let db;
const U = {};
const P = {};
const OWNER = {};
// Kho trung chuyển của đối tác (ADR XK-0006) — payload tạo yêu cầu bắt buộc có hub.
const HUB = {code: 'IT_HUB_SN', name: 'Kho Nghi Lộc', partner: 'Sao Nghệ', address: 'Nghi Lộc, Nghệ An'};

const {DEFAULT_ROLES} = require('../lib/roles');
const grantsOf = name => DEFAULT_ROLES.find(r => r.name === name).grants;

/** Quyền bước đọc bitset quyền của tài khoản (T5) — giả lập: permissionKey là chính id quyền. */
function user(name, party, perms, extra = {}){
    return Object.assign({username: name, party_id: party, admin: false, perms, permissions: {get: k => perms.includes(k)}}, extra);
}
function model(u){
    return db.getModel('kv.request', {user: u});
}
async function act(u, id, action, input = {}, ctx = {}){
    return model(u).act(id, action, input, ctx);
}
async function rejects(promise, code){
    await assert.rejects(promise, e => {
        if (process.env.IT_DEBUG && (e.code || e.message) !== code) console.error('DEBUG', e.code, e.details);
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
        auth: {user_can: (u, p) => !!u && (u.admin || (u.perms || []).includes(typeof p === 'object' ? p.id : p)),
            permissionKey: new Proxy({}, {get: (_, k) => k})},
        getContext: () => ({}),
    };
    db = new DB(app);
    db.connect({pg: config.database.pg});
    for (const m of MODELS) db.register(m, require(path.join(__dirname, '..', 'models', m)));

    await db.pool.query(`TRUNCATE kv_hub_user, kv_inbox, kv_outbox, kv_checkpoint_line, kv_checkpoint, kv_request_line, kv_request, kv_trip,
        kv_document_print, kv_document_file, kv_document, kv_charge, kv_alert, kv_statement_feedback, kv_statement, kv_tariff CASCADE`);
    await db.pool.query("DELETE FROM res_setting WHERE id = 'xeca-khovan.app.min_version'");
    // YCBS-03 Gói H phương án A: bộ kiểm thử giả định gửi sự kiện tài xế đang TẮT (mặc định); DB thử có thể đang bật cho bộ giả lập.
    await db.pool.query("DELETE FROM res_setting WHERE id IN ('xeca-khovan.lilog.driver_events', 'xeca-khovan.lilog.pickup_shortage_events', 'xeca-khovan.packs.enabled')");
    await billing.ensureDefaultTariffs(db.pool);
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

describe('Chặng 1 — Kho tổng BTCOM → bến → Kho Sao Nghệ (b1–b13, YCBS-01)', () => {
    const t = {};
    const pickupAt = new Date(Date.now() + 6 * 3600 * 1000);
    const created = extra => env('transport_request.created', Object.assign({
        source_id: 'VD-1001', source_code: 'VD1001', inventory_id: 501, inventory_code: 'TRF501', leg: 1,
        owner_code: 'BTCOM', requested_date: ymd(pickupAt), group_code: 'NHOM-01',
        pickup: {name: 'Kho tổng BTCOM', address: 'Hà Nội'}, drop_point: {name: 'Kho Sao Nghệ', address: 'Nghi Lộc'}, hub: HUB,
        lines: [
            {source_line_id: 1, product_code: 'GAO25', product_name: 'Gạo 25kg', unit: 'Bao', qty: 40, unit_weight: 25},
            {source_line_id: 2, product_code: 'DAU1L', product_name: 'Dầu ăn 1L', unit: 'Thùng', qty: 10, unit_weight: 12},
        ],
    }, extra));
    const shipped = (reportNo, lines) => env('transport_request.stock_shipped', {source_id: 'VD-1001', inventory_code: 'TRF501',
        report_no: reportNo, shipped_at: new Date().toISOString(), lines});
    const PHOTOS = [{url: '/attachments/it/goods.jpg', kind: 'goods'}, {url: '/attachments/it/tokhai.jpg', kind: 'tokhai'}];

    it('should reject lines without product weight, naming the codes (YC1-02)', async () => {
        const e = created({source_id: 'VD-0KG', lines: [{source_line_id: 1, product_code: 'NOKG', product_name: 'X', qty: 1, unit_weight: 0}]});
        await assert.rejects(model(U.src).ingest(e), err => err.code === 'VALIDATION' && /NOKG/.test(err.details.join(' ')));
    });

    it('should accept but warn above 1.500 kg per KV1 (YC1-02)', async () => {
        const e = created({source_id: 'VD-HEAVY', group_code: 'NHOM-HEAVY', lines: [{source_line_id: 1, product_code: 'GAO25', product_name: 'Gạo', qty: 64, unit_weight: 25}]});
        const r = await model(U.src).ingest(e);
        assert.match(r.warnings[0], /1600 kg vượt 1500 kg/);
        await model(U.src).ingest(env('transport_request.cancelled', {source_id: 'VD-HEAVY'}));
    });

    it('should ingest a transport request idempotently (b1–b2) with weight = qty × kg/unit and the group code', async () => {
        const e = created();
        const noHub = JSON.parse(JSON.stringify(e));
        delete noHub.payload.hub;
        noHub.event_id = crypto.randomUUID();
        await rejects(model(U.src).ingest(noHub), 'VALIDATION');
        const r = await model(U.src).ingest(e);
        assert.equal(r.status, S.WAITING_CONFIRM);
        assert.match(r.code, /^KV1-\d{6}-\d{5}$/);
        t.id = r.request_id;
        const row = (await q('SELECT h.code, h.partner, h.id AS hub, r.group_code, r.total_weight FROM kv_request r JOIN kv_hub h ON h.id = r.hub WHERE r.id = $1', [t.id]))[0];
        assert.deepEqual([row.code, row.partner, row.group_code, Number(row.total_weight)], ['IT_HUB_SN', 'Sao Nghệ', 'NHOM-01', 1120]);
        t.hub = row.hub;
        // Thông tin bắt buộc trên tờ khai (Điều 68): người gửi (setting), người nhận / đơn vị vận tải (kho trung chuyển).
        for (const [k, v] of Object.entries({name: 'Công ty BTCOM', address: 'Hà Nội', id_no: '0101234567', phone: '0241234567'})){
            await q(`INSERT INTO res_setting (id, name, description, module, category, datatype, _value, created_at, updated_at)
                     VALUES ($1, $1, '', 'xeca-khovan', 'xeca-khovan', 'string', $2, NOW(), NOW())
                     ON CONFLICT (id) DO UPDATE SET _value = $2`, [`xeca-khovan.tokhai.sender.${k}`, v]);
        }
        await q(`UPDATE kv_hub SET receiver_name = 'Công ty Sao Nghệ', receiver_address = 'Nghi Lộc', receiver_id_no = '2901234567',
                 receiver_phone = '0912000000', carrier_name = 'Nhà xe Sao Nghệ' WHERE id = $1`, [t.hub]);
        // Vận hành và tài xế Sao Nghệ thuộc kho trung chuyển (D06: chỉ người của đối tác làm bước của đối tác).
        for (const party of [P.sn_ops, P.sn_drv]){
            await q('INSERT INTO kv_hub_user (id, hub, party, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW()) ON CONFLICT DO NOTHING',
                [crypto.randomUUID(), t.hub, party]);
        }
        const again = await model(U.src).ingest(e);
        assert.equal(again.duplicate, true);
        assert.equal(again.request_id, t.id);
        const cps = await q('SELECT step FROM kv_checkpoint WHERE request = $1 ORDER BY step', [t.id]);
        assert.deepEqual(cps.map(c => c.step), [1, 2]);
        assert.deepEqual((await model(U.xeca_ops).search([['kv_request.group_code', '=', 'NHOM-01']])).map(x => x.id), [t.id]);
    });

    it('should NOT return BTCOM requests to ops of another owner, nor to unassigned drivers', async () => {
        assert.equal((await model(U.other_ops).search([['kv_request.id', '=', t.id]])).length, 0);
        assert.equal((await model(U.hn).search([])).length, 0);
        assert.equal((await model(U.sn_ops).search([['kv_request.id', '=', t.id]])).length, 1);
        assert.equal((await model(U.xeca_ops).search([['kv_request.id', '=', t.id]])).length, 1);
        await rejects(act(U.other_ops, t.id, 'confirm', {sn_driver: P.sn_drv}), 'NOT_FOUND');
        await rejects(model(U.other_ops).detail(t.id), 'NOT_FOUND');
    });

    it('should forbid XECA ops and an admin from doing a partner step (D06, T5)', async () => {
        await rejects(act(U.xeca_ops, t.id, 'confirm', {sn_driver: P.sn_drv}), 'FORBIDDEN_ROLE');
        const admin = user('admin', null, [], {admin: true});
        await rejects(act(admin, t.id, 'confirm', {sn_driver: P.sn_drv}), 'FORBIDDEN_ROLE');
        // Có quyền b3 nhưng không thuộc kho trung chuyển: vẫn bị từ chối.
        const outsider = user('xeca_ops', P.xeca_ops, grantsOf('XECA - Vận hành XECA').concat(['kv_b03_confirm']));
        await rejects(act(outsider, t.id, 'confirm', {sn_driver: P.sn_drv}), 'FORBIDDEN_ROLE');
    });

    it('should refuse assigning a XECA driver as the Sao Nghệ driver (b3)', async () => {
        await rejects(act(U.sn_ops, t.id, 'confirm', {sn_driver: P.hn_drv}), 'VALIDATION');
        const list = (await model(U.sn_ops).drivers('3pl')).map(d => d.id);
        assert.ok(list.includes(P.sn_drv) && !list.includes(P.hn_drv), 'danh sách chọn chỉ có Tài xế Sao Nghệ');
    });

    it('should let Sao Nghệ confirm and assign its driver (b3)', async () => {
        const r = await act(U.sn_ops, t.id, 'confirm', {sn_driver: P.sn_drv});
        assert.equal(r.status, S.CONFIRMED);
        assert.equal((await model(U.sn).search([['kv_request.id', '=', t.id]])).length, 1, 'tài xế SN thấy việc sau khi được gán');
    });

    it('should let the assigned Sao Nghệ driver schedule pickup with the bus trip (b4) but not another driver', async () => {
        await rejects(act(U.sn2, t.id, 'schedule', {pickup_time: pickupAt.toISOString()}), 'NOT_FOUND');
        const r = await act(U.sn, t.id, 'schedule', {pickup_time: pickupAt.toISOString(), bus_trip: 'Nhà xe Sao Nghệ 13:30'});
        assert.equal(r.status, S.SCHEDULED);
        assert.equal((await q('SELECT bus_trip FROM kv_request WHERE id = $1', [t.id]))[0].bus_trip, 'Nhà xe Sao Nghệ 13:30');
    });

    it('should list only the driver own jobs with driver actions (app tài xế)', async () => {
        const mine = await model(U.sn).my_jobs('active');
        assert.equal(mine.length, 1);
        assert.deepEqual(mine[0].my_roles, ['drv_sn']);
        assert.deepEqual(mine[0].actions, [], 'đã chốt lịch (b4) — đang chờ XECA phân công');
        assert.equal(mine[0].status_text, 'Đã có lịch nhận');
        assert.equal((await model(U.sn2).my_jobs('active')).length, 0, 'tài xế khác không thấy');
        const me = await model(U.sn).me();
        assert.equal(me.is_driver, true);
        assert.deepEqual(me.driver_types, ['3pl']);
        assert.equal(me.min_app_version, null);
    });

    it('should let XECA ops assign a XECA driver (b5); the driver accepts only once the station receiver is set (b6)', async () => {
        const arrive = new Date(pickupAt.getTime() - 60 * 60 * 1000);
        await rejects(act(U.xeca_ops, t.id, 'assign_hn', {hn_driver: P.sn_drv, hn_arrive_time: arrive.toISOString()}), 'VALIDATION');
        assert.equal((await act(U.xeca_ops, t.id, 'assign_hn', {hn_driver: P.hn_drv, hn_arrive_time: arrive.toISOString()})).status, S.HN_ASSIGNED);
        // Hồi quy KV1-261015-00025: tài xế đối tác có thêm quyền tài xế XECA vẫn không nhận việc thay tài xế XECA được giao.
        const dual = user('sn_drv', P.sn_drv, grantsOf('XECA - Tài xế đối tác').concat(grantsOf('XECA - Tài xế XECA')));
        await rejects(act(dual, t.id, 'accept_hn'), 'FORBIDDEN_ROLE');
        await rejects(act(U.hn, t.id, 'accept_hn'), 'VALIDATION');
        await act(U.sn_ops, t.id, 'set_receiver', {receiver: {name: 'Anh Tú', phone: '0912345678', note: 'Cổng sau bến'}});
        assert.equal((await act(U.hn, t.id, 'accept_hn')).status, S.HN_ACCEPTED);
        const det = await model(U.hn).detail(t.id);
        assert.equal(det.counterpart.phone, '0912345678', 'tài xế XECA được giao thấy SĐT người nhận');
        assert.equal((await model(U.sn2).search([])).every(r => r.receiver_phone === undefined), true);
    });

    it('should not issue a tờ khai nor accept pick-up before Lilog reports the stock shipped (D08)', async () => {
        await rejects(tokhaiApi.issue(db, U.src, {source_id: 'VD-1001', printed_by: 'thukho.ha'}, {render: fakeRender}), 'WAITING_SOURCE');
        await rejects(act(U.hn, t.id, 'pick_up', {lines: [], photos: PHOTOS}), 'VALIDATION');
    });

    it('should replace order lines by lot lines from the shipped report, merging locations of the same lot (T2)', async () => {
        const r = await model(U.src).ingest(shipped(1, [
            {source_line_id: '1', lot: 'G2610', expired_date: '2027-10-01', qty: 25},
            {source_line_id: '1', lot: 'G2610', expired_date: '2027-10-01', qty: 15},
            {source_line_id: '2', lot: 'D2609', expired_date: '2027-03-01', qty: 10},
        ]));
        assert.equal(r.status, S.HN_ACCEPTED);
        t.lines = await q('SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order', [t.id]);
        assert.deepEqual(t.lines.map(l => [l.product_code, l.lot, Number(l.qty), Number(l.weight)]),
            [['GAO25', 'G2610', 40, 1000], ['DAU1L', 'D2609', 10, 120]]);
        await rejects(model(U.src).ingest(env('transport_request.cancelled', {source_id: 'VD-1001'})), 'LOCKED');
    });

    it('should issue the tờ khai once and return the same number on reprint (YC1-04)', async () => {
        const a = await tokhaiApi.issue(db, U.src, {source_id: 'VD-1001', printed_by: 'thukho.ha'}, {render: fakeRender});
        assert.match(a.no, /^TK-KV1-\d{6}-\d{5}$/);
        assert.equal(a.print_no, 1);
        assert.equal(Buffer.from(a.file.base64, 'base64').toString(), '%PDF-it');
        const b = await tokhaiApi.issue(db, U.src, {source_id: 'VD-1001', printed_by: 'thukho.ha', reprint: true, reason: 'Kẹt giấy'},
            {render: fakeRender});
        assert.equal(b.no, a.no);
        assert.equal(b.print_no, 2);
        assert.equal((await q("SELECT count(*)::int n FROM kv_checkpoint WHERE request = $1 AND step = 7", [t.id]))[0].n, 1,
            'in không ghi mốc (chỉ mốc báo xuất kho của Lilog)');
        t.tk = a.no;
    });

    // Bản "luồng đúng tròn" (22/12/2026): tờ khai điện tử — báo xuất kho lần 2 tự huỷ tờ khai cũ VÀ tự cấp lại số -A; Lilog in thì nhận
    // đúng số đó (trước đây phải chờ thủ kho in mới có tờ khai, và chưa in thì tài xế không nhận hàng được).
    it('should refuse pick-up with a quantity diff, take the discrepancy report, and reissue a -A tờ khai after adjustment', async () => {
        const diffLines = [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9, reason: 'Thiếu 1 thùng'}];
        await rejects(act(U.hn, t.id, 'pick_up', {lines: diffLines, photos: PHOTOS}), 'VALIDATION');
        await act(U.hn, t.id, 'report_pickup_diff', {lines: diffLines, photos: PHOTOS});
        // Thủ kho nhập lại phần chênh trên Lilog -> báo xuất kho lần 2.
        await model(U.src).ingest(shipped(2, [
            {source_line_id: '1', lot: 'G2610', expired_date: '2027-10-01', qty: 40},
            {source_line_id: '2', lot: 'D2609', expired_date: '2027-03-01', qty: 9},
        ]));
        const docs = await q("SELECT no, status, cancel_reason FROM kv_document WHERE request = $1 AND kind = 'tokhai' ORDER BY revision", [t.id]);
        assert.deepEqual(docs.map(d => [d.no, d.status]), [[t.tk, 'cancelled'], [`${t.tk}-A`, 'issued']]);
        const c = await tokhaiApi.issue(db, U.src, {source_id: 'VD-1001', printed_by: 'thukho.ha'}, {render: fakeRender});
        assert.equal(c.no, `${t.tk}-A`, 'in dùng tờ khai đang có, không cấp số mới');
        assert.equal((await q("SELECT count(*)::int n FROM kv_document WHERE request = $1 AND kind = 'tokhai'", [t.id]))[0].n, 2);
        t.tk = c.no;
    });

    // Bản "luồng đúng tròn": bước 7 chỉ cần ảnh hàng — không còn bắt buộc ảnh tờ khai đã ký.
    it('should record pick-up with the goods photo only, handing the electronic tờ khai over (b7)', async () => {
        await rejects(act(U.hn, t.id, 'pick_up', {lines: [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9}],
            photos: []}), 'VALIDATION');
        const r = await act(U.hn, t.id, 'pick_up', {
            lines: [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9}], photos: [PHOTOS[0]],
        }, {lat: 21.0, lng: 105.8, client_time: new Date().toISOString(), op_id: 'op-pickup-0001'});
        assert.equal(r.status, S.PICKED_UP);
        assert.equal((await q("SELECT status FROM kv_document WHERE no = $1", [t.tk]))[0].status, 'handed_over');
        const ev = (await q("SELECT payload FROM kv_outbox WHERE request = $1 AND event_type = 'transport_request.picked_up'", [t.id]))[0].payload.payload;
        assert.equal(ev.tokhai_no, t.tk);
        assert.deepEqual(ev.lines.map(l => [l.lot, l.qty]), [['G2610', 40], ['D2609', 9]]);
    });

    // URD 8.1: hai tài xế cùng ngoại tuyến tại bến — b9 của tài xế SN có thể lên server trước b8 (SPEC §6.3).
    it('should answer WAITING_COUNTERPART when b9 arrives before b8 is synced', async () => {
        await rejects(act(U.sn, t.id, 'receive_handover',
            {lines: [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9}], handover_code: '042917'}), 'WAITING_COUNTERPART');
        await rejects(act(U.sn, t.id, 'start_transit'), 'INVALID_TRANSITION');
    });

    it('should derive the handover code: the XECA driver gets the code, the partner driver only a hash (b8, T4)', async () => {
        const before = await model(U.hn).detail(t.id);
        assert.match(before.handover.code, /^\d{6}$/);
        const r = await act(U.hn, t.id, 'request_handover', {reason: 'Chưa cấu hình toạ độ bến'},
            {client_time: new Date(Date.now() - 20 * 60 * 1000).toISOString(), op_id: 'op-handover-offline-1'});
        assert.equal(r.status, S.AWAITING_HANDOVER);
        const forHn = await model(U.hn).detail(t.id);
        const forSn = await model(U.sn).detail(t.id);
        assert.equal(forHn.request.meta.handover.code, before.handover.code);
        assert.equal(forHn.checkpoints.find(c => c.step === 8).late_sync, true);
        assert.equal(forSn.request.meta.handover.code, undefined);
        assert.equal(forSn.handover.code, undefined);
        assert.equal(forSn.handover.hash, require('../lib/state-machine').handoverHash(before.handover.code, t.id));
        assert.deepEqual(forSn.actions, ['receive_handover'], 'từ chối tại bến là giai đoạn 2');
        assert.equal(forSn.counterpart.phone, undefined, 'tài xế đối tác không nhận SĐT người nhận');
        t.code = before.handover.code;
        t.version = forHn.request.version;
    });

    it('should require the code at b9, ignore the legacy bus plate, and open a discrepancy report both drivers confirm', async () => {
        await rejects(act(U.sn, t.id, 'receive_handover', {lines: [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9}],
            photos: [PHOTOS[0]]}), 'VALIDATION');
        await rejects(act(U.sn, t.id, 'receive_handover', {lines: [{request_line: t.lines[0].id, qty: 40}, {request_line: t.lines[1].id, qty: 9}],
            handover_code: t.code, photos: [PHOTOS[0]]}, {expected_version: t.version - 1}), 'VERSION_CONFLICT');
        const r = await act(U.sn, t.id, 'receive_handover', {
            lines: [{request_line: t.lines[0].id, qty: 39, reason: 'Rách 1 bao'}, {request_line: t.lines[1].id, qty: 9}],
            handover_code: t.code, vehicle_plate: '37B-012.34', photos: [PHOTOS[0]],
        }, {expected_version: t.version});
        assert.equal(r.status, S.HANDED_OVER);
        const bb = (await q("SELECT no, status FROM kv_document WHERE request = $1 AND kind = 'bbcl'", [t.id]))[0];
        assert.deepEqual([bb.no.endsWith('-B9'), bb.status], [true, 'pending']);
        await act(U.hn, t.id, 'confirm_diff_report');
        assert.equal((await q("SELECT status FROM kv_document WHERE request = $1 AND kind = 'bbcl'", [t.id]))[0].status, 'confirmed');
    });

    it('should be idempotent on op_id for offline replays (b10)', async () => {
        const ctx = {op_id: 'op-transit-0001', client_time: new Date(Date.now() - 10 * 60 * 1000).toISOString()};
        const a = await act(U.sn, t.id, 'start_transit', {}, ctx);
        const b = await act(U.sn, t.id, 'start_transit', {}, ctx);
        assert.equal(a.status, S.IN_TRANSIT);
        assert.equal(b.duplicate, true);
        assert.equal(b.checkpoint_id, a.checkpoint_id);
    });

    it('should take lot / expiry fixes from Lilog before b12 and stock in read-only lots, not stocking expired lines (b11–b13)', async () => {
        assert.equal((await act(U.sn, t.id, 'request_stock_in', {reason: 'Chưa cấu hình toạ độ kho'})).status, S.AWAITING_STOCK_IN);
        await model(U.src).ingest(env('transport_request.lot_updated', {source_id: 'VD-1001', lines: [
            {source_line_id: '1', old_lot: 'G2610', lot: 'G2610', expired_date: null},
            {source_line_id: '2', old_lot: 'D2609', lot: 'D2609', expired_date: '2026-01-01'},
        ]})).catch(e => { if (process.env.IT_DEBUG) console.error('DEBUG lot_updated', e.code, e.details); throw e; });
        await rejects(act(U.sn_ops, t.id, 'stock_in', {lines: [{request_line: t.lines[0].id, qty: 39, lot: 'X'}, {request_line: t.lines[1].id, qty: 9}]}), 'VALIDATION');
        await rejects(act(U.sn_ops, t.id, 'stock_in', {lines: [{request_line: t.lines[0].id, qty: 39}, {request_line: t.lines[1].id, qty: 9}]}), 'VALIDATION');
        const r = await act(U.sn_ops, t.id, 'stock_in', {lines: [{request_line: t.lines[0].id, qty: 39}, {request_line: t.lines[1].id, qty: 9}],
            photos: [{url: '/attachments/it/expired.jpg', kind: 'damage'}]})
            .catch(e => { if (process.env.IT_DEBUG) console.error('DEBUG stock_in', e.code, e.details); throw e; });
        assert.equal(r.status, S.CLOSED);
        const lines = await q('SELECT product_code, stock_in_status, missing_expiry FROM kv_request_line WHERE request = $1 ORDER BY sort_order', [t.id]);
        assert.deepEqual(lines.map(l => [l.stock_in_status, l.missing_expiry]), [['stocked', true], ['expired', false]]);
        const steps = (await q('SELECT DISTINCT step FROM kv_checkpoint WHERE request = $1 ORDER BY step', [t.id])).map(c => c.step);
        assert.deepEqual(steps, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
        assert.equal((await q("SELECT count(*)::int n FROM kv_document WHERE request = $1 AND kind = 'bbcl' AND step = 12", [t.id]))[0].n, 1);
        // Lượt phí chính ở b12 (SPEC-ycbs03-goi-B §2.7): 39 bao × 25 kg; dòng dầu ăn hết hạn nhập 0 -> không tính.
        const charges = await q('SELECT kind, attempt_no, weight_kg, btcom_amount, partner_amount, partner, period FROM kv_charge WHERE request = $1', [t.id]);
        assert.deepEqual(charges.map(c => [c.kind, c.attempt_no, Number(c.weight_kg), Number(c.btcom_amount), Number(c.partner_amount), c.partner]),
            [['stock_in', 1, 975, 1470300, 1365000, 'Sao Nghệ']]);
        assert.equal(charges[0].period, billing.vnPeriod(new Date()));
        // Gửi lại cùng thao tác (op_id) hoặc thao tác lần nữa: không có lượt nhập kho thứ hai.
        await rejects(act(U.sn_ops, t.id, 'stock_in', {lines: [{request_line: t.lines[0].id, qty: 39}, {request_line: t.lines[1].id, qty: 0}],
            photos: [{url: '/attachments/it/expired.jpg', kind: 'damage'}]}), 'INVALID_TRANSITION');
        await assert.rejects(q(`INSERT INTO kv_charge (id, request, kind, occurred_at, weight_kg, period, created_at, updated_at)
            VALUES ($1, $2, 'stock_in', NOW(), 1, '2026-12', NOW(), NOW())`, [crypto.randomUUID(), t.id]), e => e.code === '23505');
        assert.equal((await q("SELECT count(*)::int n FROM kv_charge WHERE request = $1 AND kind = 'stock_in'", [t.id]))[0].n, 1);
    });

    it('should only accept an expiry fix (not a lot change) from Lilog after b12', async () => {
        await rejects(model(U.src).ingest(env('transport_request.lot_updated', {source_id: 'VD-1001',
            lines: [{source_line_id: '1', old_lot: 'G2610', lot: 'G9999', expired_date: '2027-10-01'}]})), 'VALIDATION');
        await model(U.src).ingest(env('transport_request.lot_updated', {source_id: 'VD-1001',
            lines: [{source_line_id: '1', old_lot: 'G2610', expired_date: '2027-10-01'}]}));
        const l = (await q('SELECT lot, missing_expiry FROM kv_request_line WHERE request = $1 ORDER BY sort_order LIMIT 1', [t.id]))[0];
        assert.deepEqual([l.lot, l.missing_expiry], ['G2610', false]);
    });

    it('should queue ordered outbound events to Lilog BTCOM with per-lot data', async () => {
        const rows = await q('SELECT id, event_type, seq, payload FROM kv_outbox WHERE request = $1 ORDER BY seq', [t.id]);
        assert.deepEqual(rows.map(r => r.event_type), [
            'transport_request.accepted', 'transport_request.picked_up', 'transport_request.handed_over', 'transport_request.stocked_in']);
        const stocked = rows[3].payload.payload;
        assert.deepEqual(stocked.lines.map(l => [l.lot, l.qty, l.stock_in_status]), [['G2610', 39, 'stocked'], ['D2609', 0, 'expired']]);
        assert.match(stocked.bbcl_no, /-B12$/);
        const provider = new LilogProvider({mode: 'log', logger: db.app.logger});
        for (const r of rows) assert.equal((await outbox.send(db, r.id, {provider})).status, 'logged');
        assert.equal((await q("SELECT count(*)::int n FROM kv_outbox WHERE request = $1 AND status = 'logged'", [t.id]))[0].n, 4);
    });

    // YCBS-03 Gói H (bước 4.3, phương án A): khi bật thiết lập, b6 gửi transport_request.driver_accepted; tắt thì không gửi gì.
    it('should send driver_accepted at b6 only when xeca-khovan.lilog.driver_events is on; backfill skips requests already sent', async () => {
        const driverEvents = require('../lib/driver-events');
        const arrive = new Date(pickupAt.getTime() - 60 * 60 * 1000);
        const toAccepted = async (sourceId) => {
            const r = await model(U.src).ingest(created({source_id: sourceId, source_code: sourceId.replace('-', ''),
                inventory_id: Number(sourceId.slice(-4)), inventory_code: `TRF${sourceId.slice(-4)}`}));
            await act(U.sn_ops, r.request_id, 'confirm', {sn_driver: P.sn_drv});
            await act(U.sn, r.request_id, 'schedule', {pickup_time: pickupAt.toISOString()});
            await act(U.xeca_ops, r.request_id, 'assign_hn', {hn_driver: P.hn_drv, hn_arrive_time: arrive.toISOString()});
            await act(U.sn_ops, r.request_id, 'set_receiver', {receiver: {name: 'Anh Tú', phone: '0912345678'}});
            assert.equal((await act(U.hn, r.request_id, 'accept_hn')).status, S.HN_ACCEPTED);
            return r.request_id;
        };
        const types = async id => (await q('SELECT event_type FROM kv_outbox WHERE request = $1 ORDER BY seq', [id])).map(r => r.event_type);
        const off = await toAccepted('VD-1002');
        assert.deepEqual(await types(off), ['transport_request.accepted'], 'thiết lập tắt: như trước');
        await q(`INSERT INTO res_setting (id, name, description, module, category, datatype, _value, created_at, updated_at)
                 VALUES ($1, 'v', '', 'xeca-khovan', 'xeca-khovan', 'string', 'true', NOW(), NOW())`, [driverEvents.SETTING]);
        try {
            const on = await toAccepted('VD-1003');
            assert.deepEqual(await types(on), ['transport_request.accepted', driverEvents.ACCEPTED]);
            const ev = (await q('SELECT payload FROM kv_outbox WHERE request = $1 AND event_type = $2', [on, driverEvents.ACCEPTED]))[0].payload.payload;
            assert.deepEqual([ev.source_id, ev.leg, ev.status, ev.seq, ev.actor], ['VD-1003', 1, S.HN_ACCEPTED, 2, 'hn_drv']);
            // Gửi bù lúc bật: chỉ VD-1002 (đã nhận việc khi thiết lập còn tắt); chạy lại không gửi trùng.
            const client = await db.pool.connect();
            try {
                await client.query('BEGIN');
                const res = await driverEvents.backfill(client, {apply: true});
                await client.query('COMMIT');
                assert.deepEqual(res.items.map(i => [i.source_id, i.seq]), [['VD-1002', 2]]);
                assert.deepEqual((await driverEvents.backfill(client, {apply: false})).items, []);
            } finally {
                client.release();
            }
            assert.deepEqual(await types(off), ['transport_request.accepted', driverEvents.ACCEPTED]);
        } finally {
            await q('DELETE FROM res_setting WHERE id = $1', [driverEvents.SETTING]);
        }
    });

    // 20/12/2026 (anh Toàn): bỏ mọi điều kiện thời gian chặn ở bước 4, bước 5 — chốt giờ nhận ngay sau hiện tại, lệch ngày mong muốn
    // 5 ngày không lý do, phân công sát (và sau) giờ nhận đều qua.
    it('should accept b4 right after now 5 days off the requested date without reason, and b5 close to the pickup time', async () => {
        const soon = new Date(Date.now() + 2 * 60 * 1000);
        const r = await model(U.src).ingest(created({source_id: 'VD-1095', source_code: 'VD1095', inventory_id: 1095, inventory_code: 'TRF1095',
            requested_date: ymd(new Date(Date.now() + 5 * 86400000))}));
        const id = r.request_id;
        await act(U.sn_ops, id, 'confirm', {sn_driver: P.sn_drv});
        assert.equal((await act(U.sn, id, 'schedule', {pickup_time: soon.toISOString()})).status, S.SCHEDULED);
        assert.equal((await act(U.xeca_ops, id, 'assign_hn', {hn_driver: P.hn_drv, hn_arrive_time: soon.toISOString()})).status, S.HN_ASSIGNED);
        const row = (await q('SELECT pickup_time, hn_arrive_time FROM kv_request WHERE id = $1', [id]))[0];
        assert.equal(new Date(row.pickup_time).getTime(), soon.getTime());
        assert.equal(new Date(row.hn_arrive_time).getTime(), soon.getTime());
    });

    // YCBS-03 Gói J: tài xế báo thiếu ở b7 -> sự kiện pickup_shortage, khoá nhận hàng tới khi Lilog báo số mới hoặc "Không đồng ý".
    it('should send pickup_shortage when on, lock pick-up while waiting, unlock on Lilog decline, clear on the next stock report', async () => {
        const shortage = require('../lib/shortage');
        const arrive = new Date(pickupAt.getTime() - 60 * 60 * 1000);
        const r = await model(U.src).ingest(created({source_id: 'VD-1004', source_code: 'VD1004', inventory_id: 1004, inventory_code: 'TRF1004'}));
        const id = r.request_id;
        await act(U.sn_ops, id, 'confirm', {sn_driver: P.sn_drv});
        await act(U.sn, id, 'schedule', {pickup_time: pickupAt.toISOString()});
        await act(U.xeca_ops, id, 'assign_hn', {hn_driver: P.hn_drv, hn_arrive_time: arrive.toISOString()});
        await act(U.sn_ops, id, 'set_receiver', {receiver: {name: 'Anh Tú', phone: '0912345678'}});
        await act(U.hn, id, 'accept_hn');
        const report = (no, lines) => model(U.src).ingest(env('transport_request.stock_shipped', {source_id: 'VD-1004', inventory_code: 'TRF1004',
            report_no: no, shipped_at: new Date().toISOString(), lines}));
        await report(1, [{source_line_id: '1', lot: 'G1', expired_date: '2027-10-01', qty: 40}, {source_line_id: '2', lot: 'D1', expired_date: '2027-03-01', qty: 10}]);
        const lines = await q('SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order', [id]);
        const diff = [{request_line: lines[0].id, qty: 40}, {request_line: lines[1].id, qty: 6, reason: 'Thiếu 4 thùng'}];
        await q(`INSERT INTO res_setting (id, name, description, module, category, datatype, _value, created_at, updated_at)
                 VALUES ($1, 'v', '', 'xeca-khovan', 'xeca-khovan', 'string', 'approve', NOW(), NOW())`, [shortage.SETTING]);
        try {
            await act(U.hn, id, 'report_pickup_diff', {lines: diff, photos: PHOTOS});
            const ev = (await q('SELECT payload FROM kv_outbox WHERE request = $1 AND event_type = $2', [id, shortage.EVENT]))[0].payload.payload;
            assert.deepEqual([ev.report_no, ev.lines.length, ev.lines[0].source_line_id, ev.lines[0].lot, ev.lines[0].shipped, ev.lines[0].received],
                [1, 1, '2', 'D1', 10, 6]);
            const pickLines = [{request_line: lines[0].id, qty: 40}, {request_line: lines[1].id, qty: 10}];
            await assert.rejects(act(U.hn, id, 'pick_up', {lines: pickLines, photos: PHOTOS}), e => /Đang chờ Lilog cập nhật số xuất kho/.test(JSON.stringify(e.details || e.message)));
            assert.equal((await model(U.hn).detail(id)).request.status_text, 'Đang chờ Lilog cập nhật số xuất kho');
            // Lilog: thủ kho không đồng ý -> mở khoá (pick_up không còn báo "Đang chờ Lilog").
            await model(U.src).ingest(env('transport_request.shortage_declined', {source_id: 'VD-1004', report_no: 1, reason: 'Đã giao đủ', by: 'thukho.ha'}));
            // (Bản "luồng đúng tròn": tờ khai điện tử đã có nên nhận hàng đủ số sẽ THÀNH CÔNG — thử bằng số lệch để đơn ở lại bước 6.)
            await assert.rejects(act(U.hn, id, 'pick_up', {lines: diff, photos: PHOTOS}), e => !/Đang chờ Lilog/.test(JSON.stringify(e.details || e.message)));
            assert.equal((await q("SELECT count(*)::int n FROM kv_checkpoint WHERE request = $1 AND action = 'lilog_shortage_declined'", [id]))[0].n, 1);
            // Báo thiếu lại, Lilog nhập lại và báo lần 2 -> hết chờ, dòng còn số mới.
            await act(U.hn, id, 'report_pickup_diff', {lines: diff, photos: PHOTOS});
            assert.equal(shortage.pending((await q('SELECT * FROM kv_request WHERE id = $1', [id]))[0]), true);
            await report(2, [{source_line_id: '1', lot: 'G1', expired_date: '2027-10-01', qty: 40}, {source_line_id: '2', lot: 'D1', expired_date: '2027-03-01', qty: 6}]);
            const after = (await q('SELECT * FROM kv_request WHERE id = $1', [id]))[0];
            assert.deepEqual([shortage.pending(after), after.meta.shortage, Number(after.shipped_report_no)], [false, undefined, 2]);
            // Mọi dòng bằng 0: sự kiện all_zero, nhận hàng bị khoá chờ huỷ đơn.
            const lines2 = await q('SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order', [id]);
            await act(U.hn, id, 'report_pickup_diff', {lines: lines2.map(l => ({request_line: l.id, qty: 0, reason: 'Không có hàng'})), photos: PHOTOS});
            const ev2 = (await q('SELECT payload FROM kv_outbox WHERE request = $1 AND event_type = $2 ORDER BY seq DESC LIMIT 1', [id, shortage.EVENT]))[0].payload.payload;
            assert.deepEqual([ev2.report_no, ev2.all_zero, ev2.lines.length], [2, true, 2]);
            await assert.rejects(act(U.hn, id, 'pick_up', {lines: lines2.map(l => ({request_line: l.id, qty: Number(l.qty)})), photos: PHOTOS}),
                e => /chờ BTCOM huỷ đơn/.test(JSON.stringify(e.details || e.message)));
            // BTCOM huỷ vận đơn trên Lilog: được dù kho tổng đã xuất kho (chỉ khi đang chờ huỷ sau báo không có hàng).
            const c = await model(U.src).ingest(env('transport_request.cancelled', {source_id: 'VD-1004', reason: 'Không có hàng'}));
            assert.equal(c.status, S.CANCELLED);
        } finally {
            await q('DELETE FROM res_setting WHERE id = $1', [shortage.SETTING]);
        }
    });

    // YCBS-03 Gói C: số kiện lấy từ Lilog (qty_box) + "Tổng số kiện thực giao" (Lilog gửi kèm báo xuất kho); b7 / b9 xác nhận nhanh theo kiện;
    // gửi lặp cùng op_id ghi một lần.
    it('should confirm b7 and b9 by pack count when packs are on, fill line quantities, and record a resent b9 only once', async () => {
        const packs = require('../lib/packs');
        const arrive = new Date(pickupAt.getTime() - 60 * 60 * 1000);
        const r = await model(U.src).ingest(created({source_id: 'VD-1005', source_code: 'VD1005', inventory_id: 1005, inventory_code: 'TRF1005',
            lines: [{source_line_id: 1, product_code: 'NUOC500', product_name: 'Nước suối 500ml', unit: 'CHAI', qty: 25, unit_weight: 0.5, qty_box: 2.08}]}));
        const id = r.request_id;
        await act(U.sn_ops, id, 'confirm', {sn_driver: P.sn_drv});
        await act(U.sn, id, 'schedule', {pickup_time: pickupAt.toISOString()});
        await act(U.xeca_ops, id, 'assign_hn', {hn_driver: P.hn_drv, hn_arrive_time: arrive.toISOString()});
        await act(U.sn_ops, id, 'set_receiver', {receiver: {name: 'Anh Tú', phone: '0912345678'}});
        await q(`INSERT INTO res_setting (id, name, description, module, category, datatype, _value, created_at, updated_at)
                 VALUES ($1, 'v', '', 'xeca-khovan', 'xeca-khovan', 'string', 'true', NOW(), NOW())`, [packs.SETTING]);
        try {
            await act(U.hn, id, 'accept_hn');
            // Thủ kho nhập "Tổng số kiện thực giao" 3 khi "Xuất kho XECA" (gói 2.1.0); số kiện Lilog của lô 2,08 -> XECA lưu nguyên.
            await model(U.src).ingest(env('transport_request.stock_shipped', {source_id: 'VD-1005', inventory_code: 'TRF1005', report_no: 1,
                shipped_at: new Date().toISOString(), handover_packs: 3,
                lines: [{source_line_id: '1', lot: 'N1', expired_date: '2027-12-31', qty: 25, qty_box: 2.08}]}));
            const d = await model(U.hn).detail(id);
            assert.deepEqual([d.packs.enabled, d.packs.expected, d.packs.total_text, Object.values(d.packs.lines)[0], d.packs.modes.pick_up],
                [true, 3, '2,08', '2,08', 'quick']);
            await tokhaiApi.issue(db, U.src, {source_id: 'VD-1005', printed_by: 'thukho.ha'}, {render: fakeRender});
            const tk = (await q("SELECT data FROM kv_document WHERE request = $1 AND kind = 'tokhai'", [id]))[0].data;
            assert.equal(tk.total_packs, 2.08, 'tờ khai có tổng số kiện Lilog');
            // b7: khớp 3 kiện, không gửi từng dòng -> hệ thống tự điền 25.
            await act(U.hn, id, 'pick_up', {packs_received: 3, photos: PHOTOS});
            const b7 = (await q("SELECT c.meta, cl.qty FROM kv_checkpoint c JOIN kv_checkpoint_line cl ON cl.checkpoint = c.id WHERE c.request = $1 AND c.action = 'pick_up'", [id]))[0];
            assert.deepEqual([b7.meta.packs, Number(b7.qty)], [{mode: 'quick', expected: 3, received: 3, diff: false}, 25]);
            const ev = (await q("SELECT payload FROM kv_outbox WHERE request = $1 AND event_type = 'transport_request.picked_up'", [id]))[0].payload;
            assert.equal(JSON.stringify(ev).includes('packs'), false, 'số kiện không gửi Lilog');
            await act(U.hn, id, 'request_handover', {reason: 'Chưa cấu hình toạ độ bến'});
            const code = (await model(U.hn).detail(id)).handover.code;
            // b9 ngoại tuyến gửi lại hai lần cùng op_id: một mốc.
            const ctx = {op_id: 'op-goi-c-b9-0001', client_time: new Date().toISOString()};
            const a = await act(U.sn, id, 'receive_handover', {packs_received: 3, handover_code: code, photos: [PHOTOS[0]]}, ctx);
            const b = await act(U.sn, id, 'receive_handover', {packs_received: 3, handover_code: code, photos: [PHOTOS[0]]}, ctx);
            assert.deepEqual([a.status, b.duplicate], [S.HANDED_OVER, true]);
            assert.equal((await q("SELECT count(*)::int n FROM kv_checkpoint WHERE request = $1 AND action = 'receive_handover'", [id]))[0].n, 1);
            assert.equal((await q("SELECT count(*)::int n FROM kv_document WHERE request = $1 AND kind = 'bbcl'", [id]))[0].n, 0);
            assert.equal((await model(U.xeca_ops).detail(id)).packs.expected, 3, 'phải nhận ở b12 = số thực nhận ở b9');
        } finally {
            await q('DELETE FROM res_setting WHERE id = $1', [packs.SETTING]);
        }
    });

    it('should block an outdated driver app once a minimum version is set (YC1-16)', async () => {
        await q(`INSERT INTO res_setting (id, name, description, module, category, datatype, _value, created_at, updated_at)
                 VALUES ('xeca-khovan.app.min_version', 'v', '', 'xeca-khovan', 'xeca-khovan', 'string', '1.1.0', NOW(), NOW())`);
        try {
            const other = (await model(U.src).ingest(created({source_id: 'VD-APP'}))).request_id;
            await q('INSERT INTO kv_hub_user (id, hub, party, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW()) ON CONFLICT DO NOTHING',
                [crypto.randomUUID(), t.hub, P.sn_ops]);
            await act(U.sn_ops, other, 'confirm', {sn_driver: P.sn_drv});
            const when = new Date(Date.now() + 6 * 3600 * 1000).toISOString();
            await rejects(act(U.sn, other, 'schedule', {pickup_time: when}), 'UPGRADE_REQUIRED');
            await rejects(act(U.sn, other, 'schedule', {pickup_time: when}, {app_version: '1.0.0'}), 'UPGRADE_REQUIRED');
            assert.equal((await act(U.sn, other, 'schedule', {pickup_time: when}, {app_version: '1.1.0'})).status, S.SCHEDULED);
            assert.equal((await model(U.sn).me()).min_app_version, '1.1.0');
            // Sửa trên Lilog khi hàng chưa đi: về chờ xác nhận, gỡ tài xế (YC1-09).
            const up = await model(U.src).ingest(env('transport_request.updated', {source_id: 'VD-APP', reason: 'Đổi ngày'}));
            assert.equal(up.status, S.WAITING_CONFIRM);
            const row = (await q('SELECT sn_driver, pickup_time FROM kv_request WHERE id = $1', [other]))[0];
            assert.deepEqual([row.sn_driver, row.pickup_time], [null, null]);
        } finally {
            await q("DELETE FROM res_setting WHERE id = 'xeca-khovan.app.min_version'");
        }
    });

    it('should never allow direct writes to kv.request', async () => {
        await assert.rejects(model(U.xeca_ops).write({id: t.id, status: S.CANCELLED}), /không ghi trực tiếp/);
    });
});

describe('Chặng 2 — Kho Sao Nghệ → bưu điện huyện (b14–b20, YCBS-01)', () => {
    const t = {};
    const payload = extra => Object.assign({source_id: 'VD-2001', leg: 2, owner_code: 'BTCOM', requested_date: ymd(new Date()),
        inventory_code: 'OUT.2610.0077', v4_order_code: 'V4-889911',
        pickup: {name: 'Kho Sao Nghệ'}, drop_point: {name: 'Bưu điện Nghi Lộc', address: 'Quán Hành', contact: 'Chị Lan 0911222333'}, hub: HUB,
        lines: [{source_line_id: '11:1', product_code: 'GAO25', product_name: 'Gạo 25kg', unit: 'Bao', qty: 20, unit_weight: 25,
            unit_price: 450000, pack_size: 1}]}, extra);

    it('should require BTCOM-selected lots on leg-2 lines and refuse a second open KV2 on the same OUT (b14)', async () => {
        await rejects(model(U.src).ingest(env('transport_request.created', payload())), 'VALIDATION');
        const p = payload();
        p.lines[0].lot = 'G2610';
        p.lines[0].expired_date = '2027-10-01';
        const r = await model(U.src).ingest(env('transport_request.created', p));
        assert.equal(r.status, S.WAITING_CONFIRM);
        t.id = r.request_id;
        t.lines = await q('SELECT * FROM kv_request_line WHERE request = $1', [t.id]);
        assert.equal(Number(t.lines[0].weight), 500);
        await rejects(model(U.src).ingest(env('transport_request.created', Object.assign({}, p, {source_id: 'VD-2002'}))), 'CONFLICT');
    });

    it('should confirm, propose a lot change without changing status (b15)', async () => {
        await rejects(act(U.sn_ops, t.id, 'confirm', {}, {op_id: 'op-transit-0001'}), 'OP_ID_REUSED');
        assert.equal((await act(U.sn_ops, t.id, 'confirm')).status, S.CONFIRMED);
        const r = await act(U.sn_ops, t.id, 'propose_lot_change',
            {lines: [{request_line: t.lines[0].id, reason: 'Lô G2610 móp', suggested_lot: 'G2611'}], photos: [{url: '/x.jpg'}]});
        assert.equal(r.status, S.CONFIRMED);
    });

    it('should enforce trip capacity when grouping into a trip (b16)', async () => {
        const Trip = db.getModel('kv.trip', {user: U.sn_ops});
        const small = await Trip.write({delivery_date: ymd(new Date()), driver: P.sn_drv, capacity_kg: 100});
        await rejects(act(U.sn_ops, t.id, 'assign_trip', {trip: small.id}), 'VALIDATION');
        const big = await Trip.write({delivery_date: ymd(new Date()), driver: P.sn_drv, capacity_kg: 1500});
        assert.equal((await act(U.sn_ops, t.id, 'assign_trip', {trip: big.id})).status, S.ASSIGNED);
    });

    it('should print the PX (reprint needs a reason), let the trip driver receive it, then ship (b17)', async () => {
        const lines = [{request_line: t.lines[0].id, qty: 20}];
        await rejects(act(U.sn, t.id, 'ship', {lines}), 'VALIDATION');
        const p1 = await act(U.sn_ops, t.id, 'print_px');
        assert.equal(p1.print_no, 1);
        await rejects(act(U.sn_ops, t.id, 'print_px'), 'VALIDATION');
        assert.equal((await act(U.sn_ops, t.id, 'print_px', {reason: 'Kẹt giấy'})).print_no, 2);
        const doc = (await q("SELECT no, status, data FROM kv_document WHERE request = $1 AND kind = 'px'", [t.id]))[0];
        assert.equal(doc.data.no, 'OUT.2610.0077');
        assert.equal(doc.data.total_amount, '9.000.000');
        assert.equal(doc.data.total_words, 'Chín triệu đồng');
        await rejects(act(U.sn, t.id, 'ship', {lines}), 'VALIDATION');
        await rejects(act(U.sn, t.id, 'receive_px', {px_no: 'OUT.9999'}), 'VALIDATION');
        await act(U.sn, t.id, 'receive_px', {px_no: 'OUT.2610.0077'});
        await rejects(act(U.sn2, t.id, 'ship', {lines}), 'NOT_FOUND');
        assert.equal((await act(U.sn, t.id, 'ship', {lines})).status, S.SHIPPED);
        await rejects(model(U.src).ingest(env('transport_request.updated', {source_id: 'VD-2001', requested_date: ymd(new Date())})), 'LOCKED');
        const det = await model(U.sn).detail(t.id);
        assert.equal(det.lines[0].unit_price, undefined, 'tài xế không nhận đơn giá');
    });

    it('should charge per delivery attempt (D12): 1st failed attempt free, 2nd charged; success at b18 NOT charged (SPEC-ycbs03-goi-B §2.7)', async () => {
        const at = {lat: 18.8, lng: 105.6};
        await act(U.sn, t.id, 'delivery_failed', {reason: 'Bưu điện đóng cửa', photos: [{url: '/c1.jpg'}]}, at);
        await act(U.sn, t.id, 'delivery_failed', {reason: 'Không có người nhận', photos: [{url: '/c2.jpg'}]}, at);
        assert.equal((await act(U.sn, t.id, 'deliver',
            {lines: [{request_line: t.lines[0].id, qty: 18, reason: 'VNPOST nhận thiếu 2'}], confirm_by: 'Chị Lan', photos: [{url: '/d.jpg'}]},
            at)).status, S.DELIVERED);
        const charges = await q('SELECT kind, attempt_no, weight_kg, btcom_amount, partner_amount FROM kv_charge WHERE request = $1 ORDER BY attempt_no', [t.id]);
        assert.deepEqual(charges.map(c => [c.kind, c.attempt_no, Number(c.weight_kg), Number(c.btcom_amount), Number(c.partner_amount)]), [
            ['redelivery', 2, 500, 754000, 700000],
        ]);
        assert.equal((await q('SELECT delivery_attempts FROM kv_request WHERE id = $1', [t.id]))[0].delivery_attempts, 3, 'vẫn đếm lượt giao');
    });

    it('should complete with photos, receive the 02 copies, then XECA receives copy 3 (b19–b20)', async () => {
        await rejects(act(U.sn, t.id, 'complete', {photos: [{url: '/a.jpg', kind: 'goods'}]}), 'VALIDATION');
        assert.equal((await act(U.sn, t.id, 'complete',
            {photos: [{url: '/a.jpg', kind: 'goods'}, {url: '/b.jpg', kind: 'receipt'}]})).status, S.COMPLETED);
        await rejects(act(U.xeca_ops, t.id, 'archive'), 'FORBIDDEN_ROLE');
        assert.equal((await act(U.sn_ops, t.id, 'archive')).status, S.ARCHIVED);
        await act(U.xeca_ops, t.id, 'receive_copy3');
        assert.equal((await q("SELECT status FROM kv_document WHERE request = $1 AND kind = 'px'", [t.id]))[0].status, 'copy3_received');
    });

    it('should keep the running month provisional, draft it the next month and let billing read it (YC1-10, YCBS-03 gói B)', async () => {
        const now = new Date();
        const period = billing.period(now);
        // Tháng đang chạy: Tạm tính (YCBS-03 §3.3 mục 1).
        await billing.refreshJob(db, now);
        let sts = await q('SELECT relation, status FROM kv_statement WHERE period = $1 ORDER BY relation', [period]);
        assert.deepEqual(sts.map(s => [s.relation, s.status]), [['btcom_xeca', 'provisional'], ['xeca_partner', 'provisional']]);
        // Tháng sau: việc hằng ngày lập Nháp cho kỳ đã qua.
        const nextMonth = new Date(Date.parse(`${period}-01T01:30:00+07:00`) + 35 * 86400000);
        await billing.draftPending(db.pool, nextMonth);
        sts = await q('SELECT relation, party, status, total FROM kv_statement WHERE period = $1 ORDER BY relation', [period]);
        // Nhập kho chặng 1: 975 kg; giao lại lần 2 chặng 2: 500 kg. Giao thành công b18 không tính.
        assert.deepEqual(sts.map(s => [s.relation, s.status, Number(s.total)]), [['btcom_xeca', 'draft', 2224300], ['xeca_partner', 'draft', 2065000]]);
        const billingUser = user('doisoat', null, grantsOf('XECA - Đối soát'));
        const St = db.getModel('kv.statement', {user: billingUser});
        const btcom = (await St.list()).find(s => s.relation === 'btcom_xeca');
        const lines = await St.lines(btcom.id);
        assert.deepEqual(lines.lines.map(l => l.kind).sort(), ['redelivery', 'stock_in']);
        assert.equal(lines.total_words, 'Hai triệu hai trăm hai mươi tư nghìn ba trăm đồng');
        // Bên đối tác (được gán kho trung chuyển của Sao Nghệ) chỉ thấy bảng kê XECA – đối tác.
        const partnerView = user('doitac', P.sn_ops, grantsOf('XECA - Đối tác xem'));
        assert.deepEqual((await db.getModel('kv.statement', {user: partnerView}).list()).map(s => s.relation), ['xeca_partner']);
        assert.deepEqual((await db.getModel('kv.statement', {user: U.sn_ops}).list()).map(s => s.relation), ['xeca_partner']);
        // Chưa gán kho trung chuyển: không thấy gì.
        assert.deepEqual(await db.getModel('kv.statement', {user: user('doitac2', null, grantsOf('XECA - Đối tác xem'))}).list(), []);
    });

    it('should reopen rejected requests on update and cancel from source before lock', async () => {
        const base = {leg: 2, owner_code: 'BTCOM', requested_date: ymd(new Date()), pickup: {name: 'Kho SN'}, drop_point: {name: 'BĐ'}, hub: HUB,
            lines: [{source_line_id: 21, product_code: 'X', product_name: 'X', qty: 1, unit_weight: 1, lot: 'L'}]};
        const a = await model(U.src).ingest(env('transport_request.created', Object.assign({source_id: 'VD-3001'}, base)));
        await act(U.sn_ops, a.request_id, 'reject', {reason: 'Thiếu tồn'});
        const up = await model(U.src).ingest(env('transport_request.updated', {source_id: 'VD-3001', lines: base.lines}));
        assert.equal(up.status, S.WAITING_CONFIRM);
        const c = await model(U.src).ingest(env('transport_request.cancelled', {source_id: 'VD-3001', reason: 'BTCOM huỷ'}));
        assert.equal(c.status, S.CANCELLED);
    });

    it('should send each SLA alert once per milestone (kv_alert) — not every 5 minutes', async () => {
        const sent = [];
        const fresh = (await model(U.src).ingest(env('transport_request.created', Object.assign({}, payload({source_id: 'VD-SLA',
            inventory_code: 'OUT.SLA'}), {lines: [Object.assign({}, payload().lines[0], {lot: 'L', expired_date: '2027-01-01'})]})))).request_id;
        await q("UPDATE kv_request SET meta = jsonb_set(meta, '{status_at}', to_jsonb((NOW() - interval '5 days')::text)) WHERE id = $1", [fresh]);
        const stub = async (d, n) => { sent.push(n); };
        const a = await worker.runSla(db, new Date(), stub);
        const b = await worker.runSla(db, new Date(), stub);
        assert.ok(a >= 2, 'nhắc 2 giờ + cảnh báo 4 giờ');
        assert.equal(b, 0, 'lần quét sau không gửi lại');
        assert.ok(sent.every(n => n.request_id), 'cảnh báo mang request_id -> vào cả nhóm kho');
    });
});

// SPEC §2c: hai đối tác cùng chạy hàng BTCOM — người của hub nào chỉ thấy / thao tác yêu cầu, chuyến của hub đó.
describe('Cách ly theo kho trung chuyển — Sao Nghệ / Văn Minh (SPEC §2c)', () => {
    const HUB_VM = {code: 'IT_HUB_VM', name: 'Kho Văn Minh', partner: 'Văn Minh', address: 'Vinh, Nghệ An'};
    const v = {};
    const leg1 = (sourceId, hub) => env('transport_request.created', {
        source_id: sourceId, leg: 1, owner_code: 'BTCOM', requested_date: ymd(new Date(Date.now() + 86400000)),
        pickup: {name: 'Kho tổng BTCOM'}, drop_point: {name: hub.name}, hub,
        lines: [{source_line_id: 91, product_code: 'X', product_name: 'X', qty: 1, unit_weight: 1}]});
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
        const member = (hub, party) => q(`INSERT INTO kv_hub_user (id, hub, party, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())
            ON CONFLICT DO NOTHING`, [crypto.randomUUID(), hub, party]);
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


/**
 * Bản "luồng đúng tròn" chặng 1 (22/12/2026). Dựng ĐÚNG ba đơn kẹt bước 6 trên chính thức sáng 22/12: Lilog báo xuất kho mang id dòng
 * tách (1285257, 1287033, 1286740, 1285744) nên XECA từ chối "Dòng phiếu ... không thuộc đơn", không có tờ khai, tài xế không nhận hàng
 * được. Khối lượng một đơn vị là số GIẢ ĐỊNH, chọn để tổng khớp số thật: 3221 = 979,6 kg; 3222 = 1.018 kg.
 */
describe('Bản "luồng đúng tròn" chặng 1 — ba đơn kẹt bước 6, tờ khai điện tử, nhận báo xuất kho sớm', () => {
    const pickupAt = new Date(Date.now() + 6 * 3600 * 1000);
    const GOODS = [{url: '/attachments/it/goods.jpg', kind: 'goods'}];
    const EXP = '2027-06-30';
    const ORDERS = [
        {sid: 'VD-3221', trf: 'TRF.2612.3221', kg: 979.6, lines: [['1282409', '0516B', 200, 2.15], ['1282410', 'SP610', 60, 1.66], ['1282411', 'SP611', 180, 2.5]],
            old: [['1282409', 'L1', 19], ['1285257', 'L2', 108], ['1287033', 'L3', 73], ['1282410', 'L5', 60], ['1282411', 'L6', 180]],
            fixed: [['1282409', 'L1', 19], ['1282409', 'L2', 108], ['1282409', 'L3', 73], ['1282410', 'L5', 60], ['1282411', 'L6', 180]]},
        {sid: 'VD-3222', trf: 'TRF.2612.3222', kg: 1018, lines: [['1282414', '0707B', 160, 1.3], ['1282415', 'SP708', 750, 1.08]],
            old: [['1282414', 'L1', 149], ['1286740', 'L2', 11], ['1282415', 'L4', 750]],
            fixed: [['1282414', 'L1', 149], ['1282414', 'L2', 11], ['1282415', 'L4', 750]]},
        {sid: 'VD-3241', trf: 'TRF.2612.3241', kg: 1050, lines: [['1284434', '0516B', 120, 2.15], ['1284433', 'SP802', 120, 1.2], ['1284432', 'SP801', 720, 0.9]],
            old: [['1284434', 'L1', 104], ['1285744', 'L2', 16], ['1284433', 'L8', 120], ['1284432', 'L7', 720]],
            fixed: [['1284434', 'L1', 104], ['1284434', 'L2', 16], ['1284433', 'L8', 120], ['1284432', 'L7', 720]]},
    ];
    const createdEnv = (o, extra = {}) => env('transport_request.created', Object.assign({
        source_id: o.sid, source_code: o.sid.replace('-', ''), inventory_id: 900000 + [...o.sid].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 90000, 7), inventory_code: o.trf, leg: 1,
        owner_code: 'BTCOM', requested_date: ymd(pickupAt),
        pickup: {name: 'Kho tổng BTCOM', address: 'Hà Nội'}, drop_point: {name: 'Kho Sao Nghệ', address: 'Nghi Lộc'}, hub: HUB,
        lines: o.lines.map(([id, code, qty, w]) => ({source_line_id: id, product_code: code, product_name: code, unit: 'Thùng', qty, unit_weight: w})),
    }, extra));
    const reportEnv = (o, rows, no = 1, withCode = true) => env('transport_request.stock_shipped', {source_id: o.sid, inventory_code: o.trf, report_no: no,
        shipped_at: new Date().toISOString(),
        // Mã sản phẩm của dòng (kể cả dòng tách): dòng thứ i của lần báo cũ ứng với dòng gốc thứ i của lần báo đã lập lại.
        lines: rows.map(([id, lot, qty], i) => Object.assign({source_line_id: id, lot, expired_date: EXP, qty},
            withCode ? {product_code: (o.lines.find(l => l[0] === id) || o.lines.find(l => l[0] === o.fixed[i][0]))[1]} : {}))});
    const tokhaiOf = async id => q("SELECT no, status, data FROM kv_document WHERE request = $1 AND kind = 'tokhai' ORDER BY revision", [id]);
    const fullLines = async id => (await q('SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order', [id])).map(l => ({request_line: l.id, qty: Number(l.qty)}));

    async function toDriverAccepted(id){
        await act(U.sn_ops, id, 'confirm', {sn_driver: P.sn_drv});
        await act(U.sn, id, 'schedule', {pickup_time: pickupAt.toISOString()});
        await act(U.xeca_ops, id, 'assign_hn', {hn_driver: P.hn_drv, hn_arrive_time: new Date(pickupAt.getTime() - 3600 * 1000).toISOString()});
        await act(U.sn_ops, id, 'set_receiver', {receiver: {name: 'Anh Tú', phone: '0912345678'}});
        await act(U.hn, id, 'accept_hn');
    }
    /** b7 (chỉ ảnh hàng) -> b12. */
    async function pickUpToClosed(id, pickPhotos = GOODS){
        assert.equal((await act(U.hn, id, 'pick_up', {lines: await fullLines(id), photos: pickPhotos})).status, S.PICKED_UP);
        const code = (await model(U.hn).detail(id)).handover.code;
        assert.match(code, /^\d{6}$/, 'mã bàn giao dẫn xuất từ số tờ khai điện tử');
        await act(U.hn, id, 'request_handover', {reason: 'Chưa cấu hình toạ độ bến'});
        await act(U.sn, id, 'receive_handover', {lines: await fullLines(id), handover_code: code, photos: GOODS});
        await act(U.sn, id, 'start_transit');
        await act(U.sn, id, 'request_stock_in', {reason: 'Chưa cấu hình toạ độ kho'});
        return act(U.sn_ops, id, 'stock_in', {lines: await fullLines(id)});
    }

    for (const o of ORDERS){
        it(`D1 ${o.trf}: lần báo cũ bị từ chối như trên chính thức; lần báo lập lại được nhận -> tờ khai điện tử -> b7–b12 -> cước ${o.kg} kg`, async () => {
            const id = (await model(U.src).ingest(createdEnv(o))).request_id;
            await toDriverAccepted(id);
            // Gói 2.1.0 đang chạy chính thức: id dòng tách, không kèm mã sản phẩm.
            await assert.rejects(model(U.src).ingest(reportEnv(o, o.old, 1, false)),
                e => e.code === 'VALIDATION' && /không thuộc đơn/.test(e.details.join(' ')) && /không kèm mã sản phẩm/.test(e.details.join(' ')));
            assert.deepEqual(await tokhaiOf(id), []);
            await rejects(act(U.hn, id, 'pick_up', {lines: await fullLines(id), photos: GOODS}), 'VALIDATION');
            // Gói 2.1.2 — "Gửi lại báo xuất kho" lập lại báo theo dòng gốc, cùng số lần báo 1.
            const r = await model(U.src).ingest(reportEnv(o, o.fixed));
            assert.equal(r.status, S.HN_ACCEPTED);
            assert.equal(r.warnings, undefined);
            const tk = await tokhaiOf(id);
            assert.deepEqual(tk.map(d => d.status), ['issued']);
            assert.match(tk[0].no, /^TK-KV1-\d{6}-\d{5}$/);
            assert.equal(tk[0].data.electronic, true);
            assert.equal((await q('SELECT count(*)::int n FROM kv_document_print p JOIN kv_document d ON d.id = p.document WHERE d.request = $1', [id]))[0].n, 0,
                'tờ khai điện tử — chưa ai in');
            const det = await model(U.hn).detail(id);
            assert.deepEqual([det.tokhai.no, det.tokhai.status], [tk[0].no, 'issued']);
            const lots = await q('SELECT source_line_id, product_code, lot, qty FROM kv_request_line WHERE request = $1 ORDER BY sort_order', [id]);
            assert.deepEqual(lots.map(l => [l.source_line_id.split(':')[0], l.lot, Number(l.qty)]), o.fixed);
            // b7 (chỉ ảnh hàng, không ảnh tờ khai) -> b12.
            assert.equal((await pickUpToClosed(id)).status, S.CLOSED);
            assert.equal((await tokhaiOf(id))[0].status, 'handed_over');
            const charges = await q("SELECT kind, weight_kg FROM kv_charge WHERE request = $1", [id]);
            assert.deepEqual(charges.map(c => [c.kind, Math.round(Number(c.weight_kg) * 1000) / 1000]), [['stock_in', o.kg]]);
            // Sự kiện gửi Lilog chỉ mang id dòng gốc — gói nhận ra mọi dòng (b12: Lilog đã nhận từ trước, không nhập lại).
            const stocked = (await q("SELECT payload FROM kv_outbox WHERE request = $1 AND event_type = 'transport_request.stocked_in'", [id]))[0].payload.payload;
            const origins = new Set(o.lines.map(l => l[0]));
            assert.ok(stocked.lines.every(l => origins.has(String(l.source_line_id).split(':')[0])), JSON.stringify(stocked.lines.map(l => l.source_line_id)));
        });
    }

    it('B3: gói chưa sửa dòng gốc nhưng đã gửi mã sản phẩm -> XECA nhận theo mã sản phẩm, cảnh báo vận hành', async () => {
        const o = Object.assign({}, ORDERS[1], {sid: 'VD-3222B', trf: 'TRF.2612.3222B'});
        const id = (await model(U.src).ingest(createdEnv(o))).request_id;
        await toDriverAccepted(id);
        const r = await model(U.src).ingest(reportEnv(o, o.old));
        assert.equal(r.warnings.length, 1);
        assert.match(r.warnings[0], /Dòng phiếu 1286740 không có trong đơn — nhận theo mã sản phẩm 0707B \(dòng 1282414\)/);
        const cp = (await q("SELECT meta FROM kv_checkpoint WHERE request = $1 AND action = 'lilog_shipped'", [id]))[0].meta;
        assert.equal(cp.matched_by_product.length, 1);
        assert.equal(Number((await q('SELECT total_weight FROM kv_request WHERE id = $1', [id]))[0].total_weight), 1018);
    });

    it('D3: kho tổng xuất TRƯỚC khi tài xế XECA nhận việc -> XECA giữ báo xuất kho; tài xế nhận việc là thấy hàng theo lô và nhận được', async () => {
        const o = Object.assign({}, ORDERS[0], {sid: 'VD-3221S', trf: 'TRF.2612.3221S'});
        const id = (await model(U.src).ingest(createdEnv(o))).request_id;
        // Chưa có xác nhận của đối tác: chưa nhận.
        await rejects(model(U.src).ingest(reportEnv(o, o.fixed)), 'LOCKED');
        await act(U.sn_ops, id, 'confirm', {sn_driver: P.sn_drv});
        const r = await model(U.src).ingest(reportEnv(o, o.fixed));
        assert.equal(r.status, S.CONFIRMED, 'giữ báo, trạng thái đơn không đổi');
        assert.deepEqual((await tokhaiOf(id)).map(d => d.status), ['issued'], 'tờ khai điện tử cấp ngay');
        assert.equal((await q("SELECT meta FROM kv_checkpoint WHERE request = $1 AND action = 'lilog_shipped'", [id]))[0].meta.early, true);
        await rejects(model(U.src).ingest(env('transport_request.cancelled', {source_id: o.sid})), 'LOCKED');
        await act(U.sn, id, 'schedule', {pickup_time: pickupAt.toISOString()});
        await act(U.xeca_ops, id, 'assign_hn', {hn_driver: P.hn_drv, hn_arrive_time: new Date(pickupAt.getTime() - 3600 * 1000).toISOString()});
        await act(U.sn_ops, id, 'set_receiver', {receiver: {name: 'Anh Tú', phone: '0912345678'}});
        await act(U.hn, id, 'accept_hn');
        const det = await model(U.hn).detail(id);
        assert.deepEqual(det.lines.map(l => [l.lot, Number(l.qty)]), o.fixed.map(f => [f[1], f[2]]));
        assert.ok(det.actions.includes('pick_up'));
        assert.equal(det.tokhai.status, 'issued');
        assert.equal((await pickUpToClosed(id)).status, S.CLOSED);
    });

    it('D5 (phía máy chủ): app 1.1.0 / 1.1.1 chưa cập nhật — thấy tờ khai "issued" ngay sau báo xuất kho, gửi kèm ảnh loại tokhai vẫn nhận', async () => {
        const o = Object.assign({}, ORDERS[2], {sid: 'VD-3241A', trf: 'TRF.2612.3241A'});
        const id = (await model(U.src).ingest(createdEnv(o))).request_id;
        await toDriverAccepted(id);
        assert.equal((await model(U.hn).detail(id)).tokhai, null);
        await model(U.src).ingest(reportEnv(o, o.fixed));
        assert.equal((await model(U.hn).detail(id)).tokhai.status, 'issued');
        const both = GOODS.concat([{url: '/attachments/it/tokhai.jpg', kind: 'tokhai'}]);
        assert.equal((await pickUpToClosed(id, both)).status, S.CLOSED);
    });

    it('Lilog in tờ khai (tuỳ chọn): dùng đúng số đang có; báo lần 2 cấp lại -A; đơn có báo từ trước khi lên bản thì b7 tự cấp', async () => {
        const o = Object.assign({}, ORDERS[1], {sid: 'VD-3222P', trf: 'TRF.2612.3222P'});
        const id = (await model(U.src).ingest(createdEnv(o))).request_id;
        await toDriverAccepted(id);
        await model(U.src).ingest(reportEnv(o, o.fixed));
        const no = (await tokhaiOf(id))[0].no;
        const p1 = await tokhaiApi.issue(db, U.src, {source_id: o.sid, printed_by: 'thukho.ha'}, {render: fakeRender});
        assert.deepEqual([p1.no, p1.print_no], [no, 1]);
        await model(U.src).ingest(reportEnv(o, [['1282414', 'L1', 149], ['1282414', 'L2', 10], ['1282415', 'L4', 750]], 2));
        assert.deepEqual((await tokhaiOf(id)).map(d => [d.no, d.status]), [[no, 'cancelled'], [`${no}-A`, 'issued']]);
        // Giả lập đơn nhận báo xuất kho TRƯỚC khi lên bản: có báo, chưa có tờ khai.
        await q("DELETE FROM kv_document WHERE request = $1 AND kind = 'tokhai' AND status = 'issued'", [id]);
        assert.equal((await pickUpToClosed(id)).status, S.CLOSED);
        const last = (await tokhaiOf(id)).pop();
        assert.equal(last.status, 'handed_over');
    });

    it('Cấu hình tờ khai còn thiếu: VẪN cấp tờ khai điện tử (hàng không bị chặn), cảnh báo vận hành; bản in chỉ ra khi đã bổ sung, giữ nguyên số', async () => {
        const o = Object.assign({}, ORDERS[1], {sid: 'VD-3222M', trf: 'TRF.2612.3222M'});
        const id = (await model(U.src).ingest(createdEnv(o))).request_id;
        await toDriverAccepted(id);
        const hub = (await q('SELECT hub FROM kv_request WHERE id = $1', [id]))[0].hub;
        const keep = (await q('SELECT receiver_id_no FROM kv_hub WHERE id = $1', [hub]))[0].receiver_id_no;
        await q('UPDATE kv_hub SET receiver_id_no = NULL WHERE id = $1', [hub]);
        try {
            const r = await model(U.src).ingest(reportEnv(o, o.fixed));
            assert.match(r.warnings.join(' '), /còn thiếu thông tin: .*thiếu/);
            const tk = (await tokhaiOf(id))[0];
            assert.equal(tk.status, 'issued');
            assert.ok(tk.data.missing.length >= 1);
            await rejects(tokhaiApi.issue(db, U.src, {source_id: o.sid, printed_by: 'thukho.ha'}, {render: fakeRender}), 'VALIDATION');
            await q('UPDATE kv_hub SET receiver_id_no = $2 WHERE id = $1', [hub, keep]);
            const p = await tokhaiApi.issue(db, U.src, {source_id: o.sid, printed_by: 'thukho.ha'}, {render: fakeRender});
            assert.equal(p.no, tk.no);
            assert.equal((await tokhaiOf(id))[0].data.missing, undefined);
        } finally {
            await q('UPDATE kv_hub SET receiver_id_no = $2 WHERE id = $1', [hub, keep]);
        }
    });
});
