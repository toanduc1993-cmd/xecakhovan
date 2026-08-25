const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ctrl = require('../controller');

// --- mock req/res: chỉ cần đủ cho exportTable (quyền, body, res.printable, logger) ---
function mockReq(body, opts = {}) {
    const calls = { print: null };
    return {
        _calls: calls,
        body,
        user: { id: 1 },
        core: { logger: { error() {} } },
        required(...actions) {
            if (opts.denied) {
                const e = new Error('Access denied!');
                e.status = 403;
                throw e;
            }
            calls.required = actions;
            return true;
        },
        db: {
            getModel(name) {
                assert.equal(name, 'res.printable');
                return {
                    print_table_to_res(res, model, data, o) {
                        calls.print = { model, data, opts: o };
                    },
                };
            },
        },
    };
}

function mockRes() {
    return {
        headers: {},
        code: 200,
        payload: null,
        setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
        status(c) { this.code = c; return this; },
        json(p) { this.payload = p; return this; },
    };
}

const COLUMNS = [{ col: 'c0', label: 'STT' }, { col: 'c1', label: 'TIỀN THU' }];
const ROWS = [{ c0: 1, c1: 1000 }, { c0: 2, c1: -500 }];

describe('report.exportTable · xuất bảng dashboard ra xlsx', () => {
    it('should build xlsx workbook when columns + rows hợp lệ', async () => {
        const req = mockReq({ filename: 'bao-cao-doi-soat', columns: COLUMNS, rows: ROWS });
        const res = mockRes();
        await ctrl.exportTable(req, res);
        assert.equal(res.payload, null, 'không được trả JSON lỗi');
        const p = req._calls.print;
        assert.deepEqual(p.model.columns, COLUMNS);
        assert.deepEqual(p.data, ROWS);
        assert.equal(p.opts.format, 'excel');
        assert.equal(p.opts.filename, 'bao-cao-doi-soat');
        assert.match(res.headers['x-filename'], /bao-cao-doi-soat/);
    });

    it('should reject khi thiếu columns', async () => {
        const req = mockReq({ rows: ROWS });
        const res = mockRes();
        await ctrl.exportTable(req, res);
        assert.equal(res.code, 400);
        assert.match(res.payload.message, /cột/i);
        assert.equal(req._calls.print, null);
    });

    it('should reject khi không có dòng nào', async () => {
        const req = mockReq({ columns: COLUMNS, rows: [] });
        const res = mockRes();
        await ctrl.exportTable(req, res);
        assert.equal(res.code, 400);
        assert.equal(req._calls.print, null);
    });

    it('should reject khi cột thiếu "col"', async () => {
        const req = mockReq({ columns: [{ label: 'STT' }], rows: ROWS });
        const res = mockRes();
        await ctrl.exportTable(req, res);
        assert.equal(res.code, 400);
        assert.equal(req._calls.print, null);
    });

    it('should reject khi vượt 20000 dòng — nói rõ lý do cho người dùng', async () => {
        const rows = new Array(20001).fill({ c0: 1, c1: 1 });
        const req = mockReq({ columns: COLUMNS, rows });
        const res = mockRes();
        await ctrl.exportTable(req, res);
        assert.equal(res.code, 400);
        assert.match(res.payload.message, /20000/);
        assert.equal(req._calls.print, null);
    });

    it('should khử ký tự nguy hiểm trong filename (path traversal + non-ASCII)', async () => {
        const req = mockReq({ filename: '../../etc/pá sswd', columns: COLUMNS, rows: ROWS });
        const res = mockRes();
        await ctrl.exportTable(req, res);
        const name = req._calls.print.opts.filename;
        assert.doesNotMatch(name, /[/\\]/);
        assert.doesNotMatch(name, /\.\./);
        assert.match(name, /^[A-Za-z0-9._-]+$/);
    });

    it('should trả 403 khi không đủ quyền', async () => {
        const req = mockReq({ columns: COLUMNS, rows: ROWS }, { denied: true });
        const res = mockRes();
        await ctrl.exportTable(req, res);
        assert.equal(res.code, 403);
        assert.equal(req._calls.print, null);
    });
});
