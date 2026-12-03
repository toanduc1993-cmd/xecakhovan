/**
 * Kiểm thử Gói B – Bảng kê tháng trên PostgreSQL thật (YCBS-03 §3.5, SPEC-ycbs03-goi-B §6.2). Không chạy trong `npm test` mặc định.
 *
 *   SA_CONFIG=xeca-test XK_PG_DB=xeca_khovan_test node --test --test-concurrency=1 modules/xeca-khovan/test/it_*.js
 *
 * Chạy tuần tự với it_flow.js (cả hai ghi bảng kv_*). Chỉ xoá dữ liệu do chính tệp này tạo (tiền tố ITS).
 * Tiến trình được đặt giờ quốc tế sau khi nạp config (config ép giờ Việt Nam) để kiểm tiêu chí 4 "máy chủ đặt giờ quốc tế".
 */
const {describe, it, before, after} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const pino = require('pino');

if (!/_test$/.test(process.env.XK_PG_DB || '')){
    throw new Error('Chỉ chạy trên DB có hậu tố _test (đặt XK_PG_DB=xeca_khovan_test)');
}
const config = require('../../../config');
function targetDb(pg){
    if (typeof pg === 'string') return decodeURIComponent(new URL(pg).pathname.replace(/^\//, ''));
    if (pg && pg.connectionString) return targetDb(pg.connectionString);
    return (pg && pg.database) || '';
}
const TARGET_DB = targetDb(config.database.pg);
if (!/_test$/.test(TARGET_DB) || TARGET_DB !== process.env.XK_PG_DB){
    throw new Error(`Từ chối chạy: config trỏ tới DB "${TARGET_DB}", không phải DB test "${process.env.XK_PG_DB}"`);
}
// config/index.js ép Asia/Ho_Chi_Minh — giả lập máy chủ đặt giờ quốc tế cho tiêu chí 4.
process.env.TZ = 'UTC';

const DB = require('../../../core/db');
const billing = require('../lib/billing');
const exporter = require('../lib/statement-export');
const notifier = require('../lib/notifier');
const worker = require('../worker');
const {DEFAULT_ROLES} = require('../lib/roles');
const convert = require('../lib/charge-convert');

const MODELS = ['kv.hub', 'kv.hub.user', 'kv.trip', 'kv.request', 'kv.tariff', 'kv.charge', 'kv.statement', 'kv.statement.feedback'];
const grantsOf = name => DEFAULT_ROLES.find(r => r.name === name).grants;
function user(name, party, perms){
    return {username: name, party_id: party, admin: false, perms, permissions: {get: k => perms.includes(k)}};
}
let db;
const P = {};
const H = {};
const R = {};
let OWNER;
const q = async (sql, params) => (await db.pool.query(sql, params)).rows;
const St = u => db.getModel('kv.statement', {user: u});
const U = {};
const PARTNER_SN = 'ITS Sao Nghệ';
const PARTNER_VM = 'ITS Văn Minh';
const PARTNER_HB = 'ITS Hoà Bình'; // chỉ dùng cho lệnh chuyển đổi
const ITS_PERIODS = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];

/** Lượt phí như recordCharge ghi (giá 1.508 / 1.400 đồng/kg). */
async function charge({request = null, partner, owner = OWNER, kg, at, kind = 'redelivery', note = null}){
    const id = crypto.randomUUID();
    await q(`INSERT INTO kv_charge (id, request, kind, attempt_no, occurred_at, owner, partner, weight_kg, btcom_price, btcom_amount,
            partner_price, partner_amount, period, note, created_by, created_at, updated_at)
         VALUES ($1,$2,$3,1,$4,$5,$6,$7,$12,$8,$13,$9,$10,$11,'its',NOW(),NOW())`,
    [id, request, kind, at, owner, partner, kg, Math.round(kg * 1508), Math.round(kg * 1400), billing.vnPeriod(new Date(at)), note,
        kind === 'adjustment' ? null : 1508, kind === 'adjustment' ? null : 1400]); // dòng điều chỉnh không có đơn giá (addAdjustment)
    return id;
}

async function cleanup(){
    await q("DELETE FROM kv_statement_feedback WHERE statement IN (SELECT id FROM kv_statement WHERE party LIKE 'ITS%' OR period = ANY($1))", [ITS_PERIODS]);
    await q("DELETE FROM kv_statement WHERE party LIKE 'ITS%' OR period = ANY($1) OR party IN (SELECT id::text FROM wh_storer WHERE code = 'ITS_BTCOM')", [ITS_PERIODS]);
    await q("DELETE FROM kv_charge WHERE created_by IN ('its', 'its-convert') OR request IN (SELECT id FROM kv_request WHERE code LIKE 'ITS-%')");
    await q("DELETE FROM kv_checkpoint_line WHERE checkpoint IN (SELECT cp.id FROM kv_checkpoint cp JOIN kv_request r ON r.id = cp.request WHERE r.code LIKE 'ITS-%')");
    await q("DELETE FROM kv_checkpoint WHERE request IN (SELECT id FROM kv_request WHERE code LIKE 'ITS-%')");
    await q("DELETE FROM kv_document WHERE request IN (SELECT id FROM kv_request WHERE code LIKE 'ITS-%')");
    await q("DELETE FROM kv_request_line WHERE request IN (SELECT id FROM kv_request WHERE code LIKE 'ITS-%')");
    await q("DELETE FROM kv_request WHERE code LIKE 'ITS-%'");
    await q("DELETE FROM kv_hub_user WHERE hub IN (SELECT id FROM kv_hub WHERE code LIKE 'ITS_%')");
    await q("DELETE FROM kv_hub WHERE code LIKE 'ITS_%'");
    await q("DELETE FROM wh_storer_user WHERE storer IN (SELECT id FROM wh_storer WHERE code = 'ITS_BTCOM')");
    await q("DELETE FROM wh_storer WHERE code = 'ITS_BTCOM'");
    await q("DELETE FROM res_party WHERE name LIKE 'its\\_%'");
    await q("DELETE FROM res_setting WHERE id = 'xeca-khovan.telegram.ops_group' AND _value = '-100999'");
}

/** Yêu cầu tối thiểu (dữ liệu thử, không qua máy trạng thái). */
async function reqRow(key, hub, status, out, drop, leg = 2, at = '2026-11-17T03:00:00Z'){
    R[key] = (await q(`INSERT INTO kv_request (id, code, leg, status, version, source_system, source_id, owner, hub, source_inv_code, drop_point,
            created_at, updated_at)
        VALUES ($1, $2, $3, $4, 1, 'its', $2, $5, $6, $7, $8, $9, $9) RETURNING id`,
    [crypto.randomUUID(), `ITS-${key}`, leg, status, OWNER, hub, out, JSON.stringify({name: drop}), at]))[0].id;
    return R[key];
}

/**
 * Yêu cầu chặng 1 đã nhập kho trung chuyển: dòng hàng, mốc b12 stock_in (giờ máy chủ = [at]), dòng mốc (số thực nhập), tình trạng dòng,
 * tờ khai và biên bản chênh lệch b12. lines: [{code, qty, uw, stocked, status, reason}]. @returns {{id, kg, at}}
 */
async function stockedIn(key, hub, at, lines, {tokhai, bbcl} = {}){
    const id = await reqRow(key, hub, 'closed', `TRF.2611.${key}`, 'Kho trung chuyển', 1, at);
    const cp = crypto.randomUUID();
    await q(`INSERT INTO kv_checkpoint (id, request, step, action, from_status, to_status, actor, server_time, client_time, late_sync, photos, meta,
            clock_flag, created_at, updated_at)
        VALUES ($1, $2, 12, 'stock_in', 'awaiting_stock_in', 'closed', 'its', $3, NULL, false, '[]', '{}', false, NOW(), NOW())`, [cp, id, at]);
    let kg = 0;
    for (const [i, l] of lines.entries()){
        const lid = crypto.randomUUID();
        await q(`INSERT INTO kv_request_line (id, request, source_line_id, product_code, product_name, unit, qty, weight, unit_weight, sort_order,
                stock_in_status, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $4, 'Bao', $5, $6, $7, $9, $8, NOW(), NOW())`, [lid, id, String(i + 1), l.code, l.qty, l.qty * l.uw, l.uw, l.status, i + 1]);
        await q(`INSERT INTO kv_checkpoint_line (id, checkpoint, request_line, qty, reason, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, NOW(), NOW())`, [crypto.randomUUID(), cp, lid, l.stocked, l.reason || null]);
        kg += l.stocked * l.uw;
    }
    for (const [kind, no, step] of [['tokhai', tokhai, 7], ['bbcl', bbcl, 12]]){
        if (!no) continue;
        await q(`INSERT INTO kv_document (id, request, kind, no, revision, status, step, data, issued_at, created_at, updated_at)
            VALUES ($1, $2, $3, $4, 1, 'issued', $5, '{}', $6, $6, NOW())`, [crypto.randomUUID(), id, kind, no, step, at]);
    }
    return {id, kg: Math.round(kg * 10) / 10, at};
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
    await cleanup();

    OWNER = (await q("INSERT INTO wh_storer (name, code, email) VALUES ('ITS BTCOM', 'ITS_BTCOM', '-') RETURNING id"))[0].id;
    for (const name of ['sn_ops', 'vm_ops', 'btcom_view', 'unassigned']){
        P[name] = (await q('INSERT INTO res_party (name) VALUES ($1) RETURNING id', ['its_' + name]))[0].id;
    }
    for (const [key, partner] of [['SN', PARTNER_SN], ['VM', PARTNER_VM], ['HB', PARTNER_HB], ['NONE', null]]){
        H[key] = (await q(`INSERT INTO kv_hub (id, code, name, partner, active, created_at, updated_at)
            VALUES ($1, $2, $3, $4, true, NOW(), NOW()) RETURNING id`, [crypto.randomUUID(), `ITS_${key}`, `Kho ${key}`, partner]))[0].id;
    }
    await q('INSERT INTO kv_hub_user (id, hub, party, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())', [crypto.randomUUID(), H.SN, P.sn_ops]);
    await q('INSERT INTO kv_hub_user (id, hub, party, created_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())', [crypto.randomUUID(), H.VM, P.vm_ops]);
    await q('INSERT INTO wh_storer_user (storer, party) VALUES ($1, $2)', [OWNER, P.btcom_view]);

    // Kỳ 2026-11 theo cách tính từ 01/12/2026 (SPEC-ycbs03-goi-B §2.7): lượt chính = nhập kho trung chuyển (chặng 1).
    // Sao Nghệ: SN1 nhập 17/11 (dòng dầu hỏng nhập 0), SN3 nhập 23:30 ngày 30/11 giờ Việt Nam; SN2 chặng 2 giao lại lần 2.
    // Văn Minh: VM1 nhập thiếu. Thêm một dòng điều chỉnh của kho chưa có đối tác (bên rỗng).
    const sn1 = await stockedIn('SN1', H.SN, '2026-11-17T03:00:00Z', [
        {code: 'GAO25', qty: 10, uw: 25, stocked: 10, status: 'stocked'},
        {code: 'DAU1L', qty: 10, uw: 12, stocked: 0, status: 'damaged', reason: 'Thùng ướt'}], {tokhai: 'TK-ITS-0001', bbcl: 'BBCL-ITS-0001'});
    await reqRow('SN2', H.SN, 'archived', 'OUT.2611.9002', 'Bưu điện Cửa Lò', 2);
    const sn3 = await stockedIn('SN3', H.SN, '2026-11-30T16:30:00Z', [{code: 'GAO20', qty: 2, uw: 20, stocked: 2, status: 'stocked'}],
        {tokhai: 'TK-ITS-0003'});
    const vm1 = await stockedIn('VM1', H.VM, '2026-11-21T03:00:00Z', [{code: 'GAO25', qty: 5, uw: 25, stocked: 3, status: 'short', reason: 'Thiếu 2 bao'}],
        {tokhai: 'TK-ITS-0101', bbcl: 'BBCL-ITS-0101'});
    assert.deepEqual([sn1.kg, sn3.kg, vm1.kg], [250, 40, 75]);
    await charge({request: R.SN1, partner: PARTNER_SN, kg: sn1.kg, at: sn1.at, kind: 'stock_in'});
    await charge({request: R.SN2, partner: PARTNER_SN, kg: 100.5, at: '2026-11-20T09:00:00Z', kind: 'redelivery'});
    await charge({request: R.SN3, partner: PARTNER_SN, kg: sn3.kg, at: sn3.at, kind: 'stock_in'});
    await charge({request: R.VM1, partner: PARTNER_VM, kg: vm1.kg, at: vm1.at, kind: 'stock_in'});
    await charge({partner: null, kg: 10, at: '2026-11-22T03:00:00Z', kind: 'adjustment', note: 'ITS kho chưa có đối tác'});

    U.sn_ops = user('its_sn_ops', P.sn_ops, grantsOf('XECA - Vận hành đối tác'));
    U.vm_ops = user('its_vm_ops', P.vm_ops, grantsOf('XECA - Vận hành đối tác'));
    U.sn_view = user('its_sn_view', P.sn_ops, grantsOf('XECA - Đối tác xem'));
    U.btcom = user('its_btcom', P.btcom_view, grantsOf('XECA - BTCOM xem'));
    U.billing = user('its_doisoat', null, grantsOf('XECA - Đối soát'));
    U.admin = user('its_quantri', null, grantsOf('XECA - Quản trị'));
    U.unassigned = user('its_unassigned', P.unassigned, grantsOf('XECA - Vận hành đối tác'));
});

after(async () => {
    if (db){
        await cleanup();
        await db.pool.end();
    }
});

const rowsOf = (period, extra = '') => q(`SELECT relation, COALESCE(party, '') AS party, status, total::float8 AS total
    FROM kv_statement WHERE period = $1 ${extra} ORDER BY relation, party`, [period]);

describe('Tiêu chí 4: việc hằng ngày lập bảng kê kỳ trước theo giờ Việt Nam, tự bù, không trùng', () => {
    it('should run in UTC (giả lập máy chủ đặt giờ quốc tế)', () => {
        assert.equal(new Date('2026-11-30T18:30:00Z').getDate(), 30);
        assert.equal(new Date('2026-11-30T18:30:00Z').getHours(), 18);
    });

    it('should draft 2026-11 as Nháp at 01:30 on 01/12/2026 Vietnam time', async () => {
        const res = await worker.runDaily(db, new Date('2026-11-30T18:30:00Z'));
        assert.ok(res.statements.drafted >= 3, JSON.stringify(res.statements));
        const mine = (await rowsOf('2026-11')).filter(s => [PARTNER_SN, PARTNER_VM, String(OWNER), ''].includes(s.party));
        assert.deepEqual(mine.map(s => [s.relation, s.party, s.status]), [
            ['btcom_xeca', String(OWNER), 'draft'],
            ['xeca_partner', '', 'draft'],
            ['xeca_partner', PARTNER_SN, 'draft'],
            ['xeca_partner', PARTNER_VM, 'draft'],
        ]);
        // 390,5 kg × 1.400 đồng của Sao Nghệ (gồm lượt 23:30 ngày 30/11 giờ Việt Nam).
        assert.equal(mine.find(s => s.party === PARTNER_SN).total, Math.round(250 * 1400) + Math.round(100.5 * 1400) + Math.round(40 * 1400));
    });

    it('should not draft twice when run again on 02/12', async () => {
        const before = (await q("SELECT count(*)::int AS n FROM kv_statement WHERE period = '2026-11'"))[0].n;
        const res = await worker.runDaily(db, new Date('2026-12-01T18:30:00Z'));
        assert.equal(res.statements.drafted, 0);
        assert.equal((await q("SELECT count(*)::int AS n FROM kv_statement WHERE period = '2026-11'"))[0].n, before);
    });

    it('should catch up a missed 1st (run on 05/12 drafts October) and only for periods with charges', async () => {
        await charge({request: R.SN1, partner: PARTNER_SN, kg: 5, at: '2026-10-10T03:00:00Z'});
        await worker.runDaily(db, new Date('2026-12-04T18:30:00Z'));
        assert.deepEqual((await rowsOf('2026-10')).map(s => [s.party, s.status]), [[String(OWNER), 'draft'], [PARTNER_SN, 'draft']]);
        assert.deepEqual(await rowsOf('2026-09'), [], 'kỳ không có lượt phí: không lập');
    });

    it('should never touch a closed statement', async () => {
        await q("UPDATE kv_statement SET status = 'closed', closed_at = NOW(), total = 1 WHERE period = '2026-10' AND party = $1", [PARTNER_SN]);
        await worker.runDaily(db, new Date('2026-12-05T18:30:00Z'));
        const sn = (await rowsOf('2026-10')).find(s => s.party === PARTNER_SN);
        assert.deepEqual([sn.status, sn.total], ['closed', 1]);
    });
});

describe('Lập trùng khi ô bên để trống (SPEC-ycbs03-goi-B §2.1)', () => {
    const emptyParty = p => q(`SELECT id, party FROM kv_statement WHERE period = $1 AND relation = 'xeca_partner' AND COALESCE(party, '') = ''`, [p]);

    it('should keep ONE statement when drafting twice in a row for the same period with an empty party', async () => {
        await charge({partner: null, kg: 12, at: '2026-08-12T03:00:00Z'});
        await billing.draftPending(db.pool, new Date('2026-12-02T00:00:00Z'));
        await billing.draftPending(db.pool, new Date('2026-12-02T00:00:00Z'));
        const rows = await emptyParty('2026-08');
        assert.equal(rows.length, 1);
        assert.equal(rows[0].party, '', 'bên rỗng ghi là chuỗi rỗng, không phải NULL');
    });

    it('should keep ONE statement when two runs race (hai bản máy chủ)', async () => {
        await charge({partner: null, kg: 3, at: '2026-06-12T03:00:00Z'});
        await Promise.all([billing.draftPending(db.pool, new Date('2026-12-02T00:00:00Z')), billing.draftPending(db.pool, new Date('2026-12-02T00:00:00Z'))]);
        assert.equal((await emptyParty('2026-06')).length, 1);
    });

    it('should update an old statement whose party is NULL instead of adding a second one', async () => {
        await charge({partner: null, kg: 7, at: '2026-07-12T03:00:00Z'});
        await q(`INSERT INTO kv_statement (id, relation, party, period, status, total, total_kg, created_at, updated_at)
            VALUES ($1, 'xeca_partner', NULL, '2026-07', 'draft', 0, 0, NOW(), NOW())`, [crypto.randomUUID()]);
        await billing.draftPending(db.pool, new Date('2026-12-02T00:00:00Z'));
        await billing.draftPending(db.pool, new Date('2026-12-03T00:00:00Z'));
        const rows = await emptyParty('2026-07');
        assert.equal(rows.length, 1);
        assert.equal(rows[0].party, null, 'dòng cũ giữ nguyên (không vá dữ liệu)');
        assert.equal((await q("SELECT total::float8 AS t FROM kv_statement WHERE id = $1", [rows[0].id]))[0].t, 9800);
    });

    it('should be blocked by the database unique index even if code inserted a duplicate', async () => {
        await assert.rejects(q(`INSERT INTO kv_statement (id, relation, party, period, status, created_at, updated_at)
            VALUES ($1, 'xeca_partner', '', '2026-07', 'draft', NOW(), NOW())`, [crypto.randomUUID()]), e => e.code === '23505');
    });
});

describe('Tiêu chí 1, 2, 6: phạm vi xem và đơn giá theo từng bên', () => {
    it('should show Sao Nghệ ops the November statement: stock-ins (b12) + the 2nd redelivery, total = kg × 1.400', async () => {
        const s = await St(U.sn_ops).summary();
        const nov = s.statements.find(x => x.period === '2026-11');
        assert.deepEqual([nov.relation, nov.party, nov.status], ['xeca_partner', PARTNER_SN, 'draft']);
        const d = await St(U.sn_ops).lines(nov.id);
        assert.deepEqual(d.lines.map(l => [l.code, l.kind, l.occurred_date]), [
            ['ITS-SN1', 'stock_in', '2026-11-17'], ['ITS-SN2', 'redelivery', '2026-11-20'], ['ITS-SN3', 'stock_in', '2026-11-30']]);
        assert.equal(d.total, Math.round((250 + 100.5 + 40) * 1400));
        assert.ok(d.lines.every(l => Number(l.price) === 1400));
        // Dòng nhập kho: số tờ khai, mã phiếu chuyển kho, kho trung chuyển; dòng giao lại: mã phiếu xuất kho, bưu điện nhận.
        assert.deepEqual(d.rows.map(r => [r.kind, r.tokhai_no, r.transfer_code, r.hub_name, r.out_code, r.drop_name]), [
            ['Nhập kho trung chuyển', 'TK-ITS-0001', 'TRF.2611.SN1', 'Kho SN', '', ''],
            ['Giao lại (từ lần 2)', '', '', 'Kho SN', 'OUT.2611.9002', 'Bưu điện Cửa Lò'],
            ['Nhập kho trung chuyển', 'TK-ITS-0003', 'TRF.2611.SN3', 'Kho SN', '', '']]);
    });

    it('should hide every Sao Nghệ row from the second partner, including "Phần thông tin"', async () => {
        const list = await St(U.vm_ops).list();
        assert.ok(list.length > 0);
        assert.ok(list.every(s => s.relation === 'xeca_partner' && s.party === PARTNER_VM));
        const snId = (await St(U.sn_ops).list()).find(s => s.period === '2026-11').id;
        await assert.rejects(St(U.vm_ops).lines(snId), e => e.code === 'NOT_FOUND');
        await assert.rejects(St(U.vm_ops).export_xlsx(snId, {}), e => e.code === 'NOT_FOUND');
        const vm = await St(U.vm_ops).lines(list.find(s => s.period === '2026-11').id);
        assert.deepEqual(vm.info.map(i => [i.code, i.product_code, Number(i.stocked_qty), i.stock_in_status, i.bbcl_no]),
            [['ITS-VM1', 'GAO25', 3, 'short', 'BBCL-ITS-0101']]);
        assert.ok(vm.lines.every(l => !String(l.code || '').startsWith('ITS-SN')));
        const sn = await St(U.sn_ops).lines(snId);
        // Phần thông tin: dòng thiếu / hỏng / hết hạn ở b12 kèm số biên bản chênh lệch — chỉ của kho Sao Nghệ.
        assert.deepEqual(sn.info.map(i => [i.code, i.product_code, Number(i.stocked_qty), i.stock_in_status, i.reason, i.bbcl_no, i.stock_in_date]),
            [['ITS-SN1', 'DAU1L', 0, 'damaged', 'Thùng ướt', 'BBCL-ITS-0001', '2026-11-17']]);
    });

    it('should give the same scope to a "Đối tác xem" account assigned to the hub, and nothing when not assigned', async () => {
        assert.ok((await St(U.sn_view).list()).every(s => s.party === PARTNER_SN));
        assert.deepEqual(await St(U.unassigned).list(), []);
    });

    it('should show BTCOM only its own BTCOM statements: never the 1.400 price', async () => {
        const list = await St(U.btcom).list();
        assert.ok(list.length > 0 && list.every(s => s.relation === 'btcom_xeca' && s.party === String(OWNER)));
        for (const s of list){
            const d = await St(U.btcom).lines(s.id);
            assert.ok(d.lines.every(l => (l.kind === 'adjustment' ? l.price == null : Number(l.price) === 1508)), 'chỉ đơn giá BTCOM');
            assert.ok(d.lines.every(l => Object.values(l).every(x => Number(x) !== 1400)), 'không ô nào mang đơn giá 1.400');
        }
        const tariffs = await db.getModel('kv.tariff', {user: U.btcom}).list();
        assert.ok(tariffs.every(t => t.relation === 'btcom_xeca'));
    });

    it('should never show the 1.508 price to a partner account', async () => {
        for (const s of await St(U.sn_ops).list()){
            const d = await St(U.sn_ops).lines(s.id);
            assert.ok(d.lines.every(l => (l.kind === 'adjustment' ? l.price == null : Number(l.price) === 1400)), 'chỉ đơn giá đối tác');
            assert.ok(d.lines.every(l => Object.values(l).every(x => Number(x) !== 1508)), 'không ô nào mang đơn giá 1.508');
        }
        const tariffs = await db.getModel('kv.tariff', {user: U.sn_ops}).list();
        assert.ok(tariffs.every(t => t.relation === 'xeca_partner'));
    });

    it('should let only Đối soát see the empty-party statement; Quản trị sees nothing', async () => {
        assert.ok((await St(U.billing).list()).some(s => s.period === '2026-11' && s.party === ''));
        assert.deepEqual(await St(U.admin).list(), []);
        const named = (await St(U.billing).summary()).statements.find(s => s.period === '2026-11' && s.party === '');
        assert.equal(named.party_name, 'Chưa xác định đối tác');
    });
});

describe('Tiêu chí 3: kỳ tạm tính của tháng hiện tại', () => {
    it('should show a just-recorded charge in the provisional period after one refresh run (every 2 minutes ≤ 5 minutes)', async () => {
        assert.ok(worker.STATEMENT_REFRESH_MS <= 5 * 60 * 1000);
        const now = new Date();
        const id = await charge({request: R.SN1, partner: PARTNER_SN, kg: 33, at: now.toISOString()});
        await worker.runStatementRefresh(db, now);
        const s = await St(U.sn_ops).summary();
        assert.equal(s.current_period, billing.vnPeriod(now));
        const cur = s.statements.find(x => x.period === s.current_period);
        assert.equal(cur.status, 'provisional');
        const d = await St(U.sn_ops).lines(cur.id);
        assert.ok(d.lines.some(l => l.charge === id));
    });

    it('should refuse to close, confirm or dispute the provisional statement', async () => {
        const cur = (await St(U.billing).list()).find(s => s.status === 'provisional' && s.party === PARTNER_SN);
        await assert.rejects(St(U.billing).close(cur.id), e => e.code === 'INVALID_TRANSITION');
        await assert.rejects(St(U.sn_ops).confirm(cur.id), e => e.code === 'INVALID_TRANSITION');
        await assert.rejects(St(U.sn_ops).feedback(cur.id, [{status: 'dispute', note: 'x'}]), e => e.code === 'INVALID_TRANSITION');
    });

    it('should not block a reader while the summary view refreshes (REFRESH ... CONCURRENTLY)', async () => {
        const reader = await db.pool.connect();
        try {
            await reader.query('BEGIN');
            await reader.query('SELECT count(*) FROM kv_mv_charge_month'); // giữ khoá đọc tới khi kết thúc giao dịch
            const t0 = Date.now();
            assert.equal(await billing.refreshMv(db.pool, {wait: true}), true);
            assert.ok(Date.now() - t0 < 5000, 'làm mới không phải chờ người đọc');
            await reader.query('SELECT count(*) FROM kv_mv_charge_month');
        } finally {
            await reader.query('ROLLBACK');
            reader.release();
        }
    });
});

describe('Tiêu chí 5: tệp Excel khớp màn hình; chốt bảng kê gửi Telegram', () => {
    it('should export exactly the screen rows (filtered and unfiltered) with the same total row', async (t) => {
        const id = (await St(U.sn_ops).list()).find(s => s.period === '2026-11').id;
        const filtered = await St(U.sn_ops).lines(id, {from: '2026-11-18', kind: 'redelivery'});
        assert.equal(filtered.lines.length, 1);
        const Cell = exporter.loadAspose();
        if (!Cell){
            t.skip('aspose.cells.node chỉ chạy trên Linux x64 — chạy trong vùng chứa (SPEC-ycbs03-goi-B §6.3)');
            return;
        }
        for (const f of [{from: '2026-11-18', kind: 'redelivery'}, {}]){
            const screen = await St(U.sn_ops).lines(id, f);
            const out = await St(U.sn_ops).export_xlsx(id, f);
            assert.equal(out.file_name, 'bang-ke-doi-tac-2026-11.xlsx');
            const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'its-')), out.file_name);
            fs.writeFileSync(file, out.buffer);
            const cells = new Cell.Workbook(file).getWorksheets().get(0).getCells();
            const v = (r, c) => cells.get(r, c).getStringValue();
            const n = (r, c) => cells.get(r, c).getDoubleValue();
            // Màn hình hiện screen.columns / screen.rows — so từng ô với tệp.
            screen.columns.forEach((c, j) => assert.equal(v(3, j), c.label));
            screen.rows.forEach((r, i) => screen.columns.forEach((c, j) => {
                const want = r[c.key];
                if (want == null || want === '') return assert.equal(v(4 + i, j), '', `${c.key} dòng ${i} để trống`);
                if (c.numeric) return assert.equal(n(4 + i, j), want, `${c.key} dòng ${i}`);
                return assert.equal(v(4 + i, j), String(want), `${c.key} dòng ${i}`);
            }));
            const tr = 4 + screen.rows.length;
            const col = key => screen.columns.findIndex(c => c.key === key);
            assert.equal(v(tr, 0), `Tổng cộng: ${screen.count} lượt`);
            assert.equal(n(tr, col('weight_kg')), screen.total_kg);
            assert.equal(n(tr, col('amount')), screen.total);
            assert.equal(v(tr + 1, 0), `Bằng chữ: ${screen.total_words}`);
            for (let r = 0; r <= tr + 1; r++){
                for (let c = 0; c < screen.columns.length; c++) assert.notEqual(v(r, c), '1508', 'tệp của đối tác không có đơn giá BTCOM');
            }
        }
    });

    it('should close a draft (billing) and send the Telegram message to XECA + the partner hub group', async () => {
        await q("INSERT INTO res_setting (id, name, _value, category, module, datatype) VALUES ('xeca-khovan.telegram.ops_group', 'x', '-100999', 'xeca-khovan', 'xeca-khovan', 'string') ON CONFLICT (id) DO NOTHING");
        await q("UPDATE kv_hub SET telegram_chat = '-100777' WHERE id = $1", [H.SN]);
        const st = (await St(U.billing).list()).find(s => s.period === '2026-11' && s.party === PARTNER_SN);
        const closed = await St(U.billing).close(st.id);
        assert.equal(closed.status, 'closed');
        const row = (await q('SELECT * FROM kv_statement WHERE id = $1', [st.id]))[0];
        const sent = [];
        const res = await notifier.notifyStatementClosed(db, Object.assign({party_name: PARTNER_SN}, row), {provider: {send: async m => sent.push(m)}});
        assert.equal(res.sent, sent.length);
        assert.ok(sent.some(m => m.channel_id === '-100777'), 'nhóm của kho Sao Nghệ');
        assert.match(sent[0].message, /kỳ 11\/2026/);
        assert.match(sent[0].message, /Hạn phản hồi/);
        // Sau khi chốt: Vận hành đối tác xác nhận được.
        assert.equal((await St(U.sn_ops).confirm(st.id)).status, 'confirmed');
    });
});

describe('Lệnh chuyển đổi lượt phí cũ sang cách tính từ 01/12/2026 (SPEC-ycbs03-goi-B §2.7)', () => {
    const F = {};
    const pick = r => ({n: r.n, kg: r.kg, amount: r.amount});
    const hb = (res, which, period) => pick(convert.compare(res.before, res.after)
        .find(r => r.relation === 'xeca_partner' && r.party === PARTNER_HB && r.period === period)[which]);
    async function run(apply){
        const client = await db.pool.connect();
        try {
            await client.query('BEGIN');
            const res = await convert.convert(client, {by: 'its-convert'});
            await client.query(apply ? 'COMMIT' : 'ROLLBACK');
            return res;
        } catch (e){
            await client.query('ROLLBACK').catch(() => {});
            throw e;
        } finally {
            client.release();
        }
    }
    const count = async () => (await q('SELECT count(*)::int AS n FROM kv_charge'))[0].n;

    before(async () => {
        // Đối tác riêng "ITS Hoà Bình": nhập kho theo cách cũ (chưa có lượt nhập kho), lượt giao thành công cũ ở bước 18.
        F.cv1 = await stockedIn('CV1', H.HB, '2026-11-30T16:30:00Z', [ // 23:30 ngày 30/11 giờ Việt Nam: nhập thiếu + một dòng hỏng
            {code: 'GAO25', qty: 10, uw: 25, stocked: 8, status: 'short'}, {code: 'DAU1L', qty: 4, uw: 12, stocked: 0, status: 'damaged'}]);
        // CV2: nhập kho 18/11 tại kho Sao Nghệ — kỳ 11/2026 của Sao Nghệ đã được Đối soát chốt ở bài trước -> bỏ qua.
        F.cv2 = await stockedIn('CV2', H.SN, '2026-11-18T03:00:00Z', [{code: 'GAO25', qty: 2, uw: 25, stocked: 2, status: 'stocked'}]);
        F.cv3 = await stockedIn('CV3', H.HB, '2026-11-25T03:00:00Z', [{code: 'GAO25', qty: 2, uw: 25, stocked: 0, status: 'expired'}]);
        // Mốc 01/11/2026 00:00 giờ Việt Nam (quyết định 03/12/2026, trước đó 17/11): CV0 nhập đúng 00:00 ngày 01/11 -> có lượt, kỳ 11/2026;
        // CV4 nhập 10/11 (trước mốc cũ 17/11) -> có lượt; CVP nhập 23:59:59 ngày 31/10 -> ngoài diện chuyển đổi (không tạo, không vào danh sách bỏ qua).
        F.cv0 = await stockedIn('CV0', H.HB, '2026-10-31T17:00:00Z', [{code: 'GAO25', qty: 2, uw: 25, stocked: 2, status: 'stocked'}]);
        F.cv4 = await stockedIn('CV4', H.HB, '2026-11-10T03:00:00Z', [{code: 'GAO25', qty: 4, uw: 25, stocked: 4, status: 'stocked'}]);
        F.cvp = await stockedIn('CVP', H.HB, '2026-10-31T16:59:59Z', [{code: 'GAO25', qty: 2, uw: 25, stocked: 2, status: 'stocked'}]);
        await reqRow('DLR1', H.HB, 'archived', 'OUT.2611.9901', 'Bưu điện Hoà Bình', 2);
        F.dl1 = await charge({request: R.DLR1, partner: PARTNER_HB, kg: 450, at: '2026-11-26T03:00:00Z', kind: 'delivered'});
        F.dl2 = await charge({request: R.DLR1, partner: PARTNER_HB, kg: 30, at: '2026-10-26T03:00:00Z', kind: 'delivered'});
        // Kỳ 10/2026 của Hoà Bình đã chốt: không được đụng.
        await q(`INSERT INTO kv_statement (id, relation, party, period, status, total, total_kg, closed_at, created_at, updated_at)
            VALUES ($1, 'xeca_partner', $2, '2026-10', 'closed', 42000, 30, NOW(), NOW(), NOW())`, [crypto.randomUUID(), PARTNER_HB]);
    });

    it('should only compute in dry-run: nothing written, report counts / skipped / totals before and after', async () => {
        const n0 = await count();
        const res = await run(false);
        assert.equal(await count(), n0, 'chạy thử không ghi');
        assert.ok(res.created >= 1 && res.voided >= 1);
        const mine = res.skipped.filter(x => /^ITS-(CV|DLR)/.test(x.code || '')).map(x => [x.code, x.kind, x.period, x.reason]).sort();
        assert.deepEqual(mine, [
            ['ITS-CV2', 'stock_in', '2026-11', 'kỳ đã chốt'],
            ['ITS-CV3', 'stock_in', '2026-11', 'khối lượng nhập kho bằng 0'],
            ['ITS-DLR1', 'delivered', '2026-10', 'kỳ đã chốt'],
        ]);
        // Hoà Bình kỳ 11: trước = giao thành công 450 kg; sau = nhập kho CV1 8 × 25 = 200 kg (dòng hỏng không tính) + CV0 50 kg + CV4 100 kg.
        assert.deepEqual(hb(res, 'before', '2026-11'), {n: 1, kg: 450, amount: 630000});
        assert.deepEqual(hb(res, 'after', '2026-11'), {n: 3, kg: 350, amount: 490000});
        assert.deepEqual(hb(res, 'before', '2026-10'), hb(res, 'after', '2026-10'), 'kỳ đã chốt giữ nguyên');
        // Tổng lượt nhập kho kỳ 11 sau chuyển đổi = lượt đã có trước + lượt tạo mới (đối chiếu với số thực nhập trước khi ghi thật).
        const nov = res.stockIns.find(r => r.period === '2026-11');
        const had = (await q(`SELECT count(*)::int AS n FROM kv_charge WHERE kind = 'stock_in' AND period = '2026-11'`))[0].n;
        assert.equal(nov.n, had + res.created);
    });

    it('should apply: stock-in charge from the b12 checkpoint in the right period, void (not delete) the old delivered charge', async () => {
        await run(true);
        const cv1 = await q('SELECT kind, weight_kg::float8 AS kg, period, btcom_amount::float8 AS b, partner_amount::float8 AS p, created_by, note FROM kv_charge WHERE request = $1', [F.cv1.id]);
        // Không ghi chú (hiện trên bảng kê gửi đối tác / BTCOM); dấu vết ở created_by.
        assert.deepEqual(cv1, [{kind: 'stock_in', kg: 200, period: '2026-11', b: 301600, p: 280000, created_by: 'its-convert', note: null}]);
        const made = await q(`SELECT r.code, c.weight_kg::float8 AS kg, c.period FROM kv_charge c JOIN kv_request r ON r.id = c.request
            WHERE c.request = ANY($1) AND c.kind = 'stock_in' ORDER BY r.code`, [[F.cv0.id, F.cv4.id]]);
        assert.deepEqual(made, [{code: 'ITS-CV0', kg: 50, period: '2026-11'}, {code: 'ITS-CV4', kg: 100, period: '2026-11'}]);
        for (const k of ['cvp', 'cv2', 'cv3']){
            assert.equal((await q('SELECT count(*)::int AS n FROM kv_charge WHERE request = $1', [F[k].id]))[0].n, 0, k);
        }
        const voids = await q("SELECT voids, period, weight_kg::float8 AS kg, note, created_by FROM kv_charge WHERE kind = 'void' AND voids = ANY($1)", [[F.dl1, F.dl2]]);
        assert.deepEqual(voids.map(v => [v.voids, v.period, v.kg, v.created_by]), [[F.dl1, '2026-11', 0, 'its-convert']]);
        assert.match(voids[0].note, /giao thành công không còn tính phí/);
        const old = await q('SELECT kind, weight_kg::float8 AS kg FROM kv_charge WHERE id = $1', [F.dl1]);
        assert.deepEqual(old, [{kind: 'delivered', kg: 450}], 'lượt cũ giữ nguyên, không xoá, không sửa');
    });

    it('should give the same result when run twice: no new stock-in, no new void', async () => {
        const n0 = await count();
        const res = await run(true);
        assert.deepEqual([res.created, res.voided], [0, 0]);
        assert.equal(await count(), n0);
        assert.deepEqual(res.before, res.after);
        assert.equal((await q("SELECT count(*)::int AS n FROM kv_charge WHERE request = $1 AND kind = 'stock_in'", [F.cv1.id]))[0].n, 1);
    });

    it('should drop voided charges from the summary view and update the open statement totals', async () => {
        await billing.draftPending(db.pool, new Date('2026-12-02T00:00:00Z'));
        assert.equal((await q('SELECT count(*)::int AS n FROM kv_mv_charge_month WHERE charge = $1', [F.dl1]))[0].n, 0);
        const st = await q("SELECT status, total::float8 AS total FROM kv_statement WHERE relation = 'xeca_partner' AND party = $1 ORDER BY period", [PARTNER_HB]);
        assert.deepEqual(st, [{status: 'closed', total: 42000}, {status: 'draft', total: 490000}]);
    });
});
