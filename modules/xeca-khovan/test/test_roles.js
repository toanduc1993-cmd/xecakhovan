const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {ensureRoles, mergeGrants, convertLegacy, migrateLegacyGrants, DEFAULT_ROLES} = require('../lib/roles');
const auth = require('../auth');

/** Bảng role giả trong bộ nhớ. */
function fakePool(rows = []){
    const calls = [];
    return {rows, calls, query: async (sql, p) => {
        calls.push(sql.trim().split(/\s+/)[0]);
        if (sql.startsWith('SELECT id, name, granted FROM role WHERE')){
            // migrateLegacyGrants: role có một trong các id quyền cũ (tham số dạng %,id,%)
            const ids = p.map(x => x.slice(2, -2));
            return {rows: rows.filter(r => String(r.granted || '').split(',').some(g => ids.includes(g.trim())))};
        }
        if (sql.startsWith('SELECT')){
            const names = Array.isArray(p[0]) ? p[0] : [p[0]];
            return {rows: rows.filter(r => names.includes(r.name)).slice(0, 1)};
        }
        if (sql.startsWith('INSERT')) { rows.push({id: rows.length + 1, name: p[0], granted: p[1]}); return {rows: []}; }
        if (sql.startsWith('UPDATE role SET name')) { rows.find(r => r.id === p[0]).name = p[1]; return {rows: []}; }
        if (sql.startsWith('UPDATE')) { rows.find(r => r.id === p[0]).granted = p[1]; return {rows: []}; }
        return {rows: []};
    }};
}

describe('XECA default roles', () => {
    it('should define the default roles as bundles of step permissions (SPEC §8b.4, YCBS-01 §8.2)', () => {
        const byName = Object.fromEntries(DEFAULT_ROLES.map(r => [r.name, r.grants]));
        assert.deepEqual(Object.keys(byName), ['XECA - Vận hành XECA', 'XECA - Vận hành đối tác', 'XECA - Tài xế XECA',
            'XECA - Tài xế đối tác', 'XECA - Lilog BTCOM', 'XECA - Vận hành BTCOM', 'XECA - BTCOM xem', 'XECA - Đối soát',
            'XECA - Hỗ trợ', 'XECA - Đối tác xem', 'XECA - Quản trị']);
        assert.deepEqual(byName['XECA - Tài xế XECA'], ['kv_view', 'kv_driver', 'kv_b06_accept_hn', 'kv_b06_decline_hn',
            'kv_b07_pick_up', 'kv_b07_report_pickup_diff', 'kv_b08_request_handover', 'kv_b09_confirm_diff_report']);
        assert.deepEqual(byName['XECA - Tài xế đối tác'], ['kv_view', 'kv_driver', 'kv_b04_schedule', 'kv_b09_receive_handover',
            'kv_b10_start_transit', 'kv_b11_request_stock_in', 'kv_b17_receive_px', 'kv_b17_ship', 'kv_b18_deliver',
            'kv_b18_delivery_failed', 'kv_b19_complete']);
        assert.ok(!byName['XECA - Tài xế đối tác'].includes('kv_b09_refuse_handover'), 'từ chối tại bến: giai đoạn 2 (D02)');
        assert.deepEqual(byName['XECA - Lilog BTCOM'], ['kv_view', 'kv_b01_ingest']);
        assert.ok(byName['XECA - Vận hành XECA'].includes('kv_b05_assign_hn'));
        assert.ok(byName['XECA - Vận hành XECA'].includes('kv_b20_receive_copy3'));
        assert.ok(!byName['XECA - Vận hành XECA'].some(g => /kv_b(03|12|15|16|17)_/.test(g)), 'XECA không làm thay Sao Nghệ (D06)');
        assert.ok(byName['XECA - Vận hành đối tác'].includes('kv_b12_stock_in'));
        assert.ok(byName['XECA - Vận hành đối tác'].includes('kv_b17_print_px'));
        assert.ok(!byName['XECA - Vận hành đối tác'].includes('kv_view_all'), 'đối tác chỉ thấy kho của mình');
        assert.ok(!byName['XECA - Vận hành đối tác'].includes('kv_price_btcom'), 'đối tác không thấy giá BTCOM');
        assert.ok(!byName['XECA - BTCOM xem'].includes('kv_price_partner'), 'BTCOM không thấy giá Sao Nghệ');
        assert.ok(byName['XECA - Đối soát'].includes('kv_price_btcom') && byName['XECA - Đối soát'].includes('kv_price_partner'));
        for (const r of ['XECA - Quản trị', 'XECA - Hỗ trợ']){
            assert.ok(!byName[r].some(g => /^kv_b\d\d_/.test(g)), `${r} không có quyền bước`);
        }
        assert.equal(DEFAULT_ROLES.some(r => r.name === 'XECA - Tài xế'), false, 'role cũ không tạo nữa');
    });

    it('should strip step permissions from Quản trị on start (it used to hold every permission)', async () => {
        const all = Object.values(auth).map(p => p.id).join(',');
        const pool = fakePool([{id: 1, name: 'XECA - Quản trị', granted: all}]);
        await ensureRoles(pool);
        assert.ok(!pool.rows[0].granted.split(',').some(g => /^kv_b\d\d_/.test(g)));
        assert.ok(pool.rows[0].granted.split(',').includes('kv_tariff_manage'));
    });

    it('should convert the old b17 "mark printed" permission to "print PX"', () => {
        assert.equal(convertLegacy('kv_view,kv_b17_mark_printed'), 'kv_view,kv_b17_print_px');
    });

    it('should create missing roles, then be a no-op on the next start', async () => {
        const pool = fakePool();
        assert.deepEqual((await ensureRoles(pool)).map(r => r.status), DEFAULT_ROLES.map(() => 'create'));
        pool.calls.length = 0;
        assert.deepEqual((await ensureRoles(pool)).map(r => r.status), DEFAULT_ROLES.map(() => 'exists'));
        assert.ok(!pool.calls.includes('INSERT') && !pool.calls.includes('UPDATE'));
    });

    it('should only add missing grants and keep grants added by operators', async () => {
        const pool = fakePool([{id: 7, name: 'XECA - Tài xế XECA', granted: 'kv_driver,tp_view'}]);
        const r = await ensureRoles(pool);
        assert.equal(r.find(x => x.name === 'XECA - Tài xế XECA').status, 'update');
        assert.equal(pool.rows[0].granted, 'kv_driver,tp_view,kv_view,kv_b06_accept_hn,kv_b06_decline_hn,kv_b07_pick_up,'
            + 'kv_b07_report_pickup_diff,kv_b08_request_handover,kv_b09_confirm_diff_report');
    });

    // ADR XK-0006: role "Tài xế Sao Nghệ" -> "Tài xế đối tác" — đổi tên tại chỗ, người đang gán giữ quyền.
    it('should rename the old partner driver role in place instead of creating a new one', async () => {
        const pool = fakePool([{id: 7, name: 'XECA - Tài xế Sao Nghệ', granted: 'kv_view,kv_driver,kv_b09_receive_handover'}]);
        const out = await ensureRoles(pool);
        assert.equal(out.find(r => r.name === 'XECA - Tài xế đối tác').status, 'rename');
        assert.equal(pool.rows.find(r => r.id === 7).name, 'XECA - Tài xế đối tác');
        assert.equal(pool.rows.filter(r => /Tài xế (đối tác|Sao Nghệ)/.test(r.name)).length, 1, 'không tạo role trùng');
    });

    it('should merge CSV grants without duplicates', () => {
        assert.equal(mergeGrants('a, b', ['b', 'c']), 'a,b,c');
        assert.equal(mergeGrants(null, ['x']), 'x');
    });
});

describe('XECA chuyển quyền cũ sang quyền theo bước (SPEC §8b.5)', () => {
    it('should replace legacy group permissions by the matching step permissions and drop old ids', () => {
        const out = convertLegacy('kv_view,kv_driver,kv_driver_3pl,tp_view').split(',');
        assert.ok(out.includes('kv_b09_receive_handover') && out.includes('kv_b17_ship') && out.includes('tp_view'));
        assert.ok(!out.includes('kv_driver_3pl'));
        assert.deepEqual(convertLegacy('kv_integration'), 'kv_b01_ingest');
    });

    it('should keep kv_manage and expand it only once — operators may later remove step permissions', () => {
        const once = convertLegacy('kv_manage');
        assert.ok(once.startsWith('kv_manage,') && once.includes('kv_b05_assign_hn') && once.includes('kv_b12_stock_in'));
        assert.equal(convertLegacy(once), once);
        const trimmed = once.split(',').filter(g => g !== 'kv_b20_archive').join(',');
        assert.equal(convertLegacy(trimmed), trimmed, 'không thêm lại quyền vận hành đã bớt');
    });

    it('should migrate every role holding legacy ids, then be a no-op', async () => {
        const pool = fakePool([
            {id: 1, name: 'XECA - Vận hành Sao Nghệ (tự tạo)', granted: 'kv_view,kv_ops_3pl'},
            {id: 2, name: 'Kế toán', granted: 'acc_view'},
        ]);
        const changed = await migrateLegacyGrants(pool);
        assert.deepEqual(changed.map(c => c.name), ['XECA - Vận hành Sao Nghệ (tự tạo)']);
        assert.ok(pool.rows[0].granted.includes('kv_b03_confirm') && !pool.rows[0].granted.includes('kv_ops_3pl'));
        assert.equal(pool.rows[1].granted, 'acc_view');
        assert.deepEqual(await migrateLegacyGrants(pool), []);
    });
});
