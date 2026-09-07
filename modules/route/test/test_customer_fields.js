const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { splitCustomerFields, normalizeCustomerFields, EXT_FIELDS, FIELD_LABELS } = require('../lib/points');

describe('trường KH mới · splitCustomerFields phân luồng đúng (bẫy: field ngoài danh sách bị bỏ qua âm thầm)', () => {
    it('3 trường mới → EXT; email/tax_code → GENERAL; contact_name (chủ cửa hàng) → EXT', () => {
        const { general, ext } = splitCustomerFields({
            name: 'Tạp hóa A', email: 'a@b.vn', tax_code: '0101234567',
            contact_name: 'Anh Tú', zalo_phone: '0912345678', zalo_account: 'anhtu', facebook_url: 'https://fb.com/x',
        });
        assert.equal(general.email, 'a@b.vn');
        assert.equal(general.tax_code, '0101234567');
        assert.equal(ext.contact_name, 'Anh Tú');
        assert.equal(ext.zalo_phone, '0912345678');
        assert.equal(ext.zalo_account, 'anhtu');
        assert.equal(ext.facebook_url, 'https://fb.com/x');
    });
    it('segment KHÔNG nằm trong EXT_FIELDS (resolve thành groups trước khi ghi, không phải cột)', () => {
        assert.ok(!EXT_FIELDS.includes('segment'));
        const { general, ext } = splitCustomerFields({ segment: 'N2' });
        assert.ok(!('segment' in general) && !('segment' in ext));
    });
    it('FIELD_LABELS có nhãn tiếng Việt cho tab Lịch sử (kể cả segment cho diff duyệt)', () => {
        assert.equal(FIELD_LABELS.zalo_phone, 'SĐT Zalo');
        assert.equal(FIELD_LABELS.zalo_account, 'Tên TK Zalo');
        assert.equal(FIELD_LABELS.facebook_url, 'Link Facebook');
        assert.equal(FIELD_LABELS.segment, 'Phân khúc');
    });
});

describe('trường KH mới · normalizeCustomerFields — validate NHẸ, chỉ khi có nhập', () => {
    it('để trống tất cả → không lỗi, trả nguyên arg', () => {
        const r = normalizeCustomerFields({ name: 'A' });
        assert.equal(r.name, 'A');
    });
    it('email sai → lỗi; đúng → giữ nguyên', () => {
        assert.throws(() => normalizeCustomerFields({ email: 'sai-dinh-dang' }), /Email không đúng định dạng/);
        assert.equal(normalizeCustomerFields({ email: 'a@b.vn' }).email, 'a@b.vn');
    });
    // A1 (đợt 2): "MST/CCCD" — chỉ chữ số + "-", KHÔNG còn ràng buộc 10/13 số.
    it('tax_code (MST/CCCD): MST 10/13 số, CCCD 12 số, MST chi nhánh có "-" đều OK', () => {
        assert.equal(normalizeCustomerFields({ tax_code: '0101234567' }).tax_code, '0101234567');
        assert.equal(normalizeCustomerFields({ tax_code: '0101234567001' }).tax_code, '0101234567001');
        assert.equal(normalizeCustomerFields({ tax_code: '012345678901' }).tax_code, '012345678901'); // CCCD 12 số
        assert.equal(normalizeCustomerFields({ tax_code: '0123456789-001' }).tax_code, '0123456789-001'); // giữ "-"
        assert.equal(normalizeCustomerFields({ tax_code: '12345' }).tax_code, '12345'); // không giới hạn độ dài
    });
    it('tax_code có chữ → lỗi rõ; khoảng trắng/chấm bị bỏ, "-" giữ nguyên', () => {
        assert.throws(() => normalizeCustomerFields({ tax_code: 'AB123' }), /chỉ gồm chữ số và dấu "-"/);
        assert.throws(() => normalizeCustomerFields({ tax_code: '0123 456 78x' }), /chỉ gồm chữ số/);
        assert.equal(normalizeCustomerFields({ tax_code: ' 0123.456-001 ' }).tax_code, '0123456-001');
    });
    it('"-" chỉ được nằm giữa các cụm số: "-", "-01", "01-", "1--2" → lỗi; trần 64 ký tự', () => {
        for (const bad of ['-', '--', '-0123', '0123-', '1--2']) {
            assert.throws(() => normalizeCustomerFields({ tax_code: bad }), /chỉ gồm chữ số và dấu "-"/, bad);
        }
        assert.equal(normalizeCustomerFields({ tax_code: '1'.repeat(64) }).tax_code, '1'.repeat(64));
        assert.throws(() => normalizeCustomerFields({ tax_code: '1'.repeat(65) }), /tối đa 64 ký tự/);
    });
    it('tax_code gửi rỗng (có key) → null để xoá giá trị cũ; không gửi key → không đụng', () => {
        assert.equal(normalizeCustomerFields({ tax_code: '' }).tax_code, null);
        assert.equal(normalizeCustomerFields({ tax_code: '   ' }).tax_code, null);
        assert.ok(!('tax_code' in normalizeCustomerFields({ name: 'A' })));
    });
    it('FIELD_LABELS.tax_code đổi nhãn thành MST/CCCD', () => {
        assert.equal(FIELD_LABELS.tax_code, 'MST/CCCD');
    });
    it('facebook_url thiếu scheme → tự thêm https://; không phải URL → lỗi', () => {
        assert.equal(normalizeCustomerFields({ facebook_url: 'fb.com/shop.abc' }).facebook_url, 'https://fb.com/shop.abc');
        assert.equal(normalizeCustomerFields({ facebook_url: 'https://facebook.com/x' }).facebook_url, 'https://facebook.com/x');
        assert.throws(() => normalizeCustomerFields({ facebook_url: 'không phải url' }), /Link Facebook không hợp lệ/);
    });
    it('zalo_phone định dạng SĐT (chấp nhận khoảng trắng/chấm/gạch, chuẩn hoá lại)', () => {
        assert.equal(normalizeCustomerFields({ zalo_phone: '0912 345.678' }).zalo_phone, '0912345678');
        assert.throws(() => normalizeCustomerFields({ zalo_phone: 'abc' }), /SĐT Zalo không đúng định dạng/);
    });
    it('không mutate arg gốc', () => {
        const arg = { facebook_url: 'fb.com/x' };
        normalizeCustomerFields(arg);
        assert.equal(arg.facebook_url, 'fb.com/x');
    });
});

/* ===================== create_full / save_full / detail / customer_360 ===================== */

const RtCustomerExt = require('../models/rt.customer.ext');
const RtMobile = require('../models/rt.mobile');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}
const SEG_CFG = JSON.stringify({ N1: ['KA'], N2: ['BTNETSIBUON'], N3: ['BTNETSHOP'], N4: ['BTNETMC'] });
const SEG_GROUPS = [
    { id: 2, code: 'BTNETSIBUON', name: 'Sỉ buôn' },
    { id: 3, code: 'BTNETSHOP', name: 'Shop' },
    { id: 9, code: 'BTNET_PTH', name: 'Vùng Phú Thọ' },
];
function segModels(fx, spy) {
    return {
        'res.setting': { readStr: async () => fx.cfg || SEG_CFG },
        'sale.customer.group': {
            first: async (d) => SEG_GROUPS.find((g) => String(g[d[0][0]]) === String(d[0][2])) || null,
            search: async (d) => {
                const flat = (Array.isArray(d) ? d : []).filter(Array.isArray);
                const ids = (flat.find((x) => x[0] === 'id') || [])[2] || [];
                const codes = (flat.find((x) => x[0] === 'code') || [])[2] || [];
                return SEG_GROUPS.filter((g) => ids.includes(g.id) || codes.includes(g.code));
            },
        },
        'sale.customer.group.member': {
            search: async (d) => {
                const flat = (Array.isArray(d) ? d : []).filter(Array.isArray);
                const byCust = flat.find((x) => x[0] === 'customer');
                let rows = fx.members || [];
                if (byCust) rows = rows.filter((m) => m.customer === byCust[2]);
                return rows;
            },
            write: async (a) => { spy.memberWrites.push(a); return a; },
            remove: async (d) => { spy.memberRemoves.push(d); return 1; },
        },
    };
}

describe('34A · rt.customer.ext.create_full — segment + trường mới', () => {
    function makeCreate(fx) {
        const spy = { custWrites: [], extWrites: [], memberWrites: [], memberRemoves: [] };
        const models = Object.assign(segModels(fx, spy), {
            'wh.customer': {
                first: async () => null,
                write: async (a) => { spy.custWrites.push(a); return Object.assign({ id: 9, code: 'KH009' }, a); },
            },
            'res.address': { find_or_create: async () => ({ id: 55, lat: null, lng: null }), write: async () => ({}) },
        });
        const m = new RtCustomerExt(baseDb(models));
        m.context = { user: { id: 7 } };
        m.first = async () => null; // ext chưa có (KH mới) — upsert sẽ INSERT
        m.write = async (a) => { spy.extWrites.push(a); return { id: 1 }; };
        m._spy = spy;
        return m;
    }
    it('chọn N3 + đủ trường mới → KH vào BTNETSHOP; email/MST vào wh.customer; zalo/fb/chủ cửa hàng vào ext', async () => {
        const m = makeCreate({});
        await m.create_full({
            name: 'A', contact_number: '0912', ward_id: 1, segment: 'N3',
            email: 'a@b.vn', tax_code: '0101234567', contact_name: 'Chị Hiền',
            zalo_phone: '0912 345 678', zalo_account: 'hien', facebook_url: 'fb.com/hien',
        });
        assert.equal(m._spy.custWrites[0].email, 'a@b.vn');
        assert.equal(m._spy.custWrites[0].tax_code, '0101234567');
        assert.deepEqual(m._spy.memberWrites, [{ customer: 9, customer_group: 3 }]);
        const ext = m._spy.extWrites[0];
        assert.equal(ext.contact_name, 'Chị Hiền');
        assert.equal(ext.zalo_phone, '0912345678');
        assert.equal(ext.facebook_url, 'https://fb.com/hien');
    });
    it('email sai → chặn TRƯỚC khi tạo', async () => {
        const m = makeCreate({});
        await assert.rejects(() => m.create_full({ name: 'A', contact_number: '09', ward_id: 1, email: 'x' }), /Email/);
        assert.equal(m._spy.custWrites.length, 0);
    });
});

describe('34A · rt.customer.ext.save_full — đổi phân khúc CHỈ HOÁN ĐỔI + điền trường trống cho KH cũ', () => {
    function makeSave(fx) {
        const spy = { custWrites: [], extWrites: [], memberWrites: [], memberRemoves: [] };
        const models = Object.assign(segModels(fx, spy), {
            'wh.customer': { first: async () => null, write: async (a) => { spy.custWrites.push(a); return a; } },
        });
        const m = new RtCustomerExt(baseDb(models));
        m.context = { user: { id: 7 } };
        m.first = async () => fx.ext || null;
        m.write = async (a) => { spy.extWrites.push(a); return { id: 1 }; };
        m._spy = spy;
        return m;
    }
    it('KH ở BTNETSHOP(N3) + vùng PTH → đổi N2: gỡ đúng SHOP, thêm SIBUON, VÙNG CÒN NGUYÊN (luồng duyệt App cũng đi qua đây)', async () => {
        const m = makeSave({
            ext: { id: 4, customer: 5, contact_name: 'Chị Hiền', status: 'active' }, // KH đã đủ trường bắt buộc
            members: [{ customer: 5, customer_group: 3 }, { customer: 5, customer_group: 9 }],
        });
        await m.save_full({ customer: 5, segment: 'N2', zalo_phone: '0912345678' });
        assert.equal(m._spy.memberRemoves.length, 1);
        assert.ok(JSON.stringify(m._spy.memberRemoves[0]).includes('"customer_group","=",3'));
        assert.deepEqual(m._spy.memberWrites, [{ customer: 5, customer_group: 2 }]);
        assert.equal(m._spy.extWrites[0].zalo_phone, '0912345678'); // ext vẫn cập nhật cùng lượt
    });
    it('KH cũ (trường trống) → điền MST/Email/Zalo/FB/Chủ cửa hàng vào được, không đụng nhóm khi không gửi segment', async () => {
        const m = makeSave({
            ext: { id: 4, customer: 5, status: 'active' },
            members: [{ customer: 5, customer_group: 3, customer_group_code: 'BTNETSHOP' }], // đã có phân khúc N3
        });
        await m.save_full({
            customer: 5, email: 'moi@x.vn', tax_code: '0101234567',
            contact_name: 'Chủ mới', zalo_phone: '0900000001', zalo_account: 'chumoi', facebook_url: 'fb.com/chumoi',
        });
        assert.equal(m._spy.custWrites[0].email, 'moi@x.vn');
        assert.equal(m._spy.extWrites[0].contact_name, 'Chủ mới');
        assert.equal(m._spy.extWrites[0].zalo_account, 'chumoi');
        assert.equal(m._spy.memberWrites.length, 0);
        assert.equal(m._spy.memberRemoves.length, 0);
    });
    it('segment rỗng/không gửi → không đổi nhóm (KH đã có phân khúc + chủ cửa hàng)', async () => {
        const m = makeSave({
            ext: { id: 4, customer: 5, contact_name: 'Chị Hiền', status: 'active' },
            members: [{ customer: 5, customer_group: 3, customer_group_code: 'BTNETSHOP' }],
        });
        await m.save_full({ customer: 5, segment: '', area: 'CG' });
        assert.equal(m._spy.memberWrites.length, 0);
    });
});

describe('34A · segment hiện tại của KH — App/web không "mù" khi mở màn Sửa', () => {
    it('rt.customer.ext.detail trả segment (suy từ nhóm thực) + các trường ext mới', async () => {
        const spy = { memberWrites: [], memberRemoves: [] };
        const models = Object.assign(segModels({ members: [{ customer: 5, customer_group: 3, customer_group_code: 'BTNETSHOP' }] }, spy), {
            'wh.customer': { search: async () => [{ id: 5, code: 'K5', name: 'A', address_lat: 20, address_lng: 100 }] },
            'rt.route.line': { search: async () => [] },
            'bt.saleman.route': { search: async () => [] },
            'bt.saleman.checkin': { search: async () => [] },
        });
        const m = new RtCustomerExt(baseDb(models));
        m.context = { user: { id: 7 } };
        m.first = async () => ({ id: 4, customer: 5, status: 'active', contact_name: 'Chị Hiền', zalo_phone: '0912', zalo_account: 'hien', facebook_url: 'https://fb.com/hien' });
        const d = await m.detail({ customer: 5 });
        assert.equal(d.segment, 'N3');
        assert.equal(d.ext.zalo_phone, '0912');
        assert.equal(d.ext.zalo_account, 'hien');
        assert.equal(d.ext.facebook_url, 'https://fb.com/hien');
    });
    it('rt.mobile.customer_360 trả segment (màn Sửa App đọc từ đây); KH ngoài rổ → null', async () => {
        const spy = { memberWrites: [], memberRemoves: [] };
        const mk = (members, extRows) => {
            const models = Object.assign(segModels({ members }, spy), {
                'wh.customer': { search: async () => [{ id: 5, name: 'A', email: 'cu@x.vn', tax_code: '0101234567' }] },
                'rt.customer.ext': { search: async () => extRows || [] },
                'sale.order': { search: async () => [] },
                'rt.visit': { search: async () => [] },
            });
            const m = new RtMobile(baseDb(models));
            m.context = { user: { id: 7 } };
            return m;
        };
        const r = await mk([{ customer: 5, customer_group: 2, customer_group_code: 'BTNETSIBUON' }]).customer_360({ customer: 5 });
        assert.equal(r.segment, 'N2');
        const r2 = await mk([{ customer: 5, customer_group: 9, customer_group_code: 'BTNET_PTH' }]).customer_360({ customer: 5 });
        assert.equal(r2.segment, null); // "Khác" → null: App hiểu là CHƯA phân khúc
    });
    it('rt.mobile.customer_360 trả ĐỦ trường ext trong customer (đổ sẵn màn Sửa — không mất giá trị cũ)', async () => {
        const spy = { memberWrites: [], memberRemoves: [] };
        const models = Object.assign(segModels({ members: [] }, spy), {
            'wh.customer': { search: async () => [{ id: 5, name: 'A', email: 'cu@x.vn', tax_code: '0101234567' }] },
            'rt.customer.ext': { search: async () => [{ customer: 5, contact_name: 'Chị Hiền', zalo_phone: '0912', zalo_account: 'hien', facebook_url: 'https://fb.com/hien' }] },
            'sale.order': { search: async () => [] },
            'rt.visit': { search: async () => [] },
        });
        const m = new RtMobile(baseDb(models));
        m.context = { user: { id: 7 } };
        const r = await m.customer_360({ customer: 5 });
        assert.equal(r.customer.email, 'cu@x.vn');            // trường chung (wh_customer) sẵn có
        assert.equal(r.customer.tax_code, '0101234567');
        assert.equal(r.customer.contact_name, 'Chị Hiền');    // trường ext gộp vào customer
        assert.equal(r.customer.zalo_phone, '0912');
        assert.equal(r.customer.zalo_account, 'hien');
        assert.equal(r.customer.facebook_url, 'https://fb.com/hien');
    });
});

/* ===================== PHẦN C (gói gộp) — BẮT BUỘC Chủ cửa hàng + Nhóm KH ===================== */

describe('BẮT BUỘC · luồng TẠO — thiếu contact_name/segment → lỗi rõ', () => {
    function makeCreate2(fx) {
        const spy = { custWrites: [], extWrites: [], memberWrites: [], memberRemoves: [] };
        const models = Object.assign(segModels(fx || {}, spy), {
            'wh.customer': { first: async () => null, write: async (a) => { spy.custWrites.push(a); return Object.assign({ id: 9, code: 'KH009' }, a); } },
            'res.address': { find_or_create: async () => ({ id: 55, lat: null, lng: null }), write: async () => ({}) },
        });
        const m = new RtCustomerExt(baseDb(models));
        m.context = { user: { id: 7 } };
        m.first = async () => null; // ext chưa có (KH mới) — upsert sẽ INSERT
        m.write = async (a) => { spy.extWrites.push(a); return { id: 1 }; };
        m._spy = spy;
        return m;
    }
    it('create_full thiếu Chủ cửa hàng → "Vui lòng nhập Chủ cửa hàng"; thiếu segment → "Vui lòng chọn Nhóm KH"', async () => {
        const m = makeCreate2();
        await assert.rejects(
            () => m.create_full({ name: 'A', contact_number: '0912', ward_id: 1, segment: 'N3' }),
            /Vui lòng nhập Chủ cửa hàng/
        );
        await assert.rejects(
            () => m.create_full({ name: 'A', contact_number: '0912', ward_id: 1, contact_name: 'Chị Hiền' }),
            /Vui lòng chọn Nhóm KH \(N1–N4\)/
        );
        assert.equal(m._spy.custWrites.length, 0);
    });
});

describe('BẮT BUỘC · luồng SỬA (save_full) — kiểm SAU KHI ÁP changes, KHÔNG chặn oan', () => {
    function makeSave2(fx) {
        const spy = { custWrites: [], extWrites: [], memberWrites: [], memberRemoves: [] };
        const models = Object.assign(segModels(fx, spy), {
            'wh.customer': { first: async () => null, write: async (a) => { spy.custWrites.push(a); return a; } },
        });
        const m = new RtCustomerExt(baseDb(models));
        m.context = { user: { id: 7 } };
        m.first = async () => fx.ext || null;
        m.write = async (a) => { spy.extWrites.push(a); return { id: 1 }; };
        m._spy = spy;
        return m;
    }
    it('🔺 CHỐNG CHẶN OAN: KH ĐÃ CÓ đủ 2 trường → sửa mỗi SĐT (changes không chứa 2 trường) → LƯU ĐƯỢC', async () => {
        const m = makeSave2({
            ext: { id: 4, customer: 5, contact_name: 'Chị Hiền', status: 'active' },
            members: [{ customer: 5, customer_group: 3, customer_group_code: 'BTNETSHOP' }], // đang N3
        });
        await m.save_full({ customer: 5, contact_number: '0999888777' });
        assert.equal(m._spy.custWrites[0].contact_number, '0999888777'); // lưu thành công
    });
    it('KH CHƯA có segment + changes không cung cấp → CHẶN với lỗi rõ', async () => {
        const m = makeSave2({
            ext: { id: 4, customer: 5, contact_name: 'Chị Hiền', status: 'active' },
            members: [{ customer: 5, customer_group: 9, customer_group_code: 'BTNET_PTH' }], // ngoài rổ → chưa phân khúc
        });
        await assert.rejects(() => m.save_full({ customer: 5, area: 'CG' }), /Vui lòng chọn Nhóm KH \(N1–N4\)/);
    });
    it('KH chưa có contact_name + changes cung cấp → HỢP LỆ; changes XOÁ contact_name (gửi rỗng) → CHẶN', async () => {
        const m = makeSave2({
            ext: { id: 4, customer: 5, status: 'active' },
            members: [{ customer: 5, customer_group: 3, customer_group_code: 'BTNETSHOP' }],
        });
        await m.save_full({ customer: 5, contact_name: 'Chủ mới' }); // cung cấp qua changes → OK
        const m2 = makeSave2({
            ext: { id: 4, customer: 5, contact_name: 'Chị Hiền', status: 'active' },
            members: [{ customer: 5, customer_group: 3, customer_group_code: 'BTNETSHOP' }],
        });
        await assert.rejects(() => m2.save_full({ customer: 5, contact_name: '' }), /Vui lòng nhập Chủ cửa hàng/);
    });
});

describe('BẮT BUỘC · customer_request_edit chặn NGAY lúc sale gửi (không chờ approve)', () => {
    const RtMobile2 = require('../models/rt.mobile');
    function makeEdit(fx) {
        const spy = { draftWrites: [] };
        const models = {
            'rt.customer.draft': { first: async () => null, write: async (a) => { spy.draftWrites.push(a); return Object.assign({ id: 88 }, a); } },
            'rt.route.assignment': { search: async () => [{ saleman: 7, route: 10, from_date: null, to_date: null }] },
            'rt.route.line': { first: async () => ({ id: 1, route: 10, customer: 115, active: true }) },
            'rt.customer.ext': {
                first: async () => fx.ext !== undefined ? fx.ext : null,
                _customer_segment: async () => fx.segment !== undefined ? fx.segment : null,
            },
        };
        const m = new RtMobile2(baseDb(models));
        m.context = { user: { id: 7 } };
        m._spy = spy;
        return m;
    }
    it('KH đủ 2 trường sẵn → sửa mỗi SĐT vẫn gửi được (chống chặn oan)', async () => {
        const m = makeEdit({ ext: { contact_name: 'Chị Hiền' }, segment: 'N3' });
        const r = await m.customer_request_edit({ client_uuid: 'e9', customer: 115, changes: { contact_number: '0911' } });
        assert.equal(r.status, 0);
        assert.equal(m._spy.draftWrites.length, 1);
    });
    it('KH chưa có segment + changes không cung cấp → chặn NGAY, draft KHÔNG được tạo', async () => {
        const m = makeEdit({ ext: { contact_name: 'Chị Hiền' }, segment: null });
        await assert.rejects(
            () => m.customer_request_edit({ client_uuid: 'e10', customer: 115, changes: { contact_number: '0911' } }),
            /Vui lòng chọn Nhóm KH \(N1–N4\)/
        );
        assert.equal(m._spy.draftWrites.length, 0);
    });
    it('changes cung cấp segment → qua (kể cả KH chưa phân khúc)', async () => {
        const m = makeEdit({ ext: { contact_name: 'Chị Hiền' }, segment: null });
        const r = await m.customer_request_edit({ client_uuid: 'e11', customer: 115, changes: { segment: 'N2' } });
        assert.equal(r.status, 0);
    });
});

describe('BẮT BUỘC · Import Excel MIỄN TRỪ (file DMS cũ không có 2 cột này)', () => {
    it('import_points KHÔNG có Chủ cửa hàng / Nhóm KH → vẫn tạo thành công', async () => {
        const spy = { extWrites: [] };
        const m = new RtCustomerExt(baseDb({
            'wh.customer': { first: async () => null, write: async (a) => Object.assign({ id: 100 }, a) },
            'res.address': { find_or_create: async () => ({ id: 55, lat: null, lng: null }), write: async () => ({}) },
            'res.setting': { readStr: async () => null },
            'sale.customer.group': { first: async () => ({ id: 3 }), write: async () => ({ id: 3 }) },
        }));
        m.context = { user: { id: 7 } };
        m.pool = { query: async () => ({ rows: [] }) };
        m.write = async (a) => { spy.extWrites.push(a); return { id: 1 }; };
        m._geocoder = () => ({ geocode: async () => null });
        const r = await m.import_points({ rows: [{ code: 'KH1', name: 'A' }] }); // không contact_name, không segment
        assert.equal(r.created, 1); // đường import đi thẳng this.write, KHÔNG qua create_full → miễn trừ tự nhiên
        assert.equal(r.errors.length, 0);
    });
});
