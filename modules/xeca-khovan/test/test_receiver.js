/**
 * YCBS-03 đợt 3, Gói D — khối người nhận theo người xem, chặn nhận việc khi thiếu người nhận, sự kiện đổi người nhận (lib/receiver.js,
 * lib/ingest.js handleReceiverUpdated). Đặc tả: docs/xeca/spec/SPEC-ycbs03-dot3-goi-D-nguoi-nhan.md.
 * Tệp mẫu sự kiện do gói integ-XECA sinh: test/fixtures/dot3-goi-d/ (gói: test/test_receiver_update.js).
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = require('../lib/receiver');
const sm = require('../lib/state-machine');
const ingest = require('../lib/ingest');
const {assertValid} = require('../lib/validators');

const parties = new Map([[19, {name: 'Nguyễn Văn Hải (XECA)', mobile: '0901000019'}], [20, {name: 'Phạm Văn Đức (Sao Nghệ)', mobile: '0901000020'}]]);
const HUB = {name: 'Kho Nghi Lộc', address: 'Nghi Lộc, Nghệ An', station_name: 'Bến xe Bắc Vinh', receiver_name: 'Chị Mai', receiver_phone: '0238000111'};
const leg1 = o => Object.assign({id: 'r1', leg: 1, status: sm.S.HN_ACCEPTED, hn_driver: 19, sn_driver: 20, receiver_name: 'Anh Nam (BTCOM nhập)',
    receiver_phone: '0912000000', pickup_time: '2026-12-05T02:00:00.000Z'}, o);
const leg2 = o => Object.assign({id: 'r2', leg: 2, status: sm.S.ASSIGNED, drop_point: {name: 'Bưu điện TP Vinh', address: '2 Nguyễn Thị Minh Khai',
    contact_name: 'Lê Văn Nam', contact_phone: '0912345678'}, receiver_note: 'Giờ hành chính'}, o);
const ctx = o => Object.assign({parties, hub: HUB, roles: []}, o);

describe('Gói D — khối người nhận theo người xem (6.2.1–6.2.3)', () => {
    it('tiêu chí 1: cùng đơn chặng 1 — tài xế XECA thấy tài xế đối tác nhận tại bến, tài xế đối tác thấy kho trung chuyển và người giao', () => {
        const xeca = R.build(leg1(), ctx({roles: [sm.ROLE.DRV_HN]}));
        assert.deepEqual([xeca.receiver.kind, xeca.receiver.name, xeca.receiver.phone, xeca.receiver.address], ['partner_driver', 'Phạm Văn Đức (Sao Nghệ)', '0901000020', 'Bến xe Bắc Vinh']);
        const doitac = R.build(leg1(), ctx({roles: [sm.ROLE.DRV_SN]}));
        assert.deepEqual([doitac.receiver.kind, doitac.receiver.name, doitac.receiver.person, doitac.receiver.phone], ['hub', 'Kho Nghi Lộc', 'Chị Mai', '0238000111']);
        assert.deepEqual([doitac.deliverer.name, doitac.deliverer.phone], ['Nguyễn Văn Hải (XECA)', '0901000019']);
    });

    it('chặng 1 chưa gán tài xế đối tác: người nhận BTCOM nhập ở bước 1', () => {
        const b = R.build(leg1({sn_driver: null}), ctx({roles: [sm.ROLE.DRV_HN]}));
        assert.deepEqual([b.receiver.kind, b.receiver.name, b.receiver.phone, b.missing], ['btcom_input', 'Anh Nam (BTCOM nhập)', '0912000000', false]);
        assert.equal(R.build(leg1({sn_driver: null, receiver_phone: null}), ctx({roles: [sm.ROLE.DRV_HN]})).missing, true);
    });

    it('tiêu chí 2: chặng 2 — tài xế đối tác thấy họ tên, số điện thoại người nhận tại bưu điện', () => {
        const b = R.build(leg2(), ctx({roles: [sm.ROLE.DRV_SN]}));
        assert.deepEqual([b.receiver.kind, b.receiver.name, b.receiver.phone, b.receiver.note], ['post', 'Lê Văn Nam', '0912345678', 'Giờ hành chính']);
    });

    it('tiêu chí 3 (máy chủ): đơn đóng -> tài xế không còn nhận số điện thoại', () => {
        const b = R.build(leg2({status: sm.S.COMPLETED}), ctx({roles: [sm.ROLE.DRV_SN]}));
        assert.equal('phone' in b.receiver, false);
        assert.equal(b.phone_visible, false);
    });

    it('số điện thoại theo quyền: Vận hành XECA thấy; Vận hành đối tác chỉ khi bật thiết lập riêng', () => {
        assert.equal(R.build(leg2(), ctx({isXecaOps: true})).receiver.phone, '0912345678');
        assert.equal('phone' in R.build(leg2(), ctx({isPartnerOps: true})).receiver, false);
        assert.equal(R.build(leg2(), ctx({isPartnerOps: true, partnerOpsPhone: true})).receiver.phone, '0912345678');
        assert.equal('phone' in R.build(leg1(), ctx({})).receiver, false, 'không phải người được gán, không phải vận hành');
    });
});

/** pg giả cho thiết lập + bảng. */
function client(settings, rows = {}){
    const calls = [];
    return {calls, query: async (sql, p) => {
        const s = sql.replace(/\s+/g, ' ').trim();
        calls.push({s, p});
        if (s.startsWith('SELECT _value FROM res_setting')) return {rows: p[0] in settings ? [{_value: settings[p[0]]}] : []};
        if (s.startsWith('SELECT id, name, mobile FROM res_party')) return {rows: [...parties].filter(([id]) => p[0].includes(id)).map(([id, v]) => Object.assign({id}, v))};
        if (s.startsWith('SELECT receiver_name, receiver_phone FROM kv_request')) return {rows: [rows.req || {}]};
        return {rows: []};
    }};
}

describe('Gói D — thiếu người nhận: cảnh báo, từ ngày chặn thì chặn nhận việc (6.2.4)', () => {
    const on = {'xeca-khovan.receiver.enabled': 'true', 'xeca-khovan.receiver.block_from': '2026-12-18'};
    const missing = leg1({sn_driver: null});
    it('trước ngày chặn / không đặt ngày / tắt: không chặn', async () => {
        assert.equal(await R.acceptBlock(client(on, {req: {receiver_name: null, receiver_phone: null}}), missing, new Date('2026-12-17T10:00:00Z')), null);
        assert.equal(await R.acceptBlock(client({'xeca-khovan.receiver.enabled': 'true'}, {req: {}}), missing, new Date('2027-01-01T00:00:00Z')), null);
        assert.equal(await R.acceptBlock(client({'xeca-khovan.receiver.block_from': '2026-12-18'}, {req: {}}), missing, new Date('2027-01-01T00:00:00Z')), null);
    });
    it('từ ngày chặn (giờ Việt Nam): thiếu thì chặn kèm lý do; có tài xế đối tác thì không chặn', async () => {
        const msg = await R.acceptBlock(client(on, {req: {receiver_name: null, receiver_phone: null}}), missing, new Date('2026-12-17T17:30:00Z'));
        assert.match(msg, /^Chưa có người nhận tại bến .* \(chặn từ 2026-12-18\)$/);
        assert.equal(await R.acceptBlock(client(on, {req: {}}), leg1(), new Date('2026-12-20T00:00:00Z')), null);
    });
    it('lùi ngày chặn: báo nhóm Telegram XECA một lần; đặt lần đầu hoặc kéo sớm hơn thì chỉ ghi lại', async () => {
        const sent = [];
        const saved = {};
        const run = async (cur, seen) => R.notifyBlockDate(client({'xeca-khovan.receiver.block_from': cur, 'xeca-khovan.receiver.block_from_notified': seen}),
            async t => sent.push(t), async (id, v) => { saved[id] = v; });
        assert.deepEqual(await run('2026-12-18', '-'), {notified: false, from: null, to: '2026-12-18'});
        assert.deepEqual(await run('2026-12-25', '2026-12-18'), {notified: true, from: '2026-12-18', to: '2026-12-25'});
        assert.deepEqual(await run('2026-12-25', '2026-12-25'), {skipped: true});
        assert.deepEqual(sent, ['Ngày bắt đầu chặn nhận việc khi thiếu người nhận được lùi từ 2026-12-18 sang 2026-12-25']);
        assert.equal(saved['xeca-khovan.receiver.block_from_notified'], '2026-12-25');
    });
    it('transition gọi chặn ở đúng bước tài xế XECA nhận việc (accept_hn)', () => {
        const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'transition.js'), 'utf8');
        assert.match(src, /if \(action === 'accept_hn'\)\{\n\s+const blocked = await receiverLib\.acceptBlock\(client, req, now\);/);
    });
});

describe('Gói D — sự kiện đổi người nhận (tệp mẫu gói sinh) (6.2.5, tiêu chí 4)', () => {
    const env = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'dot3-goi-d', 'receiver_updated.json'), 'utf8'));
    function world(req){
        const st = {req: Object.assign({source_system: 'lilog-btcom', source_id: '77', code: 'KV2-THU-D', version: 3}, req), cps: []};
        return {st, client: {query: async (sql, p) => {
            const s = sql.replace(/\s+/g, ' ').trim();
            if (s.startsWith('SELECT * FROM kv_request WHERE source_system')) return {rowCount: 1, rows: [Object.assign({}, st.req)]};
            if (s.startsWith('UPDATE kv_request SET drop_point')){ Object.assign(st.req, {drop_point: JSON.parse(p[1]), receiver_note: p[2] ?? st.req.receiver_note, receiver_changed_at: 'now'}); return {rowCount: 1}; }
            if (s.startsWith('INSERT INTO kv_checkpoint')){ st.cps.push({step: p[2], action: p[3], from: p[4], to: p[5], meta: JSON.parse(p[8])}); return {rowCount: 1}; }
            throw new Error('SQL lạ: ' + s.slice(0, 60));
        }}};
    }
    it('dữ liệu qua kiểm nhận; ở bước 16: đổi người nhận, trạng thái giữ nguyên, nhật ký trước / sau, báo tài xế', async () => {
        assertValid('ingest', env);
        const w = world(leg2({status: sm.S.ASSIGNED}));
        const r = await ingest.handleReceiverUpdated(w.client, env, {username: 'demo.lilog'});
        assert.equal(r.status, sm.S.ASSIGNED, 'trạng thái giữ nguyên');
        assert.deepEqual([w.st.req.drop_point.contact_name, w.st.req.drop_point.contact_phone, w.st.req.receiver_note], ['Trần Thị Hoa', '0987654321', 'Gọi trước 15 phút']);
        assert.deepEqual([w.st.cps[0].action, w.st.cps[0].from, w.st.cps[0].to, w.st.cps[0].meta.before.name, w.st.cps[0].meta.after.name],
            ['receiver_updated', sm.S.ASSIGNED, sm.S.ASSIGNED, 'Lê Văn Nam', 'Trần Thị Hoa']);
        assert.deepEqual(r.notify, {step: 14, action: 'receiver_updated'});
    });
    it('đơn đã đóng: từ chối (LOCKED)', async () => {
        const w = world(leg2({status: sm.S.COMPLETED}));
        await assert.rejects(ingest.handleReceiverUpdated(w.client, env, {username: 'x'}), e => e.code === 'LOCKED');
    });
    it('thông báo đẩy: mọi tài xế đang giữ đơn nhận "Người nhận đã thay đổi"', () => {
        const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'notifier.js'), 'utf8');
        assert.match(src, /if \(n\.action === 'receiver_updated'\)\{\n\s+for \(const party of \[req\.hn_driver, req\.sn_driver, trip && trip\.driver\]/);
        assert.match(src, /const body = 'Người nhận đã thay đổi — mở đơn để xem';/);
    });
});

// Tệp mẫu cho ứng dụng (App-drive test/fixtures/dot3-goi-d/receiver_blocks.json — kiểm thử ứng dụng receiver_test.dart đọc tệp này).
// XK_WRITE_FIXTURES=1 XK_APP_DIR=<App-drive> thì ghi; có mã ứng dụng cạnh XECA thì so khớp; không có thì bỏ qua.
describe('Gói D — tệp mẫu khối người nhận cho ứng dụng', () => {
    const appDir = process.env.XK_APP_DIR || path.resolve(__dirname, '../../../../App-drive');
    const F = path.join(appDir, 'test', 'fixtures', 'dot3-goi-d', 'receiver_blocks.json');
    const changed = '2026-12-04T03:00:00.000Z';
    const blocks = () => ({
        leg1_xeca_driver: R.build(leg1({receiver_changed_at: changed}), ctx({roles: [sm.ROLE.DRV_HN]})),
        leg1_partner_driver: R.build(leg1(), ctx({roles: [sm.ROLE.DRV_SN]})),
        leg1_missing: R.build(leg1({sn_driver: null, receiver_phone: null}), ctx({roles: [sm.ROLE.DRV_HN]})),
        leg2_post: R.build(leg2({receiver_changed_at: changed}), ctx({roles: [sm.ROLE.DRV_SN]})),
        leg2_closed: R.build(leg2({status: sm.S.COMPLETED}), ctx({roles: [sm.ROLE.DRV_SN]})),
    });
    it('tệp mẫu của ứng dụng khớp đúng hàm máy chủ', {skip: !process.env.XK_WRITE_FIXTURES && !fs.existsSync(F) && 'không có mã ứng dụng cạnh XECA'}, () => {
        if (process.env.XK_WRITE_FIXTURES){
            fs.mkdirSync(path.dirname(F), {recursive: true});
            fs.writeFileSync(F, JSON.stringify(blocks(), null, 2) + '\n');
        }
        assert.deepEqual(JSON.parse(fs.readFileSync(F, 'utf8')), blocks());
    });
});
