const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const R = require('../../../scripts/xk/reset-prod-data');

describe('Script xoá dữ liệu thử production (SPEC-ycbs01 §14)', () => {
    it('should classify every kv_* table as data to delete or config to keep', () => {
        const dir = path.join(__dirname, '../models');
        const tables = fs.readdirSync(dir).filter(f => /^kv\..*\.js$/.test(f))
            .map(f => fs.readFileSync(path.join(dir, f), 'utf8').match(/super\('(kv_[a-z_]+)'/)[1]);
        const known = new Set(R.DATA_TABLES.concat(R.KEEP_TABLES));
        assert.deepEqual(tables.filter(t => !known.has(t)), [], 'bảng kv_* mới phải được xếp vào DATA_TABLES hoặc KEEP_TABLES');
        assert.deepEqual(R.DATA_TABLES.filter(t => R.KEEP_TABLES.includes(t)), []);
    });

    it('should keep hubs, tariffs, holidays, owner groups and devices', () => {
        for (const t of ['kv_hub', 'kv_hub_user', 'kv_tariff', 'kv_holiday', 'kv_owner', 'kv_device']) assert.ok(!R.DATA_TABLES.includes(t), t);
    });

    it('should require --db matching the connected database to apply', () => {
        assert.equal(R.checkApply(R.parseArgs([]), 'xeca_kv'), null, 'chạy thử không cần --db');
        assert.match(R.checkApply(R.parseArgs(['--apply']), 'xeca_kv'), /phải có --db/);
        assert.match(R.checkApply(R.parseArgs(['--apply', '--db', 'xeca_khovan_test']), 'xeca_kv'), /khác DB đang kết nối/);
        assert.equal(R.checkApply(R.parseArgs(['--apply', '--db', 'xeca_kv']), 'xeca_kv'), null);
    });

    it('should truncate existing data tables in one statement, reset codes only on request, then refresh the MV', () => {
        const existing = new Set(['kv_request', 'kv_request_line', 'kv_request_code_seq', 'kv_mv_charge_month']);
        assert.deepEqual(R.statements(existing, {resetCodes: false}), [
            'TRUNCATE kv_request_line, kv_request', 'REFRESH MATERIALIZED VIEW kv_mv_charge_month']);
        assert.deepEqual(R.statements(existing, {resetCodes: true}), [
            'TRUNCATE kv_request_line, kv_request', 'ALTER SEQUENCE kv_request_code_seq RESTART WITH 1',
            'REFRESH MATERIALIZED VIEW kv_mv_charge_month']);
    });
});
