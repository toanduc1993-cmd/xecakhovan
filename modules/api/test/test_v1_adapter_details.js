const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { v1Adapter } = require('../v1_adapter');

/**
 * 64B-BE — v1Adapter trải error.details (object) lên top-level response lỗi để App
 * máy-đọc (error_code + open_visit khi rt.visit.open bị chặn). App cũ không đổi:
 * ok/message giữ nguyên, details không có thì response y như trước.
 */
function run(kind, body, statusCode = 200) {
    let out = null;
    const res = {
        statusCode,
        status(c) { this.statusCode = c; return this; },
        json(b) { out = b; return this; },
    };
    v1Adapter(kind)({}, res, () => {});
    res.json(body);
    return out;
}

describe('64B-BE · v1Adapter error details → top-level', () => {
    it('details object → trải lên top-level, ok/message không bị ghi đè', () => {
        const out = run('execute2', {
            data: null,
            error: {
                code: 'EXECUTE_ERROR',
                message: 'Cần check-out điểm "KH Vinamilk" trước khi viếng thăm điểm mới.',
                details: {
                    error_code: 'visit_in_progress',
                    open_visit: { id: 123, customer: 456, customer_name: 'KH Vinamilk', opened_at: '2026-07-25T02:10:00Z' },
                    ok: true, message: 'hack', // cố ghi đè → phải THUA ok/message thật
                },
            },
        });
        assert.equal(out.ok, false);
        assert.match(out.message, /KH Vinamilk/);
        assert.equal(out.error_code, 'visit_in_progress');
        assert.deepEqual(out.open_visit, { id: 123, customer: 456, customer_name: 'KH Vinamilk', opened_at: '2026-07-25T02:10:00Z' });
    });

    it('không có details → response y như cũ (backward compatible)', () => {
        const out = run('execute2', { data: null, error: { code: 'EXECUTE_ERROR', message: 'lỗi thường' } });
        assert.deepEqual(out, { ok: false, message: 'lỗi thường' });
    });

    it('details không phải object (string/array) → bỏ qua, không vỡ', () => {
        const s = run('execute2', { data: null, error: { code: 'X', message: 'm', details: 'chuỗi' } });
        assert.deepEqual(s, { ok: false, message: 'm' });
        const a = run('execute2', { data: null, error: { code: 'X', message: 'm', details: [1, 2] } });
        assert.deepEqual(a, { ok: false, message: 'm' });
    });

    it('thành công không đổi: { ok:true, message, result }', () => {
        const out = run('execute2', { data: { id: 1 }, error: null, meta: {} });
        assert.deepEqual(out, { ok: true, message: 'Thành công!', result: { id: 1 } });
    });
});
