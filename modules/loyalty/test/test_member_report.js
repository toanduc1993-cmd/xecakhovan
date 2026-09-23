const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const report = require('../lib/member_report');

/**
 * Mock pool: trả kết quả theo THỨ TỰ truy vấn của build() — loại điểm, loại xét hạng,
 * chủ hàng, rồi truy vấn chính. Giữ lại text+values của truy vấn chính để kiểm mốc thời
 * gian và cột khoá tổng hợp (member vs customer) — hai thứ sai là toàn bộ số sai.
 */
function mockDb({ pt, rankPt = null, storer = { id: 7, name: 'BTNET Phú Thọ' }, rows = [] } = {}) {
    const calls = [];
    return {
        _calls: calls,
        pool: {
            async query(q) {
                const text = typeof q === 'string' ? q : q.text;
                calls.push({ text, values: (q && q.values) || [] });
                if (/FROM loyalty_point_type WHERE id/.test(text)) return { rows: pt ? [pt] : [] };
                if (/kind = 'rank'/.test(text)) return { rows: rankPt ? [rankPt] : [] };
                if (/FROM wh_storer/.test(text)) return { rows: storer ? [storer] : [] };
                return { rows };
            },
        },
    };
}

const SPEND_PT = { id: 3, owner: 7, code: 'TD', name: 'Điểm tiêu dùng', kind: 'spend' };
const GLOBAL_PT = { id: 5, owner: null, code: 'GLB', name: 'Điểm chung', kind: 'spend' };
const RANK_PT = { id: 9, name: 'Điểm xét hạng' };

const BASE = { owner: 7, point_type: 3, from: '2026-08-01', to: '2026-08-31' };

function mainQuery(db) {
    return db._calls.find(c => /FROM loyalty_member lm/.test(c.text));
}

function row(over = {}) {
    return Object.assign({
        member: 1, customer: 11, customer_code: 'KH001', customer_name: 'Công ty A',
        phone: '0900000001',
        available_before: '141', rank_before: '72', year_before: '141',
        earned_in: '0', spent_in: '0',
        available_after: '141', rank_after: '72', year_after: '141',
        first_order_at: new Date('2025-03-25T00:00:00+07:00'),
        last_order_at: new Date('2026-08-05T00:00:00+07:00'),
        days_active: 524, days_idle: 26,
        group_name: 'BTNET- Shop', tier_name: 'Đồng',
    }, over);
}

describe('[Member report] tham số đầu vào', () => {
    it('should reject khi thiếu chủ hàng', async () => {
        await assert.rejects(
            () => report.build(mockDb({ pt: SPEND_PT }), Object.assign({}, BASE, { owner: null })),
            /chủ hàng/i
        );
    });

    it('should reject khi thiếu loại điểm', async () => {
        await assert.rejects(
            () => report.build(mockDb({ pt: SPEND_PT }), Object.assign({}, BASE, { point_type: null })),
            /loại điểm/i
        );
    });

    it('should reject ngày không đúng định dạng', async () => {
        await assert.rejects(
            () => report.build(mockDb({ pt: SPEND_PT }), Object.assign({}, BASE, { from: '01/08/2026' })),
            /Từ ngày/i
        );
    });

    it('should reject khi "Đến ngày" trước "Từ ngày"', async () => {
        await assert.rejects(
            () => report.build(mockDb({ pt: SPEND_PT }), Object.assign({}, BASE, { to: '2026-07-01' })),
            /Đến ngày/i
        );
    });

    it('should reject khi chọn nhầm loại điểm xét hạng', async () => {
        const pt = Object.assign({}, SPEND_PT, { kind: 'rank' });
        await assert.rejects(() => report.build(mockDb({ pt }), BASE), /xét hạng/i);
    });

    it('should reject khi loại điểm thuộc chủ hàng khác', async () => {
        const pt = Object.assign({}, SPEND_PT, { owner: 99 });
        await assert.rejects(() => report.build(mockDb({ pt }), BASE), /không thuộc chủ hàng/i);
    });

    it('should reject loại điểm không tồn tại', async () => {
        await assert.rejects(() => report.build(mockDb({ pt: null }), BASE), /không tồn tại/i);
    });
});

describe('[Member report] mốc thời gian', () => {
    it('should chốt mốc trước kỳ = 00:00 ngày đầu kỳ, mốc hết kỳ = 00:00 ngày kế tiếp', async () => {
        const db = mockDb({ pt: SPEND_PT, rankPt: RANK_PT });
        await report.build(db, BASE);
        const q = mainQuery(db);
        const t0 = q.values[1], t1 = q.values[2];
        assert.equal(t0.getFullYear(), 2026);
        assert.equal(t0.getMonth(), 7, 'tháng 8');
        assert.equal(t0.getDate(), 1);
        assert.equal(t0.getHours(), 0);
        assert.equal(t1.getDate(), 1, 'hết 31/08 = 00:00 ngày 01/09');
        assert.equal(t1.getMonth(), 8, 'tháng 9');
    });

    it('should hiển thị mốc trước kỳ là ngày liền trước ngày đầu kỳ', async () => {
        const db = mockDb({ pt: SPEND_PT });
        const r = await report.build(db, BASE);
        assert.equal(r.meta.before_date, '2026-07-31');
    });

    it('should reset YTD theo năm của TỪNG mốc khi kỳ vắt qua đầu năm', async () => {
        const db = mockDb({ pt: SPEND_PT });
        await report.build(db, { owner: 7, point_type: 3, from: '2026-01-01', to: '2026-01-31' });
        const q = mainQuery(db);
        // $4 = đầu năm của mốc TRƯỚC kỳ (31/12/2025) -> 2025; $5 = đầu năm của mốc hết kỳ -> 2026
        assert.equal(q.values[3].getFullYear(), 2025);
        assert.equal(q.values[4].getFullYear(), 2026);
    });
});

describe('[Member report] khoá tổng hợp theo loại điểm', () => {
    it('should tổng hợp theo member với điểm riêng của chủ hàng', async () => {
        const db = mockDb({ pt: SPEND_PT });
        await report.build(db, BASE);
        const q = mainQuery(db);
        assert.match(q.text, /SELECT t\.member AS k/);
        assert.match(q.text, /a\.k {2}= lm\.id/);
    });

    it('should tổng hợp theo customer với điểm global — khớp cách ledger khoá FEFO', async () => {
        const db = mockDb({ pt: GLOBAL_PT });
        await report.build(db, Object.assign({}, BASE, { point_type: 5 }));
        const q = mainQuery(db);
        assert.match(q.text, /SELECT t\.customer AS k/);
        assert.match(q.text, /a\.k {2}= lm\.customer/);
    });
});

describe('[Member report] dữ liệu ra', () => {
    it('should map đủ cột của mẫu và đánh STT liên tục', async () => {
        const db = mockDb({ pt: SPEND_PT, rankPt: RANK_PT, rows: [row(), row({ customer_code: 'KH002' })] });
        const r = await report.build(db, BASE);
        assert.equal(r.rows.length, 2);
        assert.deepEqual(r.rows.map(x => x.index), [1, 2]);
        const a = r.rows[0];
        assert.equal(a.customer_code, 'KH001');
        assert.equal(a.phone, '0900000001');
        assert.equal(a.available_before, 141, 'điểm phải ra kiểu số, không phải chuỗi NUMERIC');
        assert.equal(typeof a.year_after, 'number');
        assert.equal(a.group_name, 'BTNET- Shop');
        assert.equal(a.tier_name, 'Đồng');
        assert.equal(a.days_idle, 26);
    });

    it('should cộng dòng tổng đúng 8 cột điểm của mẫu', async () => {
        const rows = [
            row({ available_before: '100', earned_in: '10', spent_in: '5', available_after: '105' }),
            row({ available_before: '200', earned_in: '20', spent_in: '0', available_after: '220' }),
        ];
        const r = await report.build(mockDb({ pt: SPEND_PT, rows }), BASE);
        assert.equal(r.totals.available_before, 300);
        assert.equal(r.totals.earned_in, 30);
        assert.equal(r.totals.spent_in, 5);
        assert.equal(r.totals.available_after, 325);
        assert.deepEqual(Object.keys(r.totals).sort(), report.TOTAL_FIELDS.slice().sort());
    });

    it('should đánh dấu đủ ĐK tiêu điểm khi vượt CẢ hai ngưỡng', async () => {
        const rows = [
            row({ customer_code: 'A', days_active: 524, available_after: '141' }),  // đủ
            row({ customer_code: 'B', days_active: 524, available_after: '23' }),   // thiếu điểm
            row({ customer_code: 'C', days_active: 30, available_after: '500' }),   // thiếu ngày
            row({ customer_code: 'D', days_active: 60, available_after: '100' }),   // đúng ngưỡng, chưa VƯỢT
        ];
        const r = await report.build(mockDb({ pt: SPEND_PT, rows }), BASE);
        assert.deepEqual(r.rows.map(x => x.eligible), [true, false, false, false]);
    });

    it('should không cho khách chưa từng mua là đủ ĐK (chưa kích hoạt)', async () => {
        const rows = [row({ days_active: null, first_order_at: null, available_after: '5000' })];
        const r = await report.build(mockDb({ pt: SPEND_PT, rows }), BASE);
        assert.equal(r.rows[0].eligible, false);
        assert.equal(r.rows[0].days_active, null);
    });

    it('should nhận ngưỡng tuỳ chỉnh từ bộ lọc', async () => {
        const rows = [row({ days_active: 30, available_after: '50' })];
        const r = await report.build(mockDb({ pt: SPEND_PT, rows }),
            Object.assign({}, BASE, { min_days: 10, min_points: 20 }));
        assert.equal(r.rows[0].eligible, true);
        assert.equal(r.meta.min_days, 10);
        assert.equal(r.meta.min_points, 20);
    });

    it('should mặc định ngưỡng 60 ngày / 100 điểm như mẫu', async () => {
        const r = await report.build(mockDb({ pt: SPEND_PT }), BASE);
        assert.equal(r.meta.min_days, report.DEFAULT_MIN_DAYS);
        assert.equal(r.meta.min_points, report.DEFAULT_MIN_POINTS);
        assert.equal(report.DEFAULT_MIN_DAYS, 60);
        assert.equal(report.DEFAULT_MIN_POINTS, 100);
    });

    it('should báo bị cắt khi vượt trần số dòng', async () => {
        const rows = [row({ customer_code: 'A' }), row({ customer_code: 'B' }), row({ customer_code: 'C' })];
        const r = await report.build(mockDb({ pt: SPEND_PT, rows }), Object.assign({}, BASE, { limit: 2 }));
        assert.equal(r.rows.length, 2);
        assert.equal(r.meta.truncated, true);
    });

    it('should trả tên chủ hàng + loại điểm xét hạng cho tiêu đề báo cáo', async () => {
        const r = await report.build(mockDb({ pt: SPEND_PT, rankPt: RANK_PT }), BASE);
        assert.equal(r.meta.owner_name, 'BTNET Phú Thọ');
        assert.equal(r.meta.point_type_name, 'Điểm tiêu dùng');
        assert.equal(r.meta.rank_point_type_name, 'Điểm xét hạng');
    });

    it('should vẫn chạy khi loại điểm chưa ghép loại xét hạng', async () => {
        const r = await report.build(mockDb({ pt: SPEND_PT, rankPt: null, rows: [row()] }), BASE);
        assert.equal(r.meta.rank_point_type, null);
        assert.equal(r.rows.length, 1);
    });
});

describe('[Member report] chỉ lấy đơn đã mua', () => {
    it('should bỏ đơn Mới và đơn Hủy khi tính ngày mua đầu/cuối', async () => {
        const db = mockDb({ pt: SPEND_PT });
        await report.build(db, BASE);
        const q = mainQuery(db);
        assert.match(q.text, /o\.status >= 20/);
        assert.match(q.text, /o\.status <> 90/);
    });

    it('should chỉ lấy đơn của đúng chủ hàng đang xem', async () => {
        const db = mockDb({ pt: SPEND_PT });
        await report.build(db, BASE);
        const q = mainQuery(db);
        assert.match(q.text, /FROM sale_order o\s+WHERE o\.owner = \$8/);
        assert.equal(q.values[7], 7);
    });
});
