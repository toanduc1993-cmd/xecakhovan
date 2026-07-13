const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtCustomerDraft = require('../models/rt.customer.draft');
const RtOffroute = require('../models/rt.offroute');
const { buildHistoryRows } = require('../lib/points');

const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        log: async () => {}, publish: () => {},
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}

/* ===================== BE-1 · approved_at khi duyệt/từ chối ===================== */
describe('Lịch sử duyệt · rt.customer.draft set approved_at (BE-1)', () => {
    function makeDraft(fx) {
        const writes = [];
        const db = baseDb({
            'wh.customer': { first: async () => null, write: async (a) => ({ id: 99, ...a }) },
            'rt.customer.ext': { save_full: async () => ({}) },
        });
        const m = new RtCustomerDraft(db);
        m.context = { user: { id: 11, username: 'asm' } };
        m.findById = async () => fx.draft;
        m.write = async (a) => { writes.push(a); return { id: a.id, status: a.status }; };
        return { m, writes };
    }

    it('approve (KH mới) → approved_at là Date, approver đúng', async () => {
        const { m, writes } = makeDraft({ draft: { id: 5, name: 'Tạp hoá A', license_data: {} } });
        await m.approve({ id: 5 });
        assert.ok(writes[0].approved_at instanceof Date, 'approved_at phải được set');
        assert.equal(writes[0].approver, 11);
        assert.equal(writes[0].status, 1);
    });
    it('approve (sửa KH) → approved_at là Date', async () => {
        const { m, writes } = makeDraft({ draft: { id: 6, license_data: { edit_for: 115, changes: { name: 'Mới' } } } });
        await m.approve({ id: 6 });
        assert.ok(writes[0].approved_at instanceof Date);
    });
    it('reject → approved_at là Date + reject_reason lưu lại', async () => {
        const { m, writes } = makeDraft({ draft: { id: 7 } });
        await m.reject({ id: 7, reason: 'Thiếu ảnh biển hiệu' });
        assert.ok(writes[0].approved_at instanceof Date);
        assert.equal(writes[0].reject_reason, 'Thiếu ảnh biển hiệu');
        assert.equal(writes[0].status, 2);
    });
});

/* ===================== BE-2 · rt.customer.draft.history ===================== */
describe('Lịch sử duyệt · rt.customer.draft.history (BE-2)', () => {
    const T1 = new Date('2026-07-10T03:00:00Z');
    const T2 = new Date('2026-07-10T05:00:00Z');
    function makeHistory(fx) {
        const calls = { user: 0, cust: 0 };
        const db = baseDb({
            'user': { search: async () => { calls.user += 1; return fx.users || []; } },
            'wh.customer': { search: async () => { calls.cust += 1; return fx.customers || []; } },
            'rt.customer.ext': { search: async () => [] },
        });
        const m = new RtCustomerDraft(db);
        m.context = { user: { id: 11 } };
        m.search = async (domains, opts) => { m._domains = domains; m._opts = opts; return fx.drafts || []; };
        m.count = async () => (fx.drafts || []).length;
        return { m, calls };
    }
    const fxBase = {
        users: [{ id: 7, username: 'sale01', name: 'CVKD Bình' }, { id: 11, username: 'asm', name: 'ASM Vân' }],
        customers: [{ id: 115, code: 'KH115', name: 'Tạp hoá A' }],
        drafts: [
            { id: 9, saleman: 7, approver: 11, status: 2, reject_reason: 'Trùng điểm bán', created_at: T1, approved_at: T2, name: 'Cửa hàng Mới', contact_number: '0988', address_text: 'Số 1 HN', license_data: {} },
            { id: 8, saleman: 7, approver: 11, status: 1, created_at: T1, approved_at: T2, license_data: { edit_for: 115, changes: { name: 'Tên mới', area: 'CG' } } },
        ],
    };

    it('trả đủ 5 thứ: ai đề xuất · nội dung · ai duyệt · kết quả (+lý do) · 2 mốc thời gian giờ VN', async () => {
        const { m } = makeHistory(fxBase);
        const r = await m.history({});
        assert.equal(r.total, 2);
        const rej = r.rows.find((x) => x.id === 9);
        assert.equal(rej.type, 'new');
        assert.equal(rej.saleman_name, 'CVKD Bình');
        assert.equal(rej.approver_name, 'ASM Vân');
        assert.equal(rej.result, 'rejected');
        assert.equal(rej.reject_reason, 'Trùng điểm bán');
        assert.equal(rej.name, 'Cửa hàng Mới');
        assert.match(rej.created_at_vn, /10\/07\/2026 10:00/); // 03:00Z = 10:00 VN
        assert.match(rej.approved_at_vn, /10\/07\/2026 12:00/);
        const ok = r.rows.find((x) => x.id === 8);
        assert.equal(ok.type, 'edit');
        assert.equal(ok.result, 'approved');
        assert.equal(ok.customer_code, 'KH115');
        assert.ok(Array.isArray(ok.changes) && ok.changes.length === 2, 'edit phải có danh sách trường thay đổi');
        assert.ok(ok.changes.every((c) => c.label && c.new !== undefined));
    });
    it('KHÔNG N+1: tên user + KH gom mỗi loại 1 truy vấn', async () => {
        const { m, calls } = makeHistory(fxBase);
        await m.history({});
        assert.equal(calls.user, 1);
        assert.equal(calls.cust, 1);
    });
    it('lọc kết quả: rejected → chỉ status=2 trong domain', async () => {
        const { m } = makeHistory(fxBase);
        await m.history({ status: 'rejected' });
        assert.ok(JSON.stringify(m._domains).includes('[2]'));
        await m.history({ status: 'approved' });
        assert.ok(JSON.stringify(m._domains).includes('[1]'));
        await m.history({});
        assert.ok(JSON.stringify(m._domains).includes('[1,2]'));
    });
    it('lọc kỳ + người đề xuất + người duyệt vào domain', async () => {
        const { m } = makeHistory(fxBase);
        await m.history({ from: '2026-07-01', to: '2026-07-31', saleman: 7, approver: 11 });
        const d = JSON.stringify(m._domains);
        assert.ok(d.includes('saleman'));
        assert.ok(d.includes('approver'));
        assert.ok(d.includes('created_at'));
    });
    it('draft sửa BỊ TỪ CHỐI → hiện cũ→mới (KH chưa đổi nên giá trị cũ còn nguyên)', async () => {
        const { m } = makeHistory({
            ...fxBase,
            drafts: [{ id: 10, saleman: 7, approver: 11, status: 2, reject_reason: 'Sai', created_at: T1, approved_at: T2, license_data: { edit_for: 115, changes: { name: 'Tên đề xuất' } } }],
        });
        const r = await m.history({});
        const row = r.rows[0];
        assert.equal(row.changes[0].old, 'Tạp hoá A');
        assert.equal(row.changes[0].new, 'Tên đề xuất');
    });
});

/* ===================== BE-2 · rt.offroute.history ===================== */
describe('Lịch sử duyệt · rt.offroute.history (BE-2)', () => {
    const T1 = new Date('2026-07-11T01:00:00Z');
    const T2 = new Date('2026-07-11T02:30:00Z');
    function makeOff(fx) {
        const db = baseDb({
            'user': { search: async () => fx.users || [] },
            'wh.customer': { search: async () => fx.customers || [] },
        });
        const m = new RtOffroute(db);
        m.context = { user: { id: 11 } };
        m.search = async (domains, opts) => { m._domains = domains; return fx.rows || []; };
        m.count = async () => (fx.rows || []).length;
        return m;
    }
    it('trả đủ: NV · KH + lý do · người duyệt · kết quả + lý do từ chối · 2 mốc giờ VN', async () => {
        const m = makeOff({
            users: [{ id: 7, username: 'sale01', name: 'CVKD Bình' }, { id: 11, username: 'asm', name: 'ASM Vân' }],
            customers: [{ id: 115, code: 'KH115', name: 'Tạp hoá A' }],
            rows: [{ id: 3, saleman: 7, customer: 115, reason: 'KH gọi gấp', status: 2, approver: 11, reject_reason: 'Không hợp lệ', created_at: T1, approved_at: T2 }],
        });
        const r = await m.history({});
        const row = r.rows[0];
        assert.equal(row.type, 'offroute');
        assert.equal(row.saleman_name, 'CVKD Bình');
        assert.equal(row.customer_code, 'KH115');
        assert.equal(row.reason, 'KH gọi gấp');
        assert.equal(row.approver_name, 'ASM Vân');
        assert.equal(row.result, 'rejected');
        assert.equal(row.reject_reason, 'Không hợp lệ');
        assert.match(row.created_at_vn, /11\/07\/2026 08:00/);
        assert.match(row.approved_at_vn, /11\/07\/2026 09:30/);
    });
    it('permission có history cho quyền duyệt', () => {
        const m = makeOff({});
        assert.ok(m.permissions().history, 'rt.offroute phải phơi history');
    });
});

/* ===================== BE-4 · lịch sử KH dùng approved_at thật ===================== */
describe('Lịch sử KH · duyệt lúc nào (BE-4)', () => {
    it('buildHistoryRows: dòng do duyệt yêu cầu sửa → có approved_at (formatVN)', () => {
        const at = new Date('2026-07-10T05:00:00Z');
        const logs = [
            { username: 'asm', action: 'cập nhật', info: { name: 'Tên mới' }, created_at: at },
        ];
        const rows = buildHistoryRows(logs, [{ approver: 'asm', saleman_name: 'CVKD Bình', approved_at: at }]);
        assert.equal(rows[0].sender, 'CVKD Bình');
        assert.match(rows[0].approved_at || '', /10\/07\/2026 12:00/);
    });
    it('dòng KHÔNG phải từ yêu cầu sửa → approved_at null', () => {
        const rows = buildHistoryRows([{ username: 'admin', action: 'cập nhật', info: { name: 'X' }, created_at: new Date() }], []);
        assert.equal(rows[0].approved_at, null);
    });
});
