const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const WhCustomer = require('../models/wh.customer');

/** KH tạo mới thiếu `active` → true (ORM không áp default model) — nếu không KH biến mất khỏi dropdown (chọn vào tuyến…). */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
function make() {
    const db = { pool: {}, app: { logger, getContext: () => ({}) }, getModel: () => ({ columns: [], tableName: 'x' }) };
    const m = new WhCustomer(db);
    m.context = { user: { id: 1 } };
    const writes = [];
    m.first = async () => null;
    m._generate_code = async (a) => { a.code = 'KH-T'; };
    Object.getPrototypeOf(WhCustomer.prototype).write = async function (a) { writes.push(a); return Object.assign({ id: 9 }, a); };
    return { m, writes };
}
describe('wh.customer.write — mặc định active=true khi INSERT', () => {
    it('insert không gửi active / gửi null → true; gửi false → giữ false', async () => {
        const { m, writes } = make();
        await m.write({ name: 'A', contact_number: '09' });
        await m.write({ name: 'B', contact_number: '08', active: null });
        await m.write({ name: 'C', contact_number: '07', active: false });
        assert.deepEqual(writes.map((w) => w.active), [true, true, false]);
    });
    it('update (có id) KHÔNG tự bật active', async () => {
        const { m, writes } = make();
        await m.write({ id: 5, name: 'A' });
        assert.ok(!('active' in writes[0]));
    });
});
