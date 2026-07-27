const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtCustomerExt = require('../models/rt.customer.ext');
const RtRouteLine = require('../models/rt.route.line');
const { resolveCoords } = require('../lib/geocode');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}
function makeExt(models) {
    const m = new RtCustomerExt(baseDb(models));
    m.context = { user: { id: 7 } };
    return m;
}

/* ===================== PHẦN 1 — create_full (thêm điểm bán lẻ) ===================== */

describe('điểm bán · rt.customer.ext.create_full', () => {
    function makeCreate(fx) {
        const spy = { custWrites: [], addrWrites: [], extWrites: [], addrFoc: [] };
        const SEGS = JSON.stringify({ N1: ['KA'], N2: ['SIBUON'], N3: ['SHOP'], N4: ['MC'] });
        const m = makeExt({
            'wh.customer': {
                first: async (d) => (fx.dupPhone && d[0][0] === 'contact_number' ? fx.dupPhone : null),
                write: async (a) => { spy.custWrites.push(a); return Object.assign({ id: 9, code: 'KH009' }, a); },
            },
            'res.address': {
                find_or_create: async (a) => { spy.addrFoc.push(a); return { id: 55, lat: null, lng: null }; },
                write: async (a) => { spy.addrWrites.push(a); return a; },
            },
            'res.setting': { readStr: async (k) => (k === 'bt.saleman.segments' ? SEGS : (fx.apiKey || null)) },
            'sale.customer.group': {
                first: async (d) => ({ id: 3, code: String(d[0][2]), name: 'Nhóm' }),
                search: async () => [{ id: 3, code: 'SHOP' }],
            },
            'sale.customer.group.member': { search: async () => [], write: async () => ({}), remove: async () => 1 },
        });
        m.first = async () => null; // ext chưa có (KH mới) — upsert sẽ INSERT
        m.write = async (a) => { spy.extWrites.push(a); return { id: 1 }; };
        if (fx.geocoder) m._geocoder = fx.geocoder;
        m._spy = spy;
        return m;
    }

    it('thiếu tên / SĐT / ward_id → lỗi tiếng Việt rõ ràng', async () => {
        const m = makeCreate({});
        await assert.rejects(() => m.create_full({ contact_number: '09', ward_id: 1 }), /Thiếu tên điểm bán/);
        await assert.rejects(() => m.create_full({ name: 'A', ward_id: 1 }), /Thiếu số điện thoại/);
        await assert.rejects(() => m.create_full({ name: 'A', contact_number: '09' }), /Thiếu phường\/xã/);
    });

    it('trùng SĐT → chặn, message nêu mã + tên KH', async () => {
        const m = makeCreate({ dupPhone: { id: 3, code: 'KH9', name: 'B' } });
        await assert.rejects(
            () => m.create_full({ name: 'A', contact_number: '0900', ward_id: 1 }),
            /Số điện thoại đã tồn tại ở KH: KH9 - B/
        );
    });

    it('tạo OK: wh.customer (address từ find_or_create) + ext status=active; toạ độ ghi vào EXT, KHÔNG ghi res_address', async () => {
        const m = makeCreate({});
        const r = await m.create_full({
            name: 'Tạp hóa A', contact_number: ' 0900 ', ward_id: 12, address_raw: '14 Mễ Trì',
            customer_type: 'Phân phối', area: 'CG', contact_name: 'Anh Tú', contact_title: 'Chủ quán',
            notes: 'ghi chú', lat: 21.02, lng: 105.85, segment: 'N3',
        });
        assert.deepEqual(r, { id: 9, code: 'KH009', name: 'Tạp hóa A', lat: 21.02, lng: 105.85 });
        // res.address: dựng từ ward_id + line1 (KHÔNG ghi lat/lng — địa chỉ DÙNG CHUNG nhiều KH)
        assert.equal(m._spy.addrFoc[0].ward_id, 12);
        assert.equal(m._spy.addrWrites.length, 0);
        // wh.customer: trường chung + address id + SĐT đã trim
        const cw = m._spy.custWrites[0];
        assert.equal(cw.address, 55);
        assert.equal(cw.contact_number, '0900');
        assert.equal(cw.name, 'Tạp hóa A');
        assert.equal(cw.notes, 'ghi chú');
        assert.ok(!('customer_type' in cw), 'trường ext không lọt vào wh.customer');
        // rt_customer_ext: status active + trường đi tuyến + TOẠ ĐỘ per-KH (nguồn admin)
        const ew = m._spy.extWrites[0];
        assert.equal(ew.customer, 9);
        assert.equal(ew.status, 'active');
        assert.equal(ew.customer_type, 'Phân phối');
        assert.equal(ew.contact_name, 'Anh Tú');
        assert.equal(ew.lat, 21.02);
        assert.equal(ew.lng, 105.85);
        assert.equal(ew.coords_source, 'admin');
    });

    it('nhóm KH gửi lên → gắn groups cho wh.customer (dạng [{id}])', async () => {
        const m = makeCreate({});
        await m.create_full({ name: 'A', contact_number: '09', ward_id: 1, groups: [3, { id: 5 }], contact_name: 'Chủ quán', segment: 'N3' });
        assert.deepEqual(m._spy.custWrites[0].groups, [{ id: 3 }, { id: 5 }]);
    });

    it('không gửi toạ độ → geocode Goong từ địa chỉ; geocode lỗi KHÔNG chặn tạo KH', async () => {
        const okGeo = () => ({ geocode: async () => ({ lat: 10.5, lng: 106.7 }) });
        const m = makeCreate({ apiKey: 'k', geocoder: okGeo });
        const r = await m.create_full({ name: 'A', contact_number: '09', ward_id: 1, address_raw: '1 Lê Lợi', contact_name: 'Chủ quán', segment: 'N3' });
        assert.equal(r.lat, 10.5);
        assert.equal(m._spy.addrWrites.length, 0); // geocode cũng ghi vào EXT
        assert.equal(m._spy.extWrites[0].lat, 10.5);
        assert.equal(m._spy.extWrites[0].coords_source, 'geocode');

        const badGeo = () => ({ geocode: async () => { throw new Error('goong down'); } });
        const m2 = makeCreate({ apiKey: 'k', geocoder: badGeo });
        const r2 = await m2.create_full({ name: 'A', contact_number: '09', ward_id: 1, address_raw: '1 Lê Lợi', contact_name: 'Chủ quán', segment: 'N3' });
        assert.equal(r2.id, 9); // vẫn tạo
        assert.equal(r2.lat, null);
        assert.equal(m2._spy.addrWrites.length, 0);
        assert.equal(m2._spy.extWrites[0].lat, undefined); // không bịa toạ độ vào ext
    });

    it('đăng ký quyền MANAGE', () => {
        const m = makeExt({});
        const auth = require('../auth');
        assert.equal(m.permissions().create_full, auth.MANAGE);
    });
});

/* ===================== lib/geocode.resolveCoords ===================== */

describe('điểm bán · lib/geocode.resolveCoords (tái dùng cơ chế bt.saleman F4)', () => {
    const db = (key) => baseDb({ 'res.setting': { readStr: async () => key } });
    it('ưu tiên lat/lng gửi lên (không gọi API)', async () => {
        let called = false;
        const r = await resolveCoords(db('k'), { lat: 21, lng: 105 }, { geocoder: () => ({ geocode: async () => { called = true; } }) });
        assert.deepEqual(r, { lat: 21, lng: 105, geocoded: false });
        assert.equal(called, false);
    });
    it('không có toạ độ → geocode; geocoded=true (để throttle)', async () => {
        const r = await resolveCoords(db('k'), { address_raw: '1 Lê Lợi' }, { geocoder: () => ({ geocode: async () => ({ lat: 1, lng: 2 }) }) });
        assert.deepEqual(r, { lat: 1, lng: 2, geocoded: true });
    });
    it('thiếu api key / thiếu địa chỉ / lỗi API → {null,null}, không ném', async () => {
        assert.deepEqual(await resolveCoords(db(null), { address_raw: 'x' }, {}), { lat: null, lng: null, geocoded: false });
        assert.deepEqual(await resolveCoords(db('k'), {}, {}), { lat: null, lng: null, geocoded: false });
        const r = await resolveCoords(db('k'), { address_raw: 'x' }, { geocoder: () => ({ geocode: async () => { throw new Error('down'); } }) });
        assert.deepEqual(r, { lat: null, lng: null, geocoded: true });
    });
    it('lat/lng = 0 coi như không có (0,0 là toạ độ rác)', async () => {
        const r = await resolveCoords(db(null), { lat: 0, lng: 0 }, {});
        assert.equal(r.lat, null);
    });
});

/* ===================== PHẦN 2 — set_status (ngừng hoạt động) ===================== */

describe('điểm bán · rt.customer.ext.set_status', () => {
    function makeStatus(fx) {
        const spy = { extWrites: [], lineWrites: [], tombWrites: [] };
        const m = makeExt({
            'rt.route.line': {
                search: async (d) => { spy.lineSearch = d; return fx.lines || []; },
                write: async (a) => { spy.lineWrites.push(a); return a; },
            },
            'rt.tombstone': { write: async (a) => { spy.tombWrites.push(a); return a; } },
        });
        m.first = async () => fx.ext || null;
        m.write = async (a) => { spy.extWrites.push(a); return { id: a.id || 1 }; };
        m._spy = spy;
        return m;
    }

    it('inactive → ghi status + gỡ MỌI dòng tuyến bằng CỜ active=false + tombstone (không xóa cứng)', async () => {
        const m = makeStatus({
            ext: { id: 4, customer: 5, status: 'active' },
            lines: [{ id: 101, route: 12, customer: 5, active: true }, { id: 102, route: 13, customer: 5, active: true }],
        });
        const r = await m.set_status({ customer: 5, status: 'inactive' });
        assert.deepEqual(r, { customer: 5, status: 'inactive', lines_deactivated: 2 });
        assert.equal(m._spy.extWrites[0].status, 'inactive');
        assert.equal(m._spy.extWrites[0].id, 4); // upsert vào ext đã có
        // Cờ active=false từng dòng (kèm route để bridge syncBtRoute chạy), KHÔNG remove
        assert.deepEqual(m._spy.lineWrites, [
            { id: 101, route: 12, active: false },
            { id: 102, route: 13, active: false },
        ]);
        // Tombstone để App gỡ điểm khi sync_delta (App hiện gỡ điểm qua deleted.route_lines)
        assert.equal(m._spy.tombWrites.length, 2);
        assert.equal(m._spy.tombWrites[0].model, 'rt.route.line');
        assert.equal(m._spy.tombWrites[0].ref_id, 101);
        assert.equal(m._spy.tombWrites[0].route, 12);
        // Chỉ gỡ dòng ĐANG active
        assert.ok(JSON.stringify(m._spy.lineSearch).includes('"active","=",true'));
    });

    it('active trở lại → KHÔNG tự bật lại dòng tuyến cũ', async () => {
        const m = makeStatus({ ext: { id: 4, customer: 5, status: 'inactive' } });
        const r = await m.set_status({ customer: 5, status: 'active' });
        assert.deepEqual(r, { customer: 5, status: 'active', lines_deactivated: 0 });
        assert.equal(m._spy.lineWrites.length, 0);
        assert.equal(m._spy.tombWrites.length, 0);
    });

    it('chưa có hồ sơ ext → tạo mới với status gửi lên', async () => {
        const m = makeStatus({ ext: null });
        await m.set_status({ customer: 5, status: 'inactive' });
        assert.equal(m._spy.extWrites[0].customer, 5);
        assert.ok(!('id' in m._spy.extWrites[0]));
    });

    it('thiếu customer / status lạ → lỗi', async () => {
        const m = makeStatus({});
        await assert.rejects(() => m.set_status({ status: 'active' }), /Thiếu điểm bán/);
        await assert.rejects(() => m.set_status({ customer: 5, status: 'deleted' }), /không hợp lệ/);
    });

    it('quyền MANAGE + KHÔNG có method xóa cứng KH nào được phơi thêm', () => {
        const m = makeExt({});
        const auth = require('../auth');
        const perms = m.permissions();
        assert.equal(perms.set_status, auth.MANAGE);
        assert.ok(!('delete' in perms) && !('remove' in perms) && !('destroy' in perms), 'không phơi đường xóa cứng');
    });
});

/* ===================== PHẦN 2 — points({status}) lọc trạng thái ===================== */

describe('điểm bán · rt.customer.ext.points lọc theo trạng thái', () => {
    function makePoints(fx) {
        const spy = {};
        const m = makeExt({
            'wh.customer': {
                search: async (d) => { spy.domains = d; return fx.customers || []; },
                count: async () => (fx.customers || []).length,
            },
            'sale.customer.group.member': { search: async () => [] },
            'rt.route.line': { search: async () => [] },
            'bt.saleman.checkin': { search: async () => [] },
        });
        // this.search: domain status → danh sách ext inactive; domain customer → ext theo trang
        m.search = async (d) => (d[0][0] === 'status' ? (fx.inactiveExt || []) : (fx.extRows || []));
        m._spy = spy;
        return m;
    }

    it('mặc định (không truyền status) → CHỈ đang hoạt động: loại KH inactive bằng ! IN', async () => {
        const m = makePoints({ inactiveExt: [{ customer: 7 }, { customer: 8 }], customers: [{ id: 5, code: 'K5' }] });
        await m.points({});
        const s = JSON.stringify(m._spy.domains);
        assert.ok(s.includes('"!"'), 'phải có phủ định NOT IN');
        assert.ok(s.includes('[7,8]'), 'loại đúng các KH inactive');
    });

    it('status=inactive → chỉ trả KH ngừng hoạt động; không có ai → rỗng ngay', async () => {
        const m = makePoints({ inactiveExt: [{ customer: 7 }], customers: [{ id: 7, code: 'K7' }] });
        await m.points({ status: 'inactive' });
        assert.ok(JSON.stringify(m._spy.domains).includes('"id","IN",[7]'));

        const m2 = makePoints({ inactiveExt: [] });
        const r2 = await m2.points({ status: 'inactive' });
        assert.deepEqual(r2.rows, []);
        assert.equal(r2.total, 0);
    });

    it('status=all → không thêm domain trạng thái', async () => {
        const m = makePoints({ inactiveExt: [{ customer: 7 }], customers: [] });
        await m.points({ status: 'all' });
        assert.ok(!JSON.stringify(m._spy.domains || []).includes('[7]'));
    });
});

/* ===================== PHẦN 2 — rt.route.line: trùng KH chỉ tính dòng active ===================== */

describe('tuyến · rt.route.line.write — dòng inactive không chặn thêm lại', () => {
    function makeLine(fx) {
        const spy = { writes: [], synced: [] };
        const m = new RtRouteLine(baseDb({}));
        m.context = { user: { id: 7 } };
        m.search = async () => fx.existing || [];
        m._write = async (a) => { spy.writes.push(a); return Object.assign({}, a); };
        m.syncBtRoute = async (rid) => { spy.synced.push(rid); return 0; };
        m._spy = spy;
        return m;
    }

    it('KH có dòng ACTIVE trong tuyến → vẫn chặn trùng', async () => {
        const m = makeLine({ existing: [{ id: 1, route: 12, customer: 5, active: true }] });
        await assert.rejects(() => m.write({ route: 12, customer: 5 }), /đã tồn tại trong tuyến/);
    });

    it('KH chỉ còn dòng INACTIVE (bị gỡ do ngừng hoạt động) → thêm lại TÁI DÙNG dòng cũ, bật active', async () => {
        const m = makeLine({ existing: [{ id: 9, route: 12, customer: 5, active: false }] });
        await m.write({ route: 12, customer: 5, sequence: 3 });
        assert.equal(m._spy.writes.length, 1);
        assert.equal(m._spy.writes[0].id, 9); // ghi đè dòng cũ, không tạo dòng thứ 2
        assert.equal(m._spy.writes[0].active, true);
        assert.equal(m._spy.writes[0].sequence, 3);
    });

    it('sửa dòng khác của chính nó không bị chặn (excludeId)', async () => {
        const m = makeLine({ existing: [{ id: 1, route: 12, customer: 5, active: true }] });
        await m.write({ id: 1, route: 12, customer: 5, sequence: 9 });
        assert.equal(m._spy.writes[0].id, 1);
    });
});

/* ===================== PHẦN 4 — vá import_points ===================== */

describe('điểm bán · import_points — chặn trùng SĐT + toạ độ (geocode)', () => {
    function makeImport(fx) {
        const spy = { custWrites: [], addrWrites: [], extWrites: [], geoCalls: 0 };
        const m = makeExt({
            'wh.customer': {
                // first theo domain: code hoặc contact_number
                first: async (d) => {
                    const [field, , value] = d[0];
                    if (field === 'code') return (fx.byCode || {})[value] || null;
                    if (field === 'contact_number') return (fx.byPhone || {})[value] || null;
                    return null;
                },
                write: async (a) => { spy.custWrites.push(a); return Object.assign({ id: 100 + spy.custWrites.length }, a); },
            },
            'res.address': {
                find_or_create: async () => Object.assign({ id: 55, lat: null, lng: null }, fx.addr || {}),
                write: async (a) => { spy.addrWrites.push(a); return a; },
            },
            'res.setting': { readStr: async () => fx.apiKey || null },
            'sale.customer.group': { first: async () => ({ id: 3 }), write: async () => ({ id: 3 }) },
        });
        // provinces: 1 tỉnh "ha noi" id=1, phường "me tri" id=12 (con trực tiếp)
        m.pool = { query: async (q) => {
            const text = typeof q === 'string' ? q : q.text;
            if (/parent IS NULL/.test(text)) return { rows: [{ id: 1, name: 'Hà Nội' }] };
            return { rows: [{ id: 12, name: 'Mễ Trì' }] };
        } };
        m.write = async (a) => { spy.extWrites.push(a); return { id: 1 }; };
        m._geocoder = () => ({ geocode: async () => { spy.geoCalls += 1; if (fx.geoFail) throw new Error('down'); return fx.geo || null; } });
        m._spy = spy;
        return m;
    }
    const hn = { province: 'Hà Nội', ward: 'Mễ Trì', line1: '14 Mễ Trì' };

    it('dryRun: trùng SĐT → skip + message nêu mã-tên KH; đếm skip_phone; KHÔNG geocode', async () => {
        const m = makeImport({ byPhone: { '0900': { id: 9, code: 'KH9', name: 'B' } }, apiKey: 'k' });
        const r = await m.import_points({ dryRun: true, rows: [
            Object.assign({ code: 'KH1', name: 'A', contact_number: '0900' }, hn), // trùng SĐT
            Object.assign({ code: 'KH2', name: 'C', contact_number: '0911' }, hn), // sạch
        ] });
        assert.equal(r.summary.skip_phone, 1);
        assert.equal(r.summary.create, 1);
        const row = r.preview.find((p) => p.code === 'KH1');
        assert.equal(row.status, 'skip');
        assert.match(row.message, /Trùng SĐT với KH: KH9 - B/);
        assert.equal(m._spy.geoCalls, 0); // dryRun tuyệt đối không gọi Goong
        assert.equal(m._spy.custWrites.length, 0);
    });

    it('dryRun: đếm missing_coords = dòng sẽ tạo mà file không có lat/lng', async () => {
        const m = makeImport({});
        const r = await m.import_points({ dryRun: true, rows: [
            Object.assign({ code: 'KH1', name: 'A' }, hn),                       // không toạ độ trong file
            Object.assign({ code: 'KH2', name: 'B', lat: 21, lng: 105 }, hn),    // có toạ độ
        ] });
        assert.equal(r.summary.missing_coords, 1);
    });

    it('ghi thật: trùng SĐT → KHÔNG tạo, vào errors + dup_phone', async () => {
        const m = makeImport({ byPhone: { '0900': { id: 9, code: 'KH9', name: 'B' } } });
        const r = await m.import_points({ rows: [Object.assign({ code: 'KH1', name: 'A', contact_number: '0900' }, hn)] });
        assert.equal(r.created, 0);
        assert.equal(r.dup_phone, 1);
        assert.match(r.errors[0].message, /Trùng SĐT với KH: KH9 - B/);
    });

    it('ghi thật: file có lat/lng → ghi vào EXT (nguồn import), KHÔNG ghi res_address, KHÔNG gọi Goong', async () => {
        const m = makeImport({ apiKey: 'k' });
        const r = await m.import_points({ rows: [Object.assign({ code: 'KH1', name: 'A', lat: 21.02, lng: 105.85 }, hn)] });
        assert.equal(r.created, 1);
        assert.equal(r.missing_coords, 0);
        assert.equal(m._spy.addrWrites.length, 0);
        assert.equal(m._spy.extWrites[0].lat, 21.02);
        assert.equal(m._spy.extWrites[0].coords_source, 'import');
        assert.equal(m._spy.geoCalls, 0);
    });

    it('ghi thật: không có toạ độ file → geocode Goong từ địa chỉ đầy đủ; thành công → ghi EXT (nguồn geocode)', async () => {
        const m = makeImport({ apiKey: 'k', geo: { lat: 10.1, lng: 106.2 } });
        const r = await m.import_points({ rows: [Object.assign({ code: 'KH1', name: 'A' }, hn)] });
        assert.equal(m._spy.geoCalls, 1);
        assert.equal(m._spy.addrWrites.length, 0); // TUYỆT ĐỐI không ghi res_address
        assert.equal(m._spy.extWrites[0].lat, 10.1);
        assert.equal(m._spy.extWrites[0].coords_source, 'geocode');
        assert.equal(r.missing_coords, 0);
    });

    it('ghi thật: geocode lỗi → VẪN tạo KH, đếm missing_coords (không chặn import)', async () => {
        const m = makeImport({ apiKey: 'k', geoFail: true });
        const r = await m.import_points({ rows: [Object.assign({ code: 'KH1', name: 'A' }, hn)] });
        assert.equal(r.created, 1);
        assert.equal(r.missing_coords, 1);
        assert.equal(m._spy.addrWrites.length, 0);
    });

    it('ghi thật: res.address đã có toạ độ (địa chỉ trùng KH cũ) → thừa hưởng vào EXT, không geocode lại', async () => {
        const m = makeImport({ apiKey: 'k', addr: { lat: 9, lng: 9 } });
        const r = await m.import_points({ rows: [Object.assign({ code: 'KH1', name: 'A' }, hn)] });
        assert.equal(m._spy.geoCalls, 0);
        assert.equal(m._spy.addrWrites.length, 0);
        assert.equal(m._spy.extWrites[0].lat, 9);
        assert.equal(r.missing_coords, 0);
    });
});

describe('điểm bán · rt.customer.ext.missing_coords + lọc points coords=missing', () => {
    it('missing_coords trả tổng + danh sách KH chưa có lat/lng (join res.address)', async () => {
        const m = makeExt({});
        m.pool = { query: async (q) => {
            const text = typeof q === 'string' ? q : q.text;
            if (/COUNT/.test(text)) return { rows: [{ n: '2' }] };
            return { rows: [{ id: 5, code: 'KH5', name: 'A' }, { id: 6, code: 'KH6', name: 'B' }] };
        } };
        const r = await m.missing_coords();
        assert.equal(r.total, 2);
        assert.equal(r.rows.length, 2);
        assert.equal(r.rows[0].code, 'KH5');
    });
    it('quyền VIEW', () => {
        const m = makeExt({});
        const auth = require('../auth');
        assert.equal(m.permissions().missing_coords, auth.VIEW);
    });
    it('points({coords:"missing"}) → chỉ trả các KH thiếu toạ độ (IN ids)', async () => {
        const spy = {};
        const m = makeExt({
            'wh.customer': { search: async (d) => { spy.domains = d; return []; }, count: async () => 0 },
        });
        m.search = async () => [];
        m.pool = { query: async () => ({ rows: [{ id: 5 }, { id: 6 }] }) };
        await m.points({ status: 'all', coords: 'missing' });
        assert.ok(JSON.stringify(spy.domains).includes('"id","IN",[5,6]'));
    });
});
