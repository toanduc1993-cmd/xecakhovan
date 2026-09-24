const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtAttendance = require('../models/rt.attendance');
const RtVisit = require('../models/rt.visit');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {},
        app: { logger, getContext: () => ({}) },
        getModel: (n) => {
            if (!models[n]) throw new Error('no model ' + n);
            const mm = models[n];
            if (!mm.columns) mm.columns = [];
            if (!mm.tableName) mm.tableName = n.replace(/\./g, '_');
            return mm;
        },
    };
}

// ---------------- rt.attendance ----------------
describe('E-BE-4 · rt.attendance.check_in/out/leave (idempotent)', () => {
    function makeAtt({ existing = null, openShift = null } = {}) {
        const m = new RtAttendance(baseDb());
        m.context = { user: { id: 7 } };
        m.search = async () => (existing ? [existing] : []);
        m.first = async () => openShift;
        m._written = [];
        m.write = async (a) => { m._written.push(a); return Object.assign({ id: a.id || 88 }, a); };
        return m;
    }

    it('check_in mới → shift_open=true, ghi saleman=7 type shift', async () => {
        const m = makeAtt();
        const r = await m.check_in({ client_uuid: 'u1', lat: 21, lng: 105, at: '2026-06-01T01:00:00Z' });
        assert.equal(r.shift_open, true);
        assert.equal(m._written[0].saleman, 7);
        assert.equal(m._written[0].type, 'shift');
    });

    it('check_in gửi lại cùng uuid → không tạo bản ghi mới', async () => {
        const m = makeAtt({ existing: { id: 88, check_out_at: null } });
        const r = await m.check_in({ client_uuid: 'u1' });
        assert.equal(r.id, 88);
        assert.equal(r.shift_open, true);
        assert.equal(m._written.length, 0);
    });

    it('check_out đóng ca mở → tính worked_minutes', async () => {
        const m = makeAtt({ openShift: { id: 88, check_in_at: '2026-06-01T01:00:00Z', check_out_at: null } });
        const r = await m.check_out({ at: '2026-06-01T09:00:00Z' });
        assert.equal(r.shift_open, false);
        assert.equal(r.worked_minutes, 480);
    });

    it('check_out idempotent: ca đã đóng → trả lại, không ghi', async () => {
        const m = makeAtt({ openShift: { id: 88, check_in_at: '2026-06-01T01:00:00Z', check_out_at: '2026-06-01T09:00:00Z', worked_minutes: 480 } });
        const r = await m.check_out({ at: '2026-06-01T10:00:00Z' });
        assert.equal(r.worked_minutes, 480);
        assert.equal(m._written.length, 0);
    });

    it('check_out khi chưa có ca → lỗi', async () => {
        const m = makeAtt({ openShift: null });
        await assert.rejects(() => m.check_out({}), /Chưa có ca/);
    });

    it('leave tạo bản ghi chờ duyệt status=0', async () => {
        const m = makeAtt();
        const r = await m.leave({ client_uuid: 'L1', type: 'sick', from: '2026-06-02', to: '2026-06-02', reason: 'ốm' });
        assert.equal(r.status, 0);
        assert.equal(m._written[0].type, 'leave');
        assert.equal(m._written[0].leave_type, 'sick');
    });

    it('detail: gộp cả ca (check_in_at) lẫn nghỉ (leave_from/to) — không sót đơn nghỉ', async () => {
        const m = new RtAttendance(baseDb());
        m.context = { user: { id: 7 } };
        const queriedTypes = [];
        m.search = async (domains) => {
            const type = domains.find((d) => d[0] === 'type')[2];
            queriedTypes.push(type);
            if (type === 'shift') return [{ id: 1, type: 'shift', check_in_at: '2026-06-08T04:00:00Z', saleman_name: 'A' }];
            return [{ id: 3, type: 'leave', check_in_at: null, leave_from: '2026-06-08T00:00:00Z', leave_type: 'sick', saleman_name: 'A' }];
        };
        const rows = await m.detail({ from: '2026-06-01', to: '2026-06-30' });
        assert.deepEqual(queriedTypes.sort(), ['leave', 'shift']); // có query riêng cho nghỉ
        assert.equal(rows.length, 2);
        assert.ok(rows.some((r) => r.type === 'leave'), 'phải gồm bản ghi nghỉ (check_in_at NULL)');
        assert.ok(rows.some((r) => r.type === 'shift'));
    });
});

// ---------------- rt.visit ----------------
describe('E-BE-4 · rt.visit.open — kiểm bán kính server-side', () => {
    function makeVisit({ customer = { address_lat: 21.0376, address_lng: 105.7825 }, existing = null, steps = [], settingRows = [] } = {}) {
        const stepStore = { rows: steps.slice() };
        const checkinStore = { rows: [] };
        const addressStore = { writes: [] };
        const extStore = { writes: [] };
        const models = {
            'res.setting': { search: async () => settingRows }, // [] = default radius 100; truyền row để override
            'wh.customer': { search: async () => (customer ? [customer] : []) },
            // res_address DÙNG CHUNG nhiều KH — pha thu thập KHÔNG được ghi vào đây nữa.
            'res.address': { write: async (a) => { addressStore.writes.push(a); return a; } },
            // Pha thu thập toạ độ: ghi vào rt_customer_ext (per-KH).
            'rt.customer.ext': {
                first: async () => null,
                upsert_by_customer: async (customer, fields) => {
                    const d = Object.assign({ status: 'active', coords_untrusted: false }, fields, { customer });
                    extStore.writes.push(d); return Object.assign({ id: 1 }, d);
                },
            },
            'rt.visit.step': {
                first: async (d) => stepStore.rows.find((s) => s.step === d.find((x) => x[0] === 'step')[2]) || null,
                search: async () => stepStore.rows,
                write: async (a) => { stepStore.rows.push(a); return a; },
            },
            // QD-16 bridge: rt.visit/open ghi sang bt_saleman_checkin
            'bt.saleman.checkin': {
                first: async (d) => checkinStore.rows.find((r) => r.client_uuid === d[0][2]) || null,
                write: async (a) => { const rec = Object.assign({ id: checkinStore.rows.length + 1 }, a); checkinStore.rows.push(rec); return rec; },
            },
        };
        const m = new RtVisit(baseDb(models));
        m.context = { user: { id: 7 } };
        m.search = async () => (existing ? [existing] : []);
        m.findById = async () => existing;
        m._written = [];
        m.write = async (a) => { m._written.push(a); return Object.assign({ id: a.id || 501 }, a); };
        m._stepStore = stepStore;
        m._checkinStore = checkinStore;
        m._addressStore = addressStore;
        m._extStore = extStore;
        return m;
    }

    // ảnh hợp lệ (chụp đúng thời điểm check-in) — at == photo_taken_at → tuổi ảnh 0s
    const PHOTO = { photo_id: 'rt/2026/06/v.jpg', photo_taken_at: '2026-06-01T02:00:00Z' };

    it('trong bán kính → tạo visit, in_radius=true, kèm required_steps', async () => {
        const m = makeVisit();
        const r = await m.open(Object.assign({ client_uuid: 'v1', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO));
        assert.equal(r.in_radius, true);
        assert.ok(r.distance_m <= 100);
        assert.deepEqual(r.required_steps, ['checkin', 'checkout']);
        assert.equal(m._written[0].saleman, 7);
    });

    it('có địa chỉ reverse-geocode → cache vào meta.checkin_address', async () => {
        const m = makeVisit();
        m._reverse_checkin_address = async () => '16/113 Yên Hòa, Cầu Giấy, Hà Nội';
        await m.open(Object.assign({ client_uuid: 'vgeo', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO));
        const metaWrite = m._written.find((w) => w.meta && w.meta.checkin_address);
        assert.ok(metaWrite, 'phải có write cập nhật meta.checkin_address');
        assert.equal(metaWrite.meta.checkin_address, '16/113 Yên Hòa, Cầu Giấy, Hà Nội');
    });

    it('không có goong.api_key → không reverse-geocode, không write meta', async () => {
        const m = makeVisit(); // res.setting mock không có readStr → _reverse_checkin_address trả null
        await m.open(Object.assign({ client_uuid: 'vnogeo', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO));
        assert.equal(m._written.length, 1); // chỉ write tạo visit, không write meta
    });

    it('ngoài bán kính + không offroute → lỗi', async () => {
        const m = makeVisit({ customer: { address_lat: 21.10, address_lng: 105.90 } });
        await assert.rejects(() => m.open(Object.assign({ client_uuid: 'v2', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO)), /Ngoài bán kính/);
    });

    it('bán kính KHÔNG GIỚI HẠN (setting=0) → ngoài 100m vẫn cho check-in, in_radius=true', async () => {
        const m = makeVisit({
            customer: { address_lat: 21.10, address_lng: 105.90 }, // rất xa
            settingRows: [{ id: 'route.checkin_radius_m', _value: '0' }], // 0 = không giới hạn
        });
        const r = await m.open(Object.assign({ client_uuid: 'vunlim', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO));
        assert.equal(m._written.length, 1); // KHÔNG bị chặn "Ngoài bán kính"
        assert.equal(r.in_radius, true);
        assert.ok(r.distance_m > 100); // vẫn ghi lại khoảng cách thực
    });

    it('pha thu thập (unlimited) → ghi vị trí check-in vào rt_customer_ext (per-KH), KHÔNG đụng res_address', async () => {
        const m = makeVisit({
            customer: { id: 115, address: 900, address_lat: 21.0376, address_lng: 105.7825 },
            settingRows: [{ id: 'route.checkin_radius_m', _value: '0' }], // 0 = không giới hạn
        });
        const r = await m.open(Object.assign({ client_uuid: 'vcap', customer: 115, lat: 21.0399, lng: 105.7900, at: '2026-06-01T02:00:00Z' }, PHOTO));
        assert.equal(r.location_captured, true);
        // res_address dùng chung nhiều KH → TUYỆT ĐỐI không ghi
        assert.equal(m._addressStore.writes.length, 0);
        assert.equal(m._extStore.writes.length, 1);
        assert.equal(m._extStore.writes[0].customer, 115);
        assert.equal(m._extStore.writes[0].lat, 21.0399);
        assert.equal(m._extStore.writes[0].lng, 105.79);
        assert.equal(m._extStore.writes[0].coords_source, 'sale_gps');
    });

    it('có giới hạn (đã khoá) → KHÔNG cập nhật toạ độ KH', async () => {
        const m = makeVisit({ customer: { id: 115, address: 900, address_lat: 21.0376, address_lng: 105.7825 } }); // default radius 100
        const r = await m.open(Object.assign({ client_uuid: 'vnocap', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO));
        assert.equal(r.location_captured, false);
        assert.equal(m._extStore.writes.length, 0);
        assert.equal(m._addressStore.writes.length, 0);
    });

    it('unlimited + KH CHƯA có bản ghi địa chỉ → ext per-KH vẫn ghi được toạ độ (không còn phụ thuộc res_address)', async () => {
        const m = makeVisit({
            customer: { id: 115, address: null, address_lat: null, address_lng: null },
            settingRows: [{ id: 'route.checkin_radius_m', _value: '0' }],
        });
        const r = await m.open(Object.assign({ client_uuid: 'vcapnull', customer: 115, lat: 21.0399, lng: 105.7900, at: '2026-06-01T02:00:00Z' }, PHOTO));
        assert.equal(r.location_captured, true); // trước đây fail vì cần res_address — nay ghi ext
        assert.equal(m._extStore.writes.length, 1);
        assert.equal(m._addressStore.writes.length, 0);
        assert.equal(m._written.length, 1); // visit vẫn được tạo
    });

    it('ngoài bán kính nhưng is_offroute=true → cho phép', async () => {
        const m = makeVisit({ customer: { address_lat: 21.10, address_lng: 105.90 } });
        const r = await m.open(Object.assign({ client_uuid: 'v3', customer: 115, lat: 21.0377, lng: 105.7826, is_offroute: true, at: '2026-06-01T02:00:00Z' }, PHOTO));
        assert.equal(r.in_radius, false);
        assert.equal(m._written[0].is_offroute, true);
    });

    it('KH thiếu toạ độ → distance null → cho check-in qua (không áp bán kính)', async () => {
        const m = makeVisit({ customer: {} }); // wh.customer không có address_lat/lng
        const r = await m.open(Object.assign({ client_uuid: 'vnocoord', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO));
        assert.equal(m._written.length, 1);   // visit vẫn được tạo, KHÔNG bị chặn "Ngoài bán kính"
        assert.equal(r.distance_m, null);
    });

    it('QD-09: open thiếu ảnh → từ chối', async () => {
        const m = makeVisit();
        await assert.rejects(() => m.open({ client_uuid: 'vp', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }), /Bắt buộc chụp ảnh/);
        assert.equal(m._written.length, 0);
    });

    it('QD-16 bridge: vnpost_xa qua visit_flow → ghi bt_saleman_checkin đúng loại (nguồn K5)', async () => {
        const m = makeVisit();
        await m.open(Object.assign({ client_uuid: 'vb', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z', checkin_type: 'vnpost_xa' }, PHOTO));
        assert.equal(m._checkinStore.rows.length, 1);
        const ck = m._checkinStore.rows[0];
        assert.equal(ck.client_uuid, 'vb');
        assert.equal(ck.customer_id, 115);
        assert.equal(ck.saleman_id, 7);
        // K5 = COUNT DISTINCT customer_id WHERE checkin_type='vnpost_xa' trong kỳ → bản ghi này đếm được
        assert.equal(ck.checkin_type, 'vnpost_xa');
        assert.equal(ck.checkin_at, '2026-06-01T02:00:00Z');
        assert.equal(ck.photo_id, 'rt/2026/06/v.jpg');
    });

    it('QD-16 bridge: mặc định (không truyền checkin_type) → loại customer', async () => {
        const m = makeVisit();
        await m.open(Object.assign({ client_uuid: 'vc', customer: 116, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO));
        assert.equal(m._checkinStore.rows[0].checkin_type, 'customer');
    });

    it('gửi lại cùng client_uuid → trả visit cũ', async () => {
        const m = makeVisit({ existing: { id: 501, status: 1, checkin_distance_m: 35 } });
        const r = await m.open({ client_uuid: 'v1', customer: 115, lat: 21, lng: 105 });
        assert.equal(r.id, 501);
        assert.equal(r.in_radius, true);
        assert.equal(m._written.length, 0);
    });
});

describe('E-BE-4 · rt.visit.save_step + close', () => {
    function makeVisit(steps) {
        const stepStore = { rows: steps.slice() };
        const models = {
            'res.setting': { search: async () => [] },
            'wh.customer': { search: async () => [] },
            'rt.visit.step': {
                first: async (d) => stepStore.rows.find((s) => s.step === d.find((x) => x[0] === 'step')[2]) || null,
                search: async () => stepStore.rows,
                write: async (a) => { stepStore.rows.push(a); return a; },
            },
        };
        const m = new RtVisit(baseDb(models));
        m.context = { user: { id: 7 } };
        m.findById = async () => ({ id: 501, saleman: 7, checkin_at: '2026-06-01T02:00:00Z' });
        m._written = [];
        m.write = async (a) => { m._written.push(a); return Object.assign({ id: 501 }, a); };
        return m;
    }

    it('save_step từ chối bước không hợp lệ', async () => {
        const m = makeVisit([]);
        await assert.rejects(() => m.save_step({ visit: 501, step: 'abc' }), /không hợp lệ/);
    });

    it('save_step hợp lệ → ok', async () => {
        const m = makeVisit([]);
        const r = await m.save_step({ visit: 501, step: 'stock_check', payload: { items: [] } });
        assert.deepEqual(r, { ok: true });
    });

    it('close thiếu bước NGHIỆP VỤ bắt buộc → lỗi; thiếu mỗi checkout → qua (78: checkout chính là close)', async () => {
        const m = makeVisit([{ step: 'checkin' }, { step: 'stock_check' }]);
        m._rules = async () => ({ required_steps: ['checkin', 'stock_check', 'display_photo', 'checkout'], min_minutes_at_point: 0 });
        await assert.rejects(() => m.close({ visit: 501, at: '2026-06-01T02:12:00Z' }), /Thiếu bước bắt buộc: display_photo$/);
        const ok = makeVisit([{ step: 'checkin' }, { step: 'stock_check' }]);
        assert.equal((await ok.close({ visit: 501, at: '2026-06-01T02:12:00Z' })).status, 2);
    });

    it('close đủ bước → status 2 + duration', async () => {
        const m = makeVisit([{ step: 'checkin' }, { step: 'stock_check' }, { step: 'display_photo' }, { step: 'checkout' }]);
        const r = await m.close({ visit: 501, at: '2026-06-01T02:12:00Z' });
        assert.equal(r.status, 2);
        assert.equal(r.duration_minutes, 12);
    });
});

describe('64A.3 · rt.visit.close outcome=store_closed (điểm bán đóng cửa)', () => {
    function makeVisit({ steps = [], checkinPhoto = null, rules = null } = {}) {
        const stepStore = { rows: steps.slice() };
        const models = {
            'res.setting': { search: async () => [] },
            'wh.customer': { search: async () => [] },
            'rt.visit.step': {
                first: async () => null,
                search: async () => stepStore.rows,
                write: async (a) => { stepStore.rows.push(a); return a; },
            },
        };
        const m = new RtVisit(baseDb(models));
        m.context = { user: { id: 7 } };
        m.findById = async () => ({ id: 501, saleman: 7, checkin_at: '2026-06-01T02:00:00Z', checkin_photo: checkinPhoto });
        if (rules) m._rules = async () => rules;
        m._written = [];
        m.write = async (a) => { m._written.push(a); return Object.assign({ id: 501 }, a); };
        return m;
    }

    it('đóng cửa + có ảnh check-in → DONE + outcome=store_closed, BỎ QUA bước bắt buộc', async () => {
        const m = makeVisit({ steps: [], checkinPhoto: 'rt/2026/06/proof.jpg' }); // thiếu HẾT bước
        const r = await m.close({ visit: 501, at: '2026-06-01T02:03:00Z', outcome: 'store_closed' });
        assert.equal(r.status, 2);
        assert.equal(r.outcome, 'store_closed');
        assert.equal(m._written[0].outcome, 'store_closed');
        assert.equal(m._written[0].status, 2);
    });

    it('đóng cửa KHÔNG có ảnh check-in → chặn (cần bằng chứng đã đến)', async () => {
        const m = makeVisit({ steps: [], checkinPhoto: null });
        await assert.rejects(
            () => m.close({ visit: 501, at: '2026-06-01T02:03:00Z', outcome: 'store_closed' }),
            /ảnh check-in/
        );
        assert.equal(m._written.length, 0);
    });

    it('đóng cửa KHÔNG áp thời gian tối thiểu (enforce=block, dưới min vẫn đóng)', async () => {
        const m = makeVisit({
            steps: [], checkinPhoto: 'rt/x.jpg',
            rules: { required_steps: ['stock_check'], min_minutes_at_point: 30, min_visit_enforce: 'block' },
        });
        const r = await m.close({ visit: 501, at: '2026-06-01T02:03:00Z', outcome: 'store_closed' }); // 3 phút < 30
        assert.equal(r.status, 2);
        assert.equal(r.warning, undefined, 'không cảnh báo under_min cho lượt đóng cửa');
    });

    it('close thường (không outcome) giữ nguyên hành vi + ghi outcome=normal', async () => {
        const m = makeVisit({ steps: [{ step: 'checkin' }, { step: 'stock_check' }, { step: 'display_photo' }, { step: 'checkout' }] });
        const r = await m.close({ visit: 501, at: '2026-06-01T02:12:00Z' });
        assert.equal(r.status, 2);
        assert.equal(r.outcome, 'normal');
        assert.equal(m._written[0].outcome, 'normal');
    });

    it('close thường vẫn bị chặn khi thiếu bước nghiệp vụ (không bị nhánh đóng cửa nới lỏng)', async () => {
        const m = makeVisit({ steps: [{ step: 'checkin' }], checkinPhoto: 'rt/x.jpg', rules: { required_steps: ['checkin', 'stock_check', 'checkout'], min_minutes_at_point: 0 } });
        await assert.rejects(() => m.close({ visit: 501, at: '2026-06-01T02:12:00Z' }), /Thiếu bước bắt buộc: stock_check$/);
    });
});

describe('64F · rt.visit.open tự đóng lượt BỎ QUÊN quá N giờ (auto_closed) — guard 64A giữ nguyên cho lượt tươi', () => {
    // makeVisit: db mock domain-aware như 64A.4; openVisits = lượt IN_PROGRESS sẵn có của sale.
    function makeVisit({ openVisit = null, staleHours = 12 } = {}) {
        const models = {
            'res.setting': { search: async () => [{ id: 'route.visit_stale_hours', _value: String(staleHours) }] },
            'wh.customer': {
                search: async () => [{ id: 115, address_lat: 21.0376, address_lng: 105.7825 }],
                findById: async () => ({ id: 99, name: 'Tạp hoá Cũ' }),
            },
        };
        const m = new RtVisit(baseDb(models));
        m.context = { user: { id: 7 } };
        m.search = async (domains) => {
            const byUuid = domains.some((d) => d[0] === 'client_uuid');
            if (byUuid) return [];
            return openVisit ? [openVisit] : [];
        };
        m._written = [];
        m.write = async (a) => { m._written.push(a); return Object.assign({ id: a.id || 601 }, a); };
        return m;
    }
    const NOW = '2026-06-02T02:00:00Z';
    const openArgs = {
        client_uuid: 'new-1', customer: 115, lat: 21.0376, lng: 105.7825,
        photo_id: 5, photo_taken_at: NOW, at: NOW,
    };

    it('lượt treo 13h (> N=12) → TỰ ĐÓNG outcome=auto_closed rồi cho open mới đi qua', async () => {
        const m = makeVisit({ openVisit: { id: 501, customer: 99, status: 1, checkin_at: '2026-06-01T13:00:00Z', checkin_photo: 'rt/x.jpg' } });
        const r = await m.open(openArgs);
        assert.ok(r.id, 'open mới thành công');
        const closed = m._written.find((w) => w.id === 501);
        assert.equal(closed.status, 2);
        assert.equal(closed.outcome, 'auto_closed');
        assert.ok(closed.checkout_at, 'checkout_at = thời điểm tự đóng');
        assert.ok(closed.duration_minutes > 0, 'duration tính từ check-in đến lúc tự đóng');
        const opened = m._written.find((w) => w.client_uuid === 'new-1');
        assert.equal(opened.status, 1, 'visit mới IN_PROGRESS');
    });

    it('lượt treo 1h (< N) → VẪN chặn kèm structured 64C (error_code + open_visit)', async () => {
        const m = makeVisit({ openVisit: { id: 502, customer: 99, status: 1, checkin_at: '2026-06-02T01:00:00Z' } });
        await assert.rejects(() => m.open(openArgs), (e) => {
            assert.match(e.message, /check-out/);
            assert.equal(e.details.error_code, 'visit_in_progress');
            assert.equal(e.details.open_visit.id, 502);
            return true;
        });
        assert.equal(m._written.length, 0, 'không ghi gì');
    });

    it('N=0 (tắt auto-close) → lượt treo dù 100h vẫn bị chặn', async () => {
        const m = makeVisit({
            staleHours: 0,
            openVisit: { id: 503, customer: 99, status: 1, checkin_at: '2026-05-28T00:00:00Z' },
        });
        await assert.rejects(() => m.open(openArgs), /check-out/);
        assert.equal(m._written.length, 0);
    });
});

describe('64E · rt.visit.close idempotent — gọi lại trên visit đã đóng không đúp/không lỗi', () => {
    function makeVisit({ status, outcome = 'normal', checkinPhoto = 'rt/x.jpg' } = {}) {
        const models = {
            'res.setting': { search: async () => [] },
            'wh.customer': { search: async () => [] },
            'rt.visit.step': { first: async () => null, search: async () => [], write: async (a) => a },
        };
        const m = new RtVisit(baseDb(models));
        m.context = { user: { id: 7 } };
        m.findById = async () => ({
            id: 501, saleman: 7, status, outcome, checkin_photo: checkinPhoto,
            checkin_at: '2026-06-01T02:00:00Z', checkout_at: '2026-06-01T02:03:00Z', duration_minutes: 3,
        });
        m._written = [];
        m.write = async (a) => { m._written.push(a); return Object.assign({ id: 501 }, a); };
        return m;
    }

    it('store_closed lần 2 trên visit đã DONE → ok, KHÔNG ghi lại (64C gửi lại không nổ)', async () => {
        const m = makeVisit({ status: 2, outcome: 'store_closed' });
        const r = await m.close({ visit: 501, at: '2026-06-01T02:09:00Z', outcome: 'store_closed' });
        assert.equal(r.status, 2);
        assert.equal(r.outcome, 'store_closed');
        assert.equal(r.duration_minutes, 3, 'giữ duration lần đóng đầu');
        assert.equal(r.already_closed, true);
        assert.equal(m._written.length, 0, 'không ghi đè lần 2');
    });

    it('64F · close vào visit đã auto_closed → ok:true, GIỮ outcome auto_closed (App check-out lại không SnackBar đỏ)', async () => {
        const m = makeVisit({ status: 2, outcome: 'auto_closed' });
        const r = await m.close({ visit: 501, at: '2026-06-01T02:09:00Z' });
        assert.equal(r.status, 2);
        assert.equal(r.outcome, 'auto_closed');
        assert.equal(r.already_closed, true);
        assert.equal(m._written.length, 0, 'không ghi đè closed_at/outcome');
    });

    it('close thường lần 2 trên visit đã DONE (thiếu bước) → ok theo trạng thái đã lưu, không lỗi', async () => {
        const m = makeVisit({ status: 2, outcome: 'normal' });
        const r = await m.close({ visit: 501, at: '2026-06-01T02:12:00Z' });
        assert.equal(r.status, 2);
        assert.equal(r.outcome, 'normal');
        assert.equal(m._written.length, 0);
    });

    it('close visit đã HỦY (CANCELED) → lỗi rõ ràng, không ghi', async () => {
        const m = makeVisit({ status: 9 });
        await assert.rejects(
            () => m.close({ visit: 501, at: '2026-06-01T02:12:00Z', outcome: 'store_closed' }),
            /đã hủy/
        );
        assert.equal(m._written.length, 0);
    });

    it('visit IN_PROGRESS + store_closed + có ảnh → vẫn đóng bình thường (regression)', async () => {
        const m = makeVisit({ status: 1 });
        const r = await m.close({ visit: 501, at: '2026-06-01T02:03:00Z', outcome: 'store_closed' });
        assert.equal(r.status, 2);
        assert.equal(r.already_closed, undefined);
        assert.equal(m._written.length, 1);
    });
});

describe('64A.4 · rt.visit.open chặn khi còn visit IN_PROGRESS (chưa check-out)', () => {
    // search domain-aware: phân biệt truy vấn idempotent (client_uuid) vs guard (saleman+status)
    function makeVisit({ existingByUuid = null, openVisits = [], customerName = 'Tạp hoá A' } = {}) {
        const models = {
            'res.setting': { search: async () => [] },
            'wh.customer': {
                search: async () => [{ id: 115, address_lat: 21.0376, address_lng: 105.7825 }],
                findById: async () => (customerName ? { id: 99, name: customerName } : null),
            },
            'res.address': { write: async (a) => a },
            'rt.customer.ext': { first: async () => null, upsert_by_customer: async () => ({ id: 1 }) },
            'rt.visit.step': { first: async () => null, search: async () => [], write: async (a) => a },
            'bt.saleman.checkin': { first: async () => null, write: async (a) => a },
        };
        const m = new RtVisit(baseDb(models));
        m.context = { user: { id: 7 } };
        m.search = async (domains) => {
            if (domains.some((d) => Array.isArray(d) && d[0] === 'client_uuid')) {
                return existingByUuid ? [existingByUuid] : [];
            }
            if (domains.some((d) => Array.isArray(d) && d[0] === 'saleman')) {
                return openVisits;
            }
            return [];
        };
        m._written = [];
        m.write = async (a) => { m._written.push(a); return Object.assign({ id: a.id || 601, meta: {} }, a); };
        return m;
    }
    const PHOTO = { photo_id: 'rt/2026/06/v.jpg', photo_taken_at: '2026-06-01T02:00:00Z' };

    it('còn visit IN_PROGRESS → mở điểm khác BỊ CHẶN, details STRUCTURED (64B-BE)', async () => {
        const m = makeVisit({ openVisits: [{ id: 88, customer: 99, status: 1, checkin_at: '2026-07-25T02:10:00Z' }] });
        let caught = null;
        try {
            await m.open(Object.assign({ client_uuid: 'new-1', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO));
        } catch (e) { caught = e; }
        assert.ok(caught, 'phải ném lỗi');
        assert.match(caught.message, /check-out điểm "Tạp hoá A"/);
        // 64B-BE: error_code + open_visit máy-đọc; giữ 2 khoá cũ 64A tương thích
        assert.equal(caught.details.error_code, 'visit_in_progress');
        assert.deepEqual(caught.details.open_visit, {
            id: 88, customer: 99, customer_name: 'Tạp hoá A', opened_at: '2026-07-25T02:10:00Z',
        });
        assert.equal(caught.details.open_visit_id, 88);
        assert.equal(caught.details.open_customer_name, 'Tạp hoá A');
        assert.equal(m._written.length, 0, 'không được tạo visit mới');
    });

    it('retry cùng client_uuid của visit đang mở → trả visit cũ, KHÔNG chặn nhầm', async () => {
        const m = makeVisit({
            existingByUuid: { id: 88, status: 1, checkin_distance_m: 30 },
            openVisits: [{ id: 88, customer: 99, status: 1 }],
        });
        const r = await m.open({ client_uuid: 'dup-88', customer: 99, lat: 21, lng: 105 });
        assert.equal(r.id, 88);
        assert.equal(m._written.length, 0);
    });

    it('không có visit đang mở → tạo visit mới bình thường', async () => {
        const m = makeVisit({ openVisits: [] });
        const r = await m.open(Object.assign({ client_uuid: 'new-2', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO));
        assert.ok(r.id, 'tạo được visit');
        assert.ok(m._written.length >= 1);
    });

    it('không resolve được tên KH (findById lỗi) → vẫn chặn, tên = id', async () => {
        const m = makeVisit({ openVisits: [{ id: 89, customer: 77, status: 1 }] });
        m.db.getModel('wh.customer').findById = async () => { throw new Error('db down'); };
        await assert.rejects(
            () => m.open(Object.assign({ client_uuid: 'new-3', customer: 115, lat: 21.0377, lng: 105.7826, at: '2026-06-01T02:00:00Z' }, PHOTO)),
            /check-out điểm "77"/
        );
    });
});

describe('64B-BE.3 · rt.visit.close theo SERVER ID + kiểm quyền chủ visit', () => {
    function makeVisit({ visit = null } = {}) {
        const models = {
            'res.setting': { search: async () => [] },
            'wh.customer': { search: async () => [] },
            'rt.visit.step': { first: async () => null, search: async () => [], write: async (a) => a },
        };
        const m = new RtVisit(baseDb(models));
        m.context = { user: { id: 7 } };
        m.findById = async () => visit;
        m._written = [];
        m.write = async (a) => { m._written.push(a); return Object.assign({ id: 501 }, a); };
        return m;
    }

    it('sale KHÁC gọi close → từ chối, không ghi gì', async () => {
        const m = makeVisit({ visit: { id: 501, saleman: 99, checkin_at: '2026-06-01T02:00:00Z', checkin_photo: 'rt/x.jpg' } });
        await assert.rejects(
            () => m.close({ visit: 501, at: '2026-06-01T02:12:00Z', outcome: 'store_closed' }),
            /Không có quyền/
        );
        assert.equal(m._written.length, 0);
    });

    it('visit không tồn tại → lỗi rõ ràng (không crash TypeError)', async () => {
        const m = makeVisit({ visit: null });
        await assert.rejects(() => m.close({ visit: 404 }), /Không tìm thấy/);
    });

    it('chính chủ close theo server id + outcome=store_closed (không cần client_uuid) → DONE', async () => {
        const m = makeVisit({ visit: { id: 501, saleman: 7, checkin_at: '2026-06-01T02:00:00Z', checkin_photo: 'rt/x.jpg' } });
        const r = await m.close({ visit: 501, at: '2026-06-01T02:05:00Z', outcome: 'store_closed' });
        assert.equal(r.status, 2);
        assert.equal(r.outcome, 'store_closed');
    });
});
