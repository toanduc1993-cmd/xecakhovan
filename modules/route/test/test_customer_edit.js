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
