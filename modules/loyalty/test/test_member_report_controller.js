const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ctrl = require('../controller');

const SPEND_PT = { id: 3, owner: 7, code: 'TD', name: 'Điểm tiêu dùng', kind: 'spend' };
const RANK_PT = { id: 9, name: 'Điểm xét hạng' };

function dbRow(over = {}) {
    return Object.assign({
        member: 1, customer: 11, customer_code: 'KH001', customer_name: 'Công ty A',
        phone: '0900000001',
        available_before: '141', rank_before: '72', year_before: '141',
        earned_in: '10', spent_in: '4',
        available_after: '147', rank_after: '82', year_after: '151',
        first_order_at: new Date('2025-03-25T00:00:00+07:00'),
        last_order_at: new Date('2026-08-05T00:00:00+07:00'),
        days_active: 524, days_idle: 26,
        group_name: 'BTNET- Shop', tier_name: 'Đồng',
    }, over);
}

/**
 * Mock req/res đủ cho 2 handler báo cáo: quyền, phạm vi chủ hàng, pool (member_report.build
 * chạy thật trên mock pool) và res.printable.
 */
function mockReq(body, opts = {}) {
    const calls = { print: null, required: null };
    const rows = opts.rows || [dbRow()];
    return {
        _calls: calls,
        body,
        user: { id: 1, party_id: 42 },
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
        allowTo(action) {
            const id = typeof action === 'object' ? action.id : action;
            return id === 'loyalty_all_storer' ? !!opts.allStorer : false;
        },
        db: {
            pool: {
                async query(q) {
                    const text = typeof q === 'string' ? q : q.text;
                    if (/FROM loyalty_point_type WHERE id/.test(text)) return { rows: [opts.pt || SPEND_PT] };
                    if (/kind = 'rank'/.test(text)) return { rows: [RANK_PT] };
                    if (/FROM wh_storer/.test(text)) return { rows: [{ id: 7, name: 'BTNET Phú Thọ' }] };
                    return { rows };
                },
            },
            getModel(name) {
                if (name === 'wh.storer.user') {
                    return { async search() { return opts.myStorers === undefined ? [{ storer: 7 }] : opts.myStorers; } };
                }
                if (name === 'res.printable') {
                    return {
                        print_table_to_res(res, model, data, po) {
                            calls.print = { model, data, opts: po };
                        },
                    };
                }
                throw new Error('unexpected model ' + name);
            },
        },
    };
}

function mockRes() {
    return {
        headers: {}, code: 200, payload: null,
        setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
        status(c) { this.code = c; return this; },
        json(p) { this.payload = p; return this; },
    };
}

const BODY = { owner: 7, point_type: 3, from: '2026-08-01', to: '2026-08-31', min_days: 60, min_points: 100 };

describe('[Member report] phạm vi chủ hàng', () => {
    it('should NOT trả dữ liệu của chủ hàng ngoài phạm vi user', async () => {
        const req = mockReq(BODY, { myStorers: [] });
        const res = mockRes();
        await ctrl.membersReportData(req, res);
        assert.equal(res.payload.ok, false);
        assert.match(res.payload.message, /quyền/i);
    });

    it('should cho xem mọi chủ hàng khi có quyền loyalty_all_storer', async () => {
        const req = mockReq(BODY, { allStorer: true, myStorers: [] });
        const res = mockRes();
        await ctrl.membersReportData(req, res);
        assert.equal(res.payload.ok, true);
    });

    it('should chặn export chủ hàng ngoài phạm vi (403, không sinh file)', async () => {
        const req = mockReq(BODY, { myStorers: [] });
        const res = mockRes();
        await ctrl.membersReportExport(req, res);
        assert.equal(res.code, 403);
        assert.equal(req._calls.print, null);
    });

    it('should trả 403 khi thiếu quyền xem thành viên', async () => {
        const req = mockReq(BODY, { denied: true });
        const res = mockRes();
        await ctrl.membersReportExport(req, res);
        assert.equal(res.code, 403);
        assert.equal(req._calls.print, null);
    });
});

describe('[Member report] endpoint dữ liệu', () => {
    it('should trả rows + totals + meta cho màn hình', async () => {
        const req = mockReq(BODY);
        const res = mockRes();
        await ctrl.membersReportData(req, res);
        assert.equal(res.payload.ok, true);
        const r = res.payload.result;
        assert.equal(r.rows.length, 1);
        assert.equal(r.totals.earned_in, 10);
        assert.equal(r.meta.owner_name, 'BTNET Phú Thọ');
        assert.equal(r.meta.before_date, '2026-07-31');
    });

    it('should trả ok:false kèm lý do khi tham số sai', async () => {
        const req = mockReq(Object.assign({}, BODY, { from: 'hôm qua' }));
        const res = mockRes();
        await ctrl.membersReportData(req, res);
        assert.equal(res.payload.ok, false);
        assert.match(res.payload.message, /Từ ngày/i);
    });
});

describe('[Member report] file Excel', () => {
    it('should xuất đúng 19 cột theo mẫu, nhãn cột điểm mang mốc ngày thật', async () => {
        const req = mockReq(BODY);
        await ctrl.membersReportExport(req, mockRes());
        const cols = req._calls.print.model.columns;
        assert.equal(cols.length, 19);
        assert.deepEqual(cols.map(c => c.col), [
            'index', 'customer_code', 'customer_name', 'phone',
            'available_before', 'rank_before', 'year_before',
            'earned_in', 'spent_in',
            'available_after', 'rank_after', 'year_after',
            'first_order_at', 'last_order_at', 'days_active', 'days_idle',
            'group_name', 'tier_name', 'eligible',
        ]);
        assert.match(cols[4].label, /khả dụng đến 31\/07\/2026/);
        assert.match(cols[9].label, /khả dụng đến 31\/08\/2026/);
        assert.match(cols[18].label, />60 ngày và >100 điểm/);
    });

    it('should đặt dòng TỔNG CỘNG ngay dưới header như mẫu', async () => {
        const rows = [dbRow({ customer_code: 'A' }), dbRow({ member: 2, customer_code: 'B' })];
        const req = mockReq(BODY, { rows });
        await ctrl.membersReportExport(req, mockRes());
        const data = req._calls.print.data;
        assert.equal(data.length, 3, 'dòng tổng + 2 khách');
        assert.equal(data[0].customer_code, 'TỔNG CỘNG');
        assert.equal(data[0].earned_in, 20);
        assert.equal(data[0].available_before, 282);
        assert.equal(data[1].customer_code, 'A');
    });

    it('should ghi nhãn "Đủ đk tiêu điểm" đúng theo ngưỡng', async () => {
        const rows = [
            dbRow({ customer_code: 'A', days_active: 524, available_after: '147' }),
            dbRow({ member: 2, customer_code: 'B', days_active: 524, available_after: '23' }),
        ];
        const req = mockReq(BODY, { rows });
        await ctrl.membersReportExport(req, mockRes());
        const data = req._calls.print.data;
        assert.equal(data[1].eligible, 'Đủ đk tiêu điểm');
        assert.equal(data[2].eligible, '');
    });

    it('should để trống ngày/số ngày khi khách chưa từng mua', async () => {
        const rows = [dbRow({ first_order_at: null, last_order_at: null, days_active: null, days_idle: null })];
        const req = mockReq(BODY, { rows });
        await ctrl.membersReportExport(req, mockRes());
        const r = req._calls.print.data[1];
        assert.equal(r.first_order_at, '');
        assert.equal(r.days_active, '');
        assert.equal(r.days_idle, '');
    });

    it('should xuất số ra kiểu số để Excel tính tổng được', async () => {
        const req = mockReq(BODY);
        await ctrl.membersReportExport(req, mockRes());
        const r = req._calls.print.data[1];
        assert.equal(typeof r.available_after, 'number');
        assert.equal(r.available_after, 147);
    });

    it('should đặt tên file ASCII an toàn cho Content-disposition', async () => {
        const req = mockReq(BODY);
        const res = mockRes();
        await ctrl.membersReportExport(req, res);
        const name = req._calls.print.opts.filename;
        assert.doesNotMatch(name, /[^A-Za-z0-9._-]/);
        assert.match(name, /2026-08-01.*2026-08-31/);
        assert.equal(req._calls.print.opts.format, 'excel');
    });
});
