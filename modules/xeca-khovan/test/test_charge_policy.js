// Cách tính từ 01/12/2026 (SPEC-ycbs03-goi-B §2.7). Tiến trình đặt giờ quốc tế: kỳ vẫn theo giờ Việt Nam.
process.env.TZ = 'UTC';
const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const billing = require('../lib/billing');
const sm = require('../lib/state-machine');
const {compare, touchesClosed, SINCE} = require('../lib/charge-convert');
const {parseArgs, report} = require('../scripts/ycbs03-convert-charges');

/** Giao dịch giả: bảng giá 1.508 / 1.400; ghi lại câu INSERT. existsStockIn: yêu cầu đã có lượt nhập kho. */
function fakeClient({existsStockIn = false} = {}){
    const inserts = [];
    return {inserts, query: async (sql, p) => {
        if (sql.includes('FROM kv_tariff')) return {rowCount: 1, rows: [{price_per_kg: p[0] === 'btcom_xeca' ? 1508 : 1400}]};
        if (sql.startsWith('INSERT INTO kv_charge')){
            if (existsStockIn && /kind = 'stock_in'\)$/.test(sql.trim())) return {rowCount: 0};
            inserts.push({sql, p});
            return {rowCount: 1};
        }
        throw new Error('câu lệnh lạ: ' + sql);
    }};
}

// Yêu cầu chặng 1: 10 bao × 25 kg + 5 thùng × 2 kg.
const REQ = {id: 'r1', owner: 5, delivery_attempts: 0};
const HUB = {partner: 'Sao Nghệ'};
const LINES = [{id: 'l1', qty: 10, unit_weight: 25, weight: 250}, {id: 'l2', qty: 5, unit_weight: 2, weight: 10}];
const stockIn = (cpLines, at = new Date('2026-12-05T03:00:00Z'), client = fakeClient()) =>
    billing.recordCharge(client, 'stock_in', {req: REQ, lines: LINES, cpLines, hub: HUB, at, by: 'sn_ops'}).then(row => ({row, client}));

describe('Lượt phí chính ở bước 12 — nhập kho trung chuyển', () => {
    it('should make stock_in the charge of the b12 action (state machine)', () => {
        const def = sm.getAction(1, 'stock_in');
        assert.equal(def.step, 12);
        const lines = [{id: 'l1', product_code: 'A', qty: 10, lot: 'L', expired_date: '2027-01-01'}];
        const g = def.guard({leg: 1}, {lines: [{request_line: 'l1', qty: 10}]},
            {lines, ref_qty: new Map([['l1', 10]]), at: new Date('2026-12-05T03:00:00Z'), now: new Date('2026-12-05T03:00:00Z')}, {});
        assert.deepEqual(g.errors, []);
        assert.deepEqual(g.charge, {kind: 'stock_in'});
    });

    it('should charge the full stock-in: Σ qty × kg/unit, both relations on the same kg, prices at stock-in time', async () => {
        const {row, client} = await stockIn([{request_line: 'l1', qty: 10}, {request_line: 'l2', qty: 5}]);
        assert.equal(row.kind, 'stock_in');
        assert.equal(row.weight_kg, 260);
        assert.deepEqual([row.btcom_price, row.btcom_amount, row.partner_price, row.partner_amount], [1508, 392080, 1400, 364000]);
        assert.deepEqual([row.owner, row.partner, row.period, row.attempt_no], [5, 'Sao Nghệ', '2026-12', 1]);
        assert.equal(client.inserts.length, 1);
        assert.match(client.inserts[0].sql, /WHERE NOT EXISTS \(SELECT 1 FROM kv_charge WHERE request = \$2 AND kind = 'stock_in'\)/);
    });

    it('should charge only what was stocked in when a line is short', async () => {
        const {row} = await stockIn([{request_line: 'l1', qty: 8}, {request_line: 'l2', qty: 5}]);
        assert.equal(row.weight_kg, 210);
    });

    it('should not charge a line stocked at 0 (thiếu, hỏng, hết hạn)', async () => {
        const {row} = await stockIn([{request_line: 'l1', qty: 0}, {request_line: 'l2', qty: 5}]);
        assert.equal(row.weight_kg, 10);
    });

    it('should round to 0.1 kg', async () => {
        const lines = [{id: 'l1', qty: 3, unit_weight: 0.333}];
        const row = await billing.recordCharge(fakeClient(), 'stock_in', {req: REQ, lines, cpLines: [{request_line: 'l1', qty: 3}], hub: HUB,
            at: new Date('2026-12-05T03:00:00Z'), by: 'x'});
        assert.equal(row.weight_kg, 1);
    });

    it('should write nothing when every line is stocked at 0', async () => {
        const {row, client} = await stockIn([{request_line: 'l1', qty: 0}, {request_line: 'l2', qty: 0}]);
        assert.equal(row, null);
        assert.equal(client.inserts.length, 0);
    });

    it('should put a stock-in at 23:30 on the last day of the month (Vietnam time) in that month', async () => {
        const full = [{request_line: 'l1', qty: 10}, {request_line: 'l2', qty: 5}];
        assert.equal((await stockIn(full, new Date('2026-11-30T16:30:00Z'))).row.period, '2026-11');
        assert.equal((await stockIn(full, new Date('2026-11-30T17:00:00Z'))).row.period, '2026-12', '00:00 ngày 01/12 giờ Việt Nam');
    });

    it('should not write a second stock-in charge for the same request', async () => {
        const {row} = await stockIn([{request_line: 'l1', qty: 10}], new Date('2026-12-05T03:00:00Z'), fakeClient({existsStockIn: true}));
        assert.equal(row, null);
    });
});

describe('Bước 18 — giao thành công không tính, lượt phụ giữ nguyên', () => {
    const REQ2 = {id: 'r2', owner: 5, delivery_attempts: 0};
    const LINES2 = [{id: 'm1', qty: 20, unit_weight: 25, weight: 500}];
    const ctx = (over = {}) => Object.assign({req: REQ2, lines: LINES2, cpLines: [{request_line: 'm1', qty: 20}], hub: HUB,
        at: new Date('2026-12-05T03:00:00Z'), by: 'sn_drv'}, over);

    it('should keep the policy switches in one place: stock_in on, delivered off, redelivery and returned on', () => {
        assert.deepEqual(billing.CHARGEABLE, {stock_in: true, delivered: false, redelivery: true, returned: true});
        assert.ok(Object.isFrozen(billing.CHARGEABLE));
    });

    it('should not write any charge when b18 delivers successfully', async () => {
        const client = fakeClient();
        assert.equal(await billing.recordCharge(client, 'delivered', ctx()), null);
        assert.equal(client.inserts.length, 0);
    });

    it('should still charge the 2nd failed attempt as a redelivery (1st free) on the carried weight', async () => {
        assert.equal(await billing.recordCharge(fakeClient(), 'failed_attempt', ctx()), null, 'lần 1 không tính');
        const row = await billing.recordCharge(fakeClient(), 'failed_attempt', ctx({req: Object.assign({}, REQ2, {delivery_attempts: 1})}));
        assert.deepEqual([row.kind, row.attempt_no, row.weight_kg], ['redelivery', 2, 500]);
    });

    it('should still charge a return to warehouse on the carried weight', async () => {
        const row = await billing.recordCharge(fakeClient(), 'returned', ctx());
        assert.deepEqual([row.kind, row.weight_kg, row.partner_amount], ['returned', 500, 700000]);
    });
});

describe('Lệnh chuyển đổi — phần không cần cơ sở dữ liệu', () => {
    it('should run as dry-run unless --apply, and refuse unknown arguments', () => {
        assert.deepEqual(parseArgs([]), {apply: false, yes: false, by: 'ycbs03-convert'});
        assert.equal(parseArgs(['--apply']).apply, true);
        assert.throws(() => parseArgs(['--force']), /Tham số lạ/);
        assert.throws(() => parseArgs(['--by', 'a b']), /--by/);
    });

    it('should take stock-ins from 01/11/2026 00:00 Vietnam time (quyết định 03/12/2026), not from 17/11', () => {
        assert.equal(new Date(SINCE).getTime(), new Date('2026-11-01T00:00:00+07:00').getTime());
        assert.equal(billing.vnPeriod(new Date(SINCE)), '2026-11', 'mốc thuộc kỳ 11/2026');
        assert.equal(billing.vnPeriod(new Date(new Date(SINCE).getTime() - 1)), '2026-10', 'ngay trước mốc là kỳ 10/2026');
        const out = report({created: 0, voided: 0, skipped: [], before: [], after: [], stockIns: [{period: '2026-11', n: 10, kg: 11359.6}]}, false);
        assert.match(out, /từ 01\/11\/2026 00:00 giờ Việt Nam/);
        assert.match(out, /kỳ 2026-11: 10 lượt, 11\.359,6 kg/);
    });

    it('should treat a charge as closed when either of its two statements is closed', () => {
        const closed = new Set(['xeca_partner|Sao Nghệ|2026-10']);
        assert.equal(touchesClosed(closed, {owner: 5, partner: 'Sao Nghệ', period: '2026-10'}), true);
        assert.equal(touchesClosed(closed, {owner: 5, partner: 'Sao Nghệ', period: '2026-11'}), false);
        assert.equal(touchesClosed(new Set(['btcom_xeca|5|2026-10']), {owner: 5, partner: null, period: '2026-10'}), true);
    });

    it('should compare totals before and after per period / relation / party, zero when missing', () => {
        const rows = compare([{period: '2026-11', relation: 'xeca_partner', party: 'Sao Nghệ', n: 2, kg: 450, amount: 630000}],
            [{period: '2026-11', relation: 'xeca_partner', party: 'Sao Nghệ', n: 1, kg: 200, amount: 280000},
                {period: '2026-11', relation: 'btcom_xeca', party: '5', n: 1, kg: 200, amount: 301600}]);
        assert.deepEqual(rows.map(r => [r.relation, r.before.amount, r.after.amount]), [['btcom_xeca', 0, 301600], ['xeca_partner', 630000, 280000]]);
    });
});
