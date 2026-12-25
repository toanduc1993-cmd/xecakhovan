/**
 * ycbs03.4 — người nhận tại bến = tài xế đối tác được gán (anh Toàn quyết 25/12/2026). Nguồn duy nhất: hồ sơ res_party.name / mobile.
 * Kiểm thử thuần (không CSDL): bước 3 / đổi tài xế / bước 6, khai số (quyền ở máy chủ), cập nhật đơn đang chờ, Lilog gửi lại không ghi đè.
 */
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const sm = require('../lib/state-machine');
const rcv = require('../lib/station-receiver');

const NOW = new Date('2026-12-25T08:00:00+07:00');
const deps = extra => Object.assign({lines: [], ref_qty: new Map(), drivers_ok: true, now: NOW}, extra);
const run = (action, req, input, d) => {
    const a = sm.getAction(1, action);
    return a.guard(Object.assign({leg: 1, status: a.from[0], meta: {}}, req), input, d);
};
const HOA = {party: 43, name: 'Lê Văn Hoà', phone: '0912345678', has_mobile: true};
const NOPHONE = {party: 44, name: 'Trần Minh', phone: '', has_mobile: false};

describe('Người nhận tại bến — bước 3 xác nhận và đổi tài xế', () => {
    it('tài xế có số: ghi người nhận từ hồ sơ, bỏ qua họ tên / số nơi gọi cũ còn gửi', () => {
        const r = run('confirm', {}, {sn_driver: 43, receiver: {name: 'Người khác', phone: '0987654321', note: 'Cổng sau'}},
            deps({sn_profile: HOA}));
        assert.deepEqual(r.errors, []);
        assert.equal(r.patch.sn_driver, 43);
        assert.equal(r.patch.receiver_name, 'Lê Văn Hoà');
        assert.equal(r.patch.receiver_phone, '0912345678');
        assert.equal(r.patch.receiver_note, 'Cổng sau', 'ghi chú vẫn nhận');
        assert.ok(r.patch.receiver_changed_at);
    });

    it('tài xế chưa có số (hoặc số sai định dạng): từ chối, câu nói cách khai số', () => {
        const msg = 'Tài xế Trần Minh chưa có số điện thoại. Khai số cho tài xế này trước (chỉ khai một lần).';
        assert.deepEqual(run('confirm', {}, {sn_driver: 44}, deps({sn_profile: NOPHONE})).errors, [msg]);
        assert.deepEqual(run('reassign_sn', {}, {sn_driver: 44}, deps({sn_profile: NOPHONE})).errors, [msg]);
        // Người không phải tài xế của kho: báo lỗi đó trước, không nói chuyện số.
        const e = run('confirm', {}, {sn_driver: 44}, deps({drivers_ok: false, sn_profile: NOPHONE})).errors;
        assert.equal(e.length, 1);
        assert.match(e[0], /không phải Tài xế đối tác/);
    });

    it('đổi tài xế: thay cả tên lẫn số, không giữ số của người cũ; bỏ giờ nhận đã chốt như trước', () => {
        const r = run('reassign_sn', {sn_driver: 44, receiver_name: 'Trần Minh', receiver_phone: '0900000001'}, {sn_driver: 43},
            deps({sn_profile: HOA}));
        assert.deepEqual(r.errors, []);
        assert.deepEqual([r.patch.sn_driver, r.patch.receiver_name, r.patch.receiver_phone, r.patch.pickup_time], [43, 'Lê Văn Hoà', '0912345678', null]);
    });

    it('"Người nhận tại bến" (set_receiver) của đơn đã gán tài xế: không sửa tay họ tên / số', () => {
        const r = run('set_receiver', {sn_driver: 43}, {receiver: {name: 'Người khác', phone: '0987654321', note: 'Gọi trước 30 phút'}}, deps());
        assert.deepEqual(r.errors, []);
        assert.equal(r.patch.receiver_name, undefined);
        assert.equal(r.patch.receiver_phone, undefined);
        assert.equal(r.patch.receiver_note, 'Gọi trước 30 phút');
    });
});

describe('Người nhận tại bến — bước 6 tài xế XECA nhận việc', () => {
    it('đơn cũ thiếu người nhận: tự lấy từ hồ sơ tài xế đối tác rồi cho nhận việc', () => {
        const r = run('accept_hn', {sn_driver: 43}, {}, deps({sn_profile: HOA}));
        assert.deepEqual(r.errors, []);
        assert.equal(r.patch.receiver_name, 'Lê Văn Hoà');
        assert.equal(r.patch.receiver_phone, '0912345678');
    });
    it('hồ sơ vừa sửa (màn Parties): bước 6 lấy số mới', () => {
        const r = run('accept_hn', {sn_driver: 43, receiver_name: 'Lê Văn Hoà', receiver_phone: '0900000001'}, {}, deps({sn_profile: HOA}));
        assert.equal(r.patch.receiver_phone, '0912345678');
    });
    it('người nhận đã đúng hồ sơ: không ghi lại, không dời "lúc đổi người nhận" (ứng dụng sẽ báo nhầm "Người nhận đã thay đổi")', () => {
        const r = run('accept_hn', {sn_driver: 43, receiver_name: 'Lê Văn Hoà', receiver_phone: '0912345678'}, {}, deps({sn_profile: HOA}));
        assert.deepEqual(r.errors, []);
        assert.equal((r.patch || {}).receiver_changed_at, undefined);
        assert.equal((r.patch || {}).receiver_phone, undefined);
    });
    it('hồ sơ chưa có số: đơn đã có người nhận thì vẫn cho; chưa có thì chặn với câu mới', () => {
        assert.deepEqual(run('accept_hn', {sn_driver: 44, receiver_name: 'A', receiver_phone: '0912345678'}, {}, deps({sn_profile: NOPHONE})).errors, []);
        assert.deepEqual(run('accept_hn', {sn_driver: 44}, {}, deps({sn_profile: NOPHONE})).errors,
            ['Tài xế Trần Minh chưa có số điện thoại — báo vận hành đối tác khai số.']);
    });
});

/** CSDL giả: trả lời theo mẫu câu lệnh, ghi lại mọi câu đã chạy. */
function fakeDb({party = {id: 43, name: 'Lê Văn Hoà', mobile: null}, driver = true, hubOf = [], inHub = true, req = null} = {}){
    const log = [];
    const q = async (sql, params) => {
        log.push({sql, params});
        if (/^UPDATE res_party SET mobile/.test(sql)){ party.mobile = params[1]; return {rowCount: 1, rows: []}; }
        if (/FROM res_party WHERE id/.test(sql)) return {rowCount: party ? 1 : 0, rows: party ? [party] : []};
        if (/FROM tp_driver/.test(sql)) return {rowCount: driver ? 1 : 0, rows: []};
        if (/FROM kv_hub_user hu|kv_hub_user WHERE party = \$1 AND hub/.test(sql) && /ANY/.test(sql)) return {rowCount: inHub ? 1 : 0, rows: []};
        if (/FROM kv_hub_user/.test(sql)) return {rowCount: hubOf.length, rows: hubOf.map(h => ({hub: h}))};
        if (/SELECT id, leg, status, sn_driver/.test(sql)) return {rowCount: req ? 1 : 0, rows: req ? [req] : []};
        if (/^UPDATE kv_request/.test(sql.trim())) return {rowCount: 2, rows: []};
        return {rowCount: 0, rows: []};
    };
    const client = {query: q, release(){}};
    return {log, query: q, connect: async () => client};
}
/** KvError: message = mã lỗi, câu cho người dùng nằm ở details (web / ứng dụng hiện details). */
const said = re => e => re.test([].concat(e.details || []).join(' '));
const ADMIN = {isAdmin: true, isPartnerOps: false, partyId: 1};
const OPS = {isAdmin: false, isPartnerOps: true, partyId: 7};

describe('Khai số điện thoại tài xế — quyền kiểm ở máy chủ', () => {
    it('vận hành đối tác khai số cho tài xế thuộc kho mình khi số đang trống: lưu hồ sơ, cập nhật đơn đang chờ', async () => {
        const db = fakeDb({hubOf: ['h-sn']});
        const r = await rcv.declarePhone(db, OPS, 43, '+84 912.345.678');
        assert.equal(r.phone, '0912345678');
        assert.equal(r.updated_requests, 2);
        const upd = db.log.find(x => /UPDATE res_party SET mobile/.test(x.sql));
        assert.deepEqual(upd.params, [43, '0912345678']);
        const reqUpd = db.log.find(x => /UPDATE kv_request/.test(x.sql));
        assert.match(reqUpd.sql, /leg = 1 AND sn_driver = \$1 AND status = ANY/);
        assert.deepEqual(reqUpd.params[3], rcv.PRE_HANDOVER);
        assert.ok(!rcv.PRE_HANDOVER.includes('handed_over'), 'đơn đã bàn giao giữ nguyên');
        assert.ok(db.log.some(x => x.sql === 'COMMIT'));
        // Lịch sử chỉ có số đã che.
        assert.equal(r.log.after, '091*****78');
        assert.ok(!JSON.stringify(r.log).includes('0912345678'));
    });

    it('vận hành đối tác sửa số đã có: bị từ chối', async () => {
        const db = fakeDb({party: {id: 43, name: 'Lê Văn Hoà', mobile: '0900000001'}, hubOf: ['h-sn']});
        await assert.rejects(rcv.declarePhone(db, OPS, 43, '0912345678'), said(/đã có số điện thoại. Muốn sửa số, báo Quản trị XECA/));
        assert.ok(!db.log.some(x => /UPDATE res_party/.test(x.sql)));
        assert.ok(db.log.some(x => x.sql === 'ROLLBACK'));
    });

    it('vận hành kho khác khai số: bị từ chối', async () => {
        const db = fakeDb({hubOf: ['h-vm'], inHub: false});
        await assert.rejects(rcv.declarePhone(db, OPS, 43, '0912345678'), said(/không thuộc kho trung chuyển của bạn/));
        assert.ok(!db.log.some(x => /UPDATE res_party/.test(x.sql)));
    });

    it('Quản trị XECA sửa được số đã có; người không có quyền thì không', async () => {
        const db = fakeDb({party: {id: 43, name: 'Lê Văn Hoà', mobile: '0900000001'}});
        const r = await rcv.declarePhone(db, ADMIN, 43, '0912 345 678');
        assert.equal(r.phone, '0912345678');
        assert.equal(r.log.before, '090*****01');
        await assert.rejects(rcv.declarePhone(fakeDb(), {isAdmin: false, isPartnerOps: false}, 43, '0912345678'), said(/Chỉ Quản trị XECA/));
    });

    it('số sai định dạng, không phải tài xế: báo rõ, không lưu', async () => {
        await assert.rejects(rcv.declarePhone(fakeDb(), ADMIN, 43, '12ab'), said(/Số điện thoại tài xế chỉ gồm chữ số/));
        await assert.rejects(rcv.declarePhone(fakeDb(), ADMIN, 43, ''), said(/Nhập số điện thoại tài xế/));
        await assert.rejects(rcv.declarePhone(fakeDb({driver: false}), ADMIN, 43, '0912345678'), said(/không phải tài xế/));
    });
});

describe('Hồ sơ tài xế và cập nhật đơn đang chờ', () => {
    it('hồ sơ: số chuẩn hoá; số sai định dạng coi như chưa có', async () => {
        assert.deepEqual(await rcv.profile(fakeDb({party: {id: 43, name: ' Lê Văn Hoà ', mobile: '+84 912 345 678'}}), 43),
            {party: 43, name: 'Lê Văn Hoà', phone: '0912345678', has_mobile: true});
        assert.equal((await rcv.profile(fakeDb({party: {id: 43, name: 'A', mobile: '0'}}), 43)).phone, '');
        assert.equal(await rcv.profile(fakeDb(), null), null);
    });

    it('mở chi tiết: đơn đang chờ lấy lại số mới; đơn đã bàn giao giữ nguyên', async () => {
        const waiting = fakeDb({party: {id: 43, name: 'Lê Văn Hoà', mobile: '0912345678'},
            req: {id: 'r1', leg: 1, status: 'hn_assigned', sn_driver: 43, receiver_name: 'Lê Văn Hoà', receiver_phone: '0900000001'}});
        assert.deepEqual(await rcv.refreshRequest(waiting, 'r1'), {receiver_name: 'Lê Văn Hoà'});
        assert.ok(waiting.log.some(x => /UPDATE kv_request SET receiver_name/.test(x.sql) && x.params[2] === '0912345678'));
        const done = fakeDb({party: {id: 43, name: 'Lê Văn Hoà', mobile: '0912345678'},
            req: {id: 'r2', leg: 1, status: 'handed_over', sn_driver: 43, receiver_name: 'Lê Văn Hoà', receiver_phone: '0900000001'}});
        assert.equal(await rcv.refreshRequest(done, 'r2'), null);
        assert.ok(!done.log.some(x => /^UPDATE/.test(x.sql.trim())));
        const same = fakeDb({party: {id: 43, name: 'Lê Văn Hoà', mobile: '0912345678'},
            req: {id: 'r3', leg: 1, status: 'scheduled', sn_driver: 43, receiver_name: 'Lê Văn Hoà', receiver_phone: '0912345678'}});
        assert.equal(await rcv.refreshRequest(same, 'r3'), null, 'không đổi thì không ghi');
    });
});

describe('Lilog gửi lại / sửa đơn: không ghi đè người nhận của đơn đã gán tài xế', () => {
    it('câu lệnh sửa đơn giữ họ tên / số khi đã có sn_driver (đọc trước khi gỡ tài xế)', () => {
        const src = require('fs').readFileSync(require.resolve('../lib/ingest'), 'utf8');
        assert.match(src, /receiver_name=CASE WHEN sn_driver IS NOT NULL THEN receiver_name ELSE COALESCE\(\$12, receiver_name\) END/);
        assert.match(src, /receiver_phone=CASE WHEN sn_driver IS NOT NULL THEN receiver_phone ELSE COALESCE\(\$13, receiver_phone\) END/);
    });
});
