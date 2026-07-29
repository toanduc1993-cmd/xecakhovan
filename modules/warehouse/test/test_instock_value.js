const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const moment = require('moment');

const utils = require('template-core/db/utils');
const WhReport = require('../models/wh.report');

/**
 * instock_value() chỉ dùng this.db.utils.evalPrefix + this._query nên dựng
 * instance trần qua Object.create là đủ, không cần bootstrap cả app/DB.
 * `_query` được stub để bắt SQL + params và trả về fixture.
 */
function makeReport(stockRows, saleRows) {
    const report = Object.create(WhReport.prototype);
    report.db = { utils };
    report.log = { debug() {}, error() {}, warn() {}, info() {} };
    report.calls = [];
    report._query = async (sql, params) => {
        report.calls.push({ sql, params: params.slice() });
        // Query 1 = tồn theo lô, query 2 = số bán kỳ trước.
        return report.calls.length === 1
            ? stockRows.map(r => Object.assign({}, r))
            : (saleRows || []);
    };
    return report;
}

function baseArgs(extra) {
    return Object.assign({
        warehouse: [], owner: 0, category: 0, product: 0, price_type: 'po',
    }, extra || {});
}

function lotRow(extra) {
    return Object.assign({
        product: 1, code: 'P1', name: 'SP 1', items_per_box: 10,
        expired_date: null, shelf_life: null,
        qty_instock: '100', value: '1000',
        receive_date: null, first_receive_date: null, age: 0, age_wh: 0,
    }, extra || {});
}

describe('wh.report.instock_value — ngày chốt tồn', () => {
    it('should use qty_instock (fast path) when date is today', async () => {
        const report = makeReport([lotRow()]);
        await report.instock_value(baseArgs({ date: moment().format('YYYY-MM-DD') }));

        const { sql } = report.calls[0];
        assert.ok(sql.includes('SUM(l.qty_instock) as qty_instock'), 'phải cộng thẳng qty_instock');
        assert.ok(!sql.includes('wh_inventory_line_out'), 'không dựng lại tồn khi chốt hôm nay');
        assert.ok(sql.includes('l.qty_instock > 0'));
        assert.ok(!sql.includes('l.last_instock_date'));
    });

    it('should use qty_instock (fast path) when date is in the future', async () => {
        const report = makeReport([lotRow()]);
        await report.instock_value(baseArgs({ date: moment().add(5, 'day').format('YYYY-MM-DD') }));
        assert.ok(!report.calls[0].sql.includes('wh_inventory_line_out'));
    });

    it('should rebuild stock from shipment history when date is in the past', async () => {
        const report = makeReport([lotRow()]);
        await report.instock_value(baseArgs({ date: '2025-06-15' }));

        const { sql, params } = report.calls[0];
        assert.ok(sql.includes('wh_inventory_line_out'), 'phải trừ phần đã xuất trước mốc');
        assert.ok(sql.includes('l.last_instock_date >= $2'), 'phải lọc dòng còn tồn tại mốc');
        assert.ok(sql.includes('l.receive_date < $2'));
        assert.ok(sql.includes('HAVING SUM('), 'phải loại các nhóm tồn <= 0');
        // Mốc chặn = 00:00 ngày kế tiếp -> "đến hết ngày 15/06".
        assert.equal(
            moment(params[1]).format('YYYY-MM-DD HH:mm:ss'),
            '2025-06-16 00:00:00'
        );
        assert.equal(params[2], '2025-06-15');
    });

    it('should fall back to today when date is missing or invalid', async () => {
        for (const date of [undefined, '', 'khong-phai-ngay']) {
            const report = makeReport([lotRow()]);
            const res = await report.instock_value(baseArgs({ date }));
            assert.equal(res.meta.date, moment().format('YYYY-MM-DD'));
            assert.ok(!report.calls[0].sql.includes('wh_inventory_line_out'));
        }
    });

    it('should count previous-month sales relative to the selected date', async () => {
        const report = makeReport([lotRow()]);
        const res = await report.instock_value(baseArgs({ date: '2025-06-15' }));

        assert.equal(res.meta.sale_period, '05/2025');
        const saleParams = report.calls[1].params;
        assert.equal(moment(saleParams[0]).format('YYYY-MM-DD'), '2025-05-01');
        assert.equal(moment(saleParams[1]).format('YYYY-MM-DD'), '2025-05-31');
    });
});

describe('wh.report.instock_value — tuổi tồn / tuổi kho', () => {
    it('should age from the batch root receive date and the current-warehouse receive date separately', async () => {
        const report = makeReport([lotRow()]);
        await report.instock_value(baseArgs({ date: '2025-06-15' }));

        const { sql } = report.calls[0];
        assert.ok(sql.includes('LEFT JOIN wh_inventory_line bl ON l.batch_id = bl.id'),
            'tuổi tồn phải lấy từ dòng gốc của lô');
        // Tuổi tồn: ngày chốt - ngày nhập kho đầu tiên (dòng gốc, fallback dòng hiện tại).
        assert.ok(sql.includes('($3::date - MIN(COALESCE(bl.receive_date, l.receive_date))::date) as age'));
        // Tuổi kho: ngày chốt - ngày nhập vào chính kho đang xét.
        assert.ok(sql.includes('($3::date - MIN(l.receive_date)::date) as age_wh'));
    });

    it('should keep age >= age_wh for stock transferred into the selected warehouse', async () => {
        // Lô nhập lần đầu 01/01, điều chuyển sang kho đang xem 01/03 -> tuổi tồn > tuổi kho.
        const report = makeReport([lotRow({ age: 165, age_wh: 106 })]);
        const res = await report.instock_value(baseArgs({ date: '2025-06-15' }));

        assert.equal(res.items[0].age, 165);
        assert.equal(res.items[0].age_wh, 106);
        assert.ok(res.items[0].age >= res.items[0].age_wh);
    });
});

describe('wh.report.instock_value — thời hạn sử dụng', () => {
    it('should take shelf life from product.life_time', async () => {
        const report = makeReport([lotRow({ shelf_life: 18 })]);
        const res = await report.instock_value(baseArgs({ date: '2025-06-15' }));

        assert.ok(report.calls[0].sql.includes('p.life_time as shelf_life'));
        assert.equal(res.items[0].shelf_life, 18);
    });

    it('should return null shelf life when the product has no life_time', async () => {
        const report = makeReport([
            lotRow({ shelf_life: null }),
            lotRow({ shelf_life: 0 }),
        ]);
        const res = await report.instock_value(baseArgs({ date: '2025-06-15' }));
        for (const item of res.items) {
            assert.equal(item.shelf_life, null);
        }
    });

    it('should NOT split lots by mfg_date (row granularity stays product + HSD)', async () => {
        const report = makeReport([lotRow()]);
        await report.instock_value(baseArgs({ date: '2025-06-15' }));
        assert.ok(!report.calls[0].sql.includes('l.mfg_date'));
        assert.ok(report.calls[0].sql.includes(
            'GROUP BY l.product, p.code, p.name, p.items_per_box, p.life_time, l.expired_date'));
    });

    it('should measure months_to_expire against the selected date, not today', async () => {
        const exp = new Date('2025-09-15T00:00:00+07:00');
        const report = makeReport([lotRow({ expired_date: exp })]);
        const res = await report.instock_value(baseArgs({ date: '2025-06-15' }));

        assert.equal(res.items[0].months_to_expire, 3);
    });
});

describe('wh.report.instock_value — tenant/scope filter', () => {
    it('should NOT read other warehouses or owners than the ones requested', async () => {
        const report = makeReport([lotRow()]);
        await report.instock_value(baseArgs({
            date: '2025-06-15',
            warehouse: [{ id: 7 }, { id: 9 }],
            owner: [{ id: 42 }],
        }));

        const { sql, params } = report.calls[0];
        assert.ok(sql.includes('w.warehouse = ANY('), 'phải lọc theo kho được chọn');
        assert.ok(sql.includes('l.owner = ANY('), 'phải lọc theo chủ hàng được chọn');
        // $1..$3 = status / mốc chặn / ngày chốt; phần còn lại là scope filter.
        assert.deepEqual(params.slice(3), [[42], [7, 9]]);

        // Số bán kỳ trước cũng phải bó theo đúng kho/chủ hàng đó.
        const saleQuery = report.calls[1];
        assert.ok(saleQuery.sql.includes('sw.warehouse = ANY('));
        assert.ok(saleQuery.sql.includes('si.owner = ANY('));
        assert.deepEqual(saleQuery.params.slice(2), [[42], [7, 9]]);
    });
});
