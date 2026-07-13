const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtCustomerDraft = require('../models/rt.customer.draft');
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
