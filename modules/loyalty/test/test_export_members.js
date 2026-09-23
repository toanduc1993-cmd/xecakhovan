const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const ctrl = require('../controller');

/**
 * Mock req/res vừa đủ cho exportMembers: quyền, body, getModel (member.points + printable),
 * logger. Không dựng DB — chỉ kiểm phần thuần logic: whitelist options, map cột, chặn trần dòng.
 */
function mockReq(body, opts = {}) {
    const calls = { print: null, search: null, getModel: [] };
    const items = opts.items || [];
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
        db: {
            getModel(name, o) {
                calls.getModel.push({ name, opts: o });
                if (name === 'res.printable') {
                    return {
                        print_table_to_res(res, model, data, po) {
                            calls.print = { model, data, opts: po };
                        },
                    };
                }
                assert.equal(name, 'loyalty.member.points');
                return {
                    fields: {
                        customer_name: {}, owner_name: {}, point_type_name: {},
                        rank_ytd_earned: {}, joined_at: {}, lifetime_earned: {},
                        lifetime_spent: {}, balance: {}, available: {}, last_earn_at: {},
                    },
                    async search(domains, sopts) {
                        calls.search = { domains, opts: sopts };
                        return items;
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

const ROW = {
    customer_code: 'KH001',
    customer_name: 'Công ty A',
    owner_name: 'Chủ hàng X',
    point_type_name: 'Điểm thưởng',
    tier_name: 'Vàng',
    rank_point_type: 9,
    rank_point_type_name: 'Điểm thưởng XH',
    rank_ytd_earned: '1500.00',
    joined_at: new Date('2024-03-05T10:00:00Z'),
    lifetime_earned: '2500.50',
    lifetime_spent: '400.00',
    balance: '2100.50',
    available: '2000.00',
    last_earn_at: new Date('2025-08-19T03:00:00Z'),
};

describe('[Loyalty members export] xuất danh sách thành viên ra xlsx', () => {
    it('should export đúng các cột đang hiển thị, số ra kiểu số, ngày DD/MM/YYYY', async () => {
        const req = mockReq({ domains: [] }, { items: [ROW] });
        const res = mockRes();
        await ctrl.exportMembers(req, res);

        assert.equal(res.payload, null, 'không được trả JSON lỗi');
        const p = req._calls.print;
        assert.deepEqual(p.model.columns.map(c => c.label), [
            'Mã KH', 'Tên KH', 'Chủ hàng', 'Loại điểm', 'Hạng',
            'Điểm xét hạng (năm nay)', 'Loại điểm xét hạng', 'Tham gia',
            'Tổng tích lũy', 'Đã tiêu', 'Số dư', 'Khả dụng', 'Lần tích gần nhất',
        ]);
        const row = p.data[0];
        assert.equal(row.customer_code, 'KH001');
        assert.equal(row.customer_name, 'Công ty A');
        assert.equal(row.tier_name, 'Vàng');
        assert.equal(row.lifetime_earned, 2500.5);
        assert.equal(typeof row.balance, 'number', 'số phải ra kiểu số để Excel tính tổng');
        assert.equal(row.rank_ytd_earned, 1500);
        assert.equal(row.joined_at, '05/03/2024');
        assert.equal(row.last_earn_at, '19/08/2025');
        assert.equal(p.opts.format, 'excel');
        assert.match(p.opts.filename, /^loyalty-members-\d+$/);
        assert.doesNotMatch(p.opts.filename, /[^A-Za-z0-9._-]/, 'filename vào Content-disposition: chỉ ASCII');
    });

    it('should để trống điểm xét hạng khi loại điểm chưa ghép loại xét hạng', async () => {
        const item = Object.assign({}, ROW, { rank_point_type: null, rank_point_type_name: null, rank_ytd_earned: '0' });
        const req = mockReq({ domains: [] }, { items: [item] });
        await ctrl.exportMembers(req, mockRes());
        const row = req._calls.print.data[0];
        assert.equal(row.rank_ytd_earned, '', 'chưa cấu hình khác 0 điểm');
        assert.equal(row.rank_point_type_name, '');
    });

    it('should xuất theo domains đang lọc trên màn, không chỉ trang đang xem', async () => {
        const domains = [['customer_name', 'ILIKE', 'abc']];
        const req = mockReq({ domains }, { items: [ROW] });
        await ctrl.exportMembers(req, mockRes());
        assert.deepEqual(req._calls.search.domains, domains);
        assert.equal(req._calls.search.opts.offset, undefined, 'không phân trang khi export');
    });

    it('should lấy model kèm user — model tự chèn owner filter cho user không có ALL_STORER', async () => {
        const req = mockReq({ domains: [] }, { items: [ROW] });
        await ctrl.exportMembers(req, mockRes());
        const got = req._calls.getModel.find(g => g.name === 'loyalty.member.points');
        assert.deepEqual(got.opts, { user: req.user });
    });

    it('should reject orderBy không có trong model — quay về mặc định', async () => {
        const req = mockReq({ domains: [], options: { orderBy: 'pg_sleep(10) ASC' } }, { items: [ROW] });
        await ctrl.exportMembers(req, mockRes());
        assert.equal(req._calls.search.opts.orderBy, 'lifetime_earned DESC');
    });

    it('should giữ orderBy hợp lệ của cột đang sort trên màn', async () => {
        const req = mockReq({ domains: [], options: { orderBy: 'customer_name asc' } }, { items: [ROW] });
        await ctrl.exportMembers(req, mockRes());
        assert.equal(req._calls.search.opts.orderBy, 'customer_name ASC');
    });

    it('should bỏ options ngoài whitelist do client gửi lên', async () => {
        const req = mockReq({ domains: [], options: { orderBy: 'balance DESC', limit: 5, joins: [{ to: 'user' }] } }, { items: [ROW] });
        await ctrl.exportMembers(req, mockRes());
        assert.equal(req._calls.search.opts.joins, undefined);
        assert.notEqual(req._calls.search.opts.limit, 5, 'limit của client không được áp');
    });

    it('should reject khi vượt trần số dòng — nói rõ lý do', async () => {
        const items = new Array(50001).fill(ROW);
        const req = mockReq({ domains: [] }, { items });
        const res = mockRes();
        await ctrl.exportMembers(req, res);
        assert.equal(res.code, 400);
        assert.match(res.payload.message, /50000/);
        assert.equal(req._calls.print, null);
    });

    it('should xuất file chỉ có header khi không còn dòng nào khớp bộ lọc', async () => {
        const req = mockReq({ domains: [] }, { items: [] });
        const res = mockRes();
        await ctrl.exportMembers(req, res);
        assert.equal(res.payload, null);
        assert.deepEqual(req._calls.print.data, []);
    });

    it('should trả 403 khi không đủ quyền', async () => {
        const req = mockReq({ domains: [] }, { denied: true });
        const res = mockRes();
        await ctrl.exportMembers(req, res);
        assert.equal(res.code, 403);
        assert.equal(req._calls.print, null);
    });
});
