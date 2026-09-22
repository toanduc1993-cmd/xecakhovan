const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtMobile = require('../models/rt.mobile');
const RtCustomerDraft = require('../models/rt.customer.draft');
const RtCustomerExt = require('../models/rt.customer.ext');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => {
            if (!models[n]) throw new Error('no model ' + n);
            const mm = models[n];
            if (!mm.columns) mm.columns = [];
            if (!mm.tableName) mm.tableName = n.replace(/\./g, '_');
            return mm;
        },
    };
}

/* ===================== BE-1 · customer_request_edit (phạm vi tuyến) ===================== */
describe('DMS sửa KH chờ duyệt · rt.mobile.customer_request_edit (BE-1)', () => {
    function makeMobile(fx) {
        const draftWrites = [];
        const db = baseDb({
            'rt.customer.draft': {
                first: async () => fx.existedDraft || null,
                write: async (a) => { draftWrites.push(a); return { id: 1, ...a }; },
            },
            // guard đọc rt.* (route_membership)
            'rt.route.assignment': { search: async () => (fx.inRoute ? [{ saleman: 7, route: 10, from_date: null, to_date: null }] : []) },
            'rt.route.line': { first: async () => (fx.inRoute ? { id: 50, route: 10, customer: 115, active: true } : null) },
            // gói gộp C: kiểm bắt buộc lúc gửi — KH này đã đủ Chủ cửa hàng + phân khúc
            'rt.customer.ext': {
                first: async () => ({ id: 4, customer: 115, contact_name: 'Chị Hiền' }),
                _customer_segment: async () => 'N3',
            },
        });
        const m = new RtMobile(db);
        m.context = { user: { id: 7 } };
        return { m, draftWrites };
    }

    it('KH trong tuyến → tạo draft với edit_for + changes (status 0)', async () => {
        const { m, draftWrites } = makeMobile({ inRoute: true });
        const res = await m.customer_request_edit({ client_uuid: 'u1', customer: 115, changes: { name: 'Tên mới', area: 'CG' } });
        assert.equal(res.status, 0);
        assert.deepEqual(draftWrites[0].license_data, { edit_for: 115, changes: { name: 'Tên mới', area: 'CG' } });
        assert.equal(draftWrites[0].saleman, 7);
    });
    it('KH ngoài tuyến → từ chối', async () => {
        const { m } = makeMobile({ inRoute: false });
        await assert.rejects(() => m.customer_request_edit({ client_uuid: 'u2', customer: 999, changes: {} }), /không thuộc tuyến/);
    });
    it('thiếu khách hàng → lỗi', async () => {
        const { m } = makeMobile({ inRoute: true });
        await assert.rejects(() => m.customer_request_edit({ client_uuid: 'u3' }), /Thiếu khách hàng/);
    });
    it('idempotent: client_uuid đã tồn tại → trả draft cũ, KHÔNG kiểm tuyến/ghi mới', async () => {
        const { m, draftWrites } = makeMobile({ inRoute: false, existedDraft: { id: 88, status: 0 } });
        const res = await m.customer_request_edit({ client_uuid: 'u1', customer: 115, changes: {} });
        assert.deepEqual(res, { id: 88, status: 0 });
        assert.equal(draftWrites.length, 0);
    });
});

/* ===================== BE-2 · approve (edit) áp đúng nơi ===================== */
describe('DMS sửa KH chờ duyệt · rt.customer.draft.approve nhánh edit (BE-2)', () => {
    function makeApprove(fx) {
        const whWrites = []; const extWrites = []; const draftWrites = [];
        const wh = {
            columns: [], tableName: 'wh_customer',
            first: async () => (fx.dupPhone ? { id: 99, code: 'KH9', name: 'B' } : null),
            write: async (a) => { whWrites.push(a); return { id: a.id }; },
        };
        // RtCustomerExt thật để kiểm save_full tách field đúng nơi.
        const extDb = baseDb({ 'wh.customer': wh });
        const ext = new RtCustomerExt(extDb);
        ext.context = { user: { id: 11, username: 'asm' } };
        ext.first = async () => (fx.existingExt !== undefined ? fx.existingExt : { id: 3, customer: 5, contact_name: 'Chị Hiền', status: 'active' });
        ext._customer_segment = async () => (fx.segment !== undefined ? fx.segment : 'N3'); // KH đã có phân khúc
        ext.write = async (a) => { extWrites.push(a); return { id: a.id || 3 }; };

        const db = baseDb({ 'wh.customer': wh, 'rt.customer.ext': ext });
        const draft = new RtCustomerDraft(db);
        draft.context = { user: { id: 11, username: 'asm' } };
        draft.findById = async () => fx.draft;
        draft.write = async (a) => { draftWrites.push(a); return { id: a.id, status: a.status }; };
        return { draft, whWrites, extWrites, draftWrites };
    }

    it('trường chung → wh.customer, trường đi tuyến → rt_customer_ext; đóng draft status 1', async () => {
        const { draft, whWrites, extWrites, draftWrites } = makeApprove({
            draft: { id: 8, license_data: { edit_for: 5, changes: { name: 'Tên mới', contact_number: '0911', area: 'CG', status: 'inactive' } } },
        });
        const res = await draft.approve({ id: 8 });
        assert.deepEqual(res, { id: 8, status: 1, customer: 5 });
        // chung
        assert.equal(whWrites[0].id, 5);
        assert.equal(whWrites[0].name, 'Tên mới');
        assert.equal(whWrites[0].contact_number, '0911');
        assert.ok(!('area' in whWrites[0]), 'trường đi tuyến KHÔNG lọt vào wh.customer');
        // ext
        assert.equal(extWrites[0].customer, 5);
        assert.equal(extWrites[0].area, 'CG');
        assert.equal(extWrites[0].status, 'inactive');
        // draft đóng
        assert.equal(draftWrites[0].status, 1);
        assert.equal(draftWrites[0].approver, 11);
        assert.equal(draftWrites[0].created_customer, 5);
    });
    it('chặn trùng SĐT khi duyệt → approve ném lỗi (không đóng draft)', async () => {
        const { draft, draftWrites } = makeApprove({
            dupPhone: true,
            draft: { id: 9, license_data: { edit_for: 5, changes: { contact_number: '0911' } } },
        });
        await assert.rejects(() => draft.approve({ id: 9 }), /Trùng SĐT/);
        assert.equal(draftWrites.length, 0);
    });
});

/* ===================== BE-3 · pending() làm giàu diff cho người duyệt ===================== */
describe('DMS hàng đợi duyệt · rt.customer.draft.pending (BE-3)', () => {
    function makeDraft(drafts) {
        const db = baseDb({
            'wh.customer': { first: async (dom) => {
                const id = dom[0][2];
                return id === 5 ? { id: 5, code: 'KH005', name: 'Tạp hóa A', contact_number: '0900' } : null;
            } },
            'rt.customer.ext': { first: async (dom) => {
                const cust = dom[0][2];
                return cust === 5 ? { id: 9, customer: 5, area: 'CG', status: 'active' } : null;
            } },
            'user': { search: async () => [{ id: 7, username: 'asm01', name: 'CVKD Bình' }] },
        });
        const m = new RtCustomerDraft(db);
        m.context = { user: { id: 11 } };
        m.search = async () => drafts;
        return m;
    }

    it('draft sửa → type edit + diff cũ→mới (ghép wh.customer + ext) + tên NV', async () => {
        const m = makeDraft([
            { id: 8, saleman: 7, license_data: { edit_for: 5, changes: { name: 'Tạp hóa A mở rộng', area: 'Cộng Hòa', contact_number: '0900' } } },
        ]);
        const [row] = await m.pending();
        assert.equal(row.type, 'edit');
        assert.equal(row.customer, 5);
        assert.equal(row.customer_code, 'KH005');
        assert.equal(row.saleman_name, 'CVKD Bình');
        // contact_number không đổi (0900) → bỏ; còn name + area
        assert.equal(row.diff.length, 2);
        const name = row.diff.find((d) => d.field === 'name');
        assert.deepEqual({ old: name.old, new: name.new }, { old: 'Tạp hóa A', new: 'Tạp hóa A mở rộng' });
        const area = row.diff.find((d) => d.field === 'area');
        assert.deepEqual({ old: area.old, new: area.new }, { old: 'CG', new: 'Cộng Hòa' });
    });

    it('draft KH mới → type new + tên/SĐT/địa chỉ', async () => {
        const m = makeDraft([
            { id: 12, saleman: 7, name: 'Cửa hàng Mới', contact_number: '0988', address_text: 'Số 1 HN', license_data: {} },
        ]);
        const [row] = await m.pending();
        assert.equal(row.type, 'new');
        assert.equal(row.name, 'Cửa hàng Mới');
        assert.equal(row.contact_number, '0988');
        assert.equal(row.address_text, 'Số 1 HN');
        assert.ok(!('diff' in row));
    });

    it('không có draft chờ duyệt → []', async () => {
        const m = makeDraft([]);
        assert.deepEqual(await m.pending(), []);
    });
});

/* ===================== BE-4 · sửa ĐỊA CHỈ: ward_id + address_raw → res_address ===================== */
/**
 * App KHÔNG gửi `address` (id res_address) — nó không nằm trong GENERAL_FIELDS nên sẽ bị
 * splitCustomerFields loại ÂM THẦM. Hợp đồng: gửi `ward_id` + `address_raw` (số nhà/đường),
 * BE dựng/khớp res_address lúc DUYỆT rồi gán `wh_customer.address`.
 */
describe('DMS sửa địa chỉ KH · ward_id + address_raw (BE-4)', () => {
    const WARDS = { 12: { id: 12, name: 'Phường Nhân Chính' }, 11: { id: 11, name: 'Phường Mai Dịch' } };

    function makeMobileAddr(fx = {}) {
        const draftWrites = [];
        const db = baseDb({
            'rt.customer.draft': { first: async () => null, write: async (a) => { draftWrites.push(a); return { id: 1, ...a }; } },
            'rt.route.assignment': { search: async () => [{ saleman: 7, route: 10, from_date: null, to_date: null }] },
            'rt.route.line': { first: async () => ({ id: 50, route: 10, customer: 115, active: true }) },
            'rt.customer.ext': {
                first: async () => ({ id: 4, customer: 115, contact_name: 'Chị Hiền' }),
                _customer_segment: async () => 'N3',
            },
            'res.address.entity': { findById: async (id) => WARDS[id] || null },
        });
        const m = new RtMobile(db);
        m.context = { user: { id: 7 } };
        return { m, draftWrites, fx };
    }

    it('gửi ward_id + address_raw → draft giữ nguyên cả cặp cho lúc duyệt', async () => {
        const { m, draftWrites } = makeMobileAddr();
        await m.customer_request_edit({
            client_uuid: 'a1', customer: 115,
            changes: { ward_id: 12, address_raw: '15 Cầu Giấy' },
        });
        assert.deepEqual(draftWrites[0].license_data.changes, { ward_id: 12, address_raw: '15 Cầu Giấy' });
    });

    it('ward_id không có thật → chặn NGAY lúc sale gửi, KHÔNG tạo draft', async () => {
        const { m, draftWrites } = makeMobileAddr();
        await assert.rejects(
            () => m.customer_request_edit({ client_uuid: 'a2', customer: 115, changes: { ward_id: 999 } }),
            /Phường\/Xã không hợp lệ/,
        );
        assert.equal(draftWrites.length, 0);
    });

    function makeApproveAddr(fx = {}) {
        const whWrites = []; const addrCalls = [];
        const wh = {
            columns: [], tableName: 'wh_customer',
            first: async () => null, // không trùng SĐT
            findById: async () => ({ id: 5, address: 84, address_raw: fx.currentLine1 !== undefined ? fx.currentLine1 : '12 Cầu Giấy' }),
            write: async (a) => { whWrites.push(a); return { id: a.id }; },
        };
        const address = {
            find_or_create: async (a) => { addrCalls.push(a); return { id: 900 + a.ward_id }; },
        };
        const models = {
            'wh.customer': wh,
            'res.address': address,
            'res.address.entity': { findById: async (id) => WARDS[id] || null },
        };
        const ext = new RtCustomerExt(baseDb(models));
        ext.context = { user: { id: 11, username: 'asm' } };
        ext.first = async () => ({ id: 3, customer: 5, contact_name: 'Chị Hiền', status: 'active' });
        ext._customer_segment = async () => 'N3';
        ext.write = async (a) => ({ id: a.id || 3 });

        const draft = new RtCustomerDraft(baseDb(Object.assign({}, models, { 'rt.customer.ext': ext })));
        draft.context = { user: { id: 11, username: 'asm' } };
        draft.findById = async () => fx.draft;
        draft.write = async (a) => ({ id: a.id, status: a.status });
        return { draft, whWrites, addrCalls };
    }

    it('duyệt → dựng res_address từ (ward_id, line1) rồi gán wh_customer.address', async () => {
        const { draft, whWrites, addrCalls } = makeApproveAddr({
            draft: { id: 20, license_data: { edit_for: 5, changes: { ward_id: 12, address_raw: '15 Cầu Giấy' } } },
        });
        await draft.approve({ id: 20 });
        assert.deepEqual(addrCalls, [{ ward_id: 12, line1: '15 Cầu Giấy' }]);
        assert.equal(whWrites[0].address, 912);
        assert.equal(whWrites[0].address_raw, '15 Cầu Giấy');
        assert.ok(!('ward_id' in whWrites[0]), 'ward_id KHÔNG phải cột wh_customer');
    });

    it('chỉ đổi xã (không gửi address_raw) → giữ nguyên số nhà hiện có của KH', async () => {
        const { draft, whWrites, addrCalls } = makeApproveAddr({
            draft: { id: 21, license_data: { edit_for: 5, changes: { ward_id: 11 } } },
        });
        await draft.approve({ id: 21 });
        assert.deepEqual(addrCalls, [{ ward_id: 11, line1: '12 Cầu Giấy' }]);
        assert.equal(whWrites[0].address, 911);
    });

    it('không gửi ward_id → KHÔNG đụng địa chỉ (không tạo res_address)', async () => {
        const { draft, whWrites, addrCalls } = makeApproveAddr({
            draft: { id: 22, license_data: { edit_for: 5, changes: { name: 'Tên mới' } } },
        });
        await draft.approve({ id: 22 });
        assert.deepEqual(addrCalls, []);
        assert.ok(!('address' in whWrites[0]));
    });

    it('ward_id lạ lúc duyệt → ném lỗi, KHÔNG ghi gì vào wh.customer', async () => {
        const { draft, whWrites } = makeApproveAddr({
            draft: { id: 23, license_data: { edit_for: 5, changes: { ward_id: 999 } } },
        });
        await assert.rejects(() => draft.approve({ id: 23 }), /Phường\/Xã không tồn tại/);
        assert.equal(whWrites.length, 0);
    });

    it('bảng duyệt hiện Phường/Xã theo TÊN (không phải id)', async () => {
        const db = baseDb({
            'wh.customer': { first: async () => ({ id: 5, code: 'KH005', name: 'Tạp hóa A', address: 84 }) },
            'rt.customer.ext': { first: async () => ({ id: 9, customer: 5 }) },
            'user': { search: async () => [{ id: 7, username: 'asm01', name: 'CVKD Bình' }] },
            'res.address': { findById: async () => ({ id: 84, ward: 'Phường Mai Dịch', line1: '12 Cầu Giấy' }) },
            'res.address.entity': { findById: async (id) => WARDS[id] || null },
        });
        const m = new RtCustomerDraft(db);
        m.context = { user: { id: 11 } };
        m.search = async () => [
            { id: 30, saleman: 7, license_data: { edit_for: 5, changes: { ward_id: 12, address_raw: '15 Cầu Giấy' } } },
        ];
        const [row] = await m.pending();
        const ward = row.diff.find((d) => d.field === 'ward');
        assert.deepEqual({ label: ward.label, old: ward.old, new: ward.new },
            { label: 'Phường/Xã', old: 'Phường Mai Dịch', new: 'Phường Nhân Chính' });
        // ward_id thô KHÔNG hiện cho người duyệt.
        assert.ok(!row.diff.some((d) => d.field === 'ward_id'));
    });
});
