const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {ensureRoles, mergeGrants, convertLegacy, migrateLegacyGrants, syncRoles, DEFAULT_ROLES, LEAKED_GRANTS,
    MANAGE_MIGRATED} = require('../lib/roles');
const auth = require('../auth');

/**
 * Bảng role giả trong bộ nhớ, kèm res_setting (settings) và giao dịch: BEGIN chụp lại, ROLLBACK trả về bản chụp.
 * failOn: câu SQL khớp thì ném lỗi (thử hoàn lại giao dịch).
 */
function fakePool(rows = [], {settings = {}, failOn = null} = {}){
    const calls = [];
    let snap = null;
    const pool = {rows, calls, settings, released: 0, query: async (sql, p) => {
        calls.push(sql.trim().split(/\s+/)[0]);
        if (failOn && failOn.test(sql)) throw new Error('lỗi giả lập: ' + sql.trim().split(/\s+/).slice(0, 3).join(' '));
        if (sql === 'BEGIN') { snap = {rows: rows.map(r => ({...r})), settings: {...settings}}; return {rows: []}; }
        if (sql === 'COMMIT') { snap = null; return {rows: []}; }
        if (sql === 'ROLLBACK') {
            rows.splice(0, rows.length, ...snap.rows);
            for (const k of Object.keys(settings)) delete settings[k];
            Object.assign(settings, snap.settings);
            snap = null;
            return {rows: []};
        }
        if (sql.includes('pg_advisory_xact_lock')) return {rows: [{}]};
        if (sql.startsWith('SELECT 1 FROM res_setting')) return {rows: p[0] in settings ? [{'?column?': 1}] : []};
        if (sql.startsWith('INSERT INTO res_setting')) { if (!(p[0] in settings)) settings[p[0]] = p[3]; return {rows: []}; }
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
    pool.connect = async () => ({query: pool.query, release: () => { pool.released += 1; }});
    return pool;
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

// Lỗi phân quyền có sẵn (sửa trong đợt 1): kv_manage bị coi là "quyền cũ chưa chuyển" ở mọi lần khởi động với role
// không có quyền bước — đúng thiết kế của Quản trị / Hỗ trợ (D06) — nên hai role này bị thêm quyền thừa.
describe('XECA khởi động: quyền role mặc định giữ đúng thiết kế', () => {
    const design = () => DEFAULT_ROLES.map((r, i) => ({id: i + 1, name: r.name, granted: r.grants.join(',')}));
    // Đúng lời gọi của index.js install().
    const startup = pool => syncRoles(pool);
    const grantsOf = (pool, name) => pool.rows.find(x => x.name === name).granted.split(',');
    const STEP = /^kv_b\d\d_/;
    const FORBIDDEN = ['kv_statement_partner', 'kv_statement_btcom', 'kv_billing'];
    // Trạng thái thật trên bản thử trước khi sửa (đọc ngày 01/12/2026).
    const leakedState = () => design().map(r => r.name === 'XECA - Hỗ trợ'
        ? {...r, granted: 'kv_view,kv_view_all,kv_manage,kv_support,kv_price_partner,kv_statement_partner'}
        : r.name === 'XECA - Quản trị' ? {...r, granted: r.granted + ',kv_statement_partner'} : r);

    it('should keep every default role exactly as designed across two starts (tái hiện lỗi)', async () => {
        const pool = fakePool(design());
        for (const lan of [1, 2]){
            pool.calls.length = 0;
            await startup(pool);
            assert.ok(!pool.calls.includes('UPDATE'), `lần khởi động ${lan}: không ghi lại role nào (updated_at giữ nguyên)`);
            for (const r of DEFAULT_ROLES){
                const got = grantsOf(pool, r.name);
                const extra = got.filter(g => !r.grants.includes(g));
                assert.deepEqual(extra, [], `lần khởi động ${lan}: ${r.name} thừa ${extra.join(',')}`);
                assert.deepEqual(got, r.grants, `lần khởi động ${lan}: ${r.name}`);
            }
        }
    });

    it('should leave Quản trị and Hỗ trợ without step, statement or billing permissions after start', async () => {
        for (const start of [design(), leakedState()]){
            const pool = fakePool(start);
            await startup(pool);
            await startup(pool);
            for (const name of ['XECA - Quản trị', 'XECA - Hỗ trợ']){
                const got = grantsOf(pool, name);
                assert.deepEqual(got.filter(g => STEP.test(g)), [], `${name} không có quyền bước`);
                assert.deepEqual(got.filter(g => FORBIDDEN.includes(g)), [], `${name} không có quyền bảng kê / đối soát`);
            }
            assert.ok(!grantsOf(pool, 'XECA - Hỗ trợ').includes('kv_price_partner'), 'Hỗ trợ không xem giá đối tác');
            assert.ok(grantsOf(pool, 'XECA - Quản trị').includes('kv_price_partner'), 'Quản trị vẫn xem giá đối tác (thiết kế)');
        }
    });

    it('should never expand kv_manage for Quản trị / Hỗ trợ, also via demo.js (migrate + ensure without the mark)', async () => {
        const pool = fakePool(design());
        assert.deepEqual(await migrateLegacyGrants(pool), []);
        await ensureRoles(pool);
        for (const r of DEFAULT_ROLES) assert.deepEqual(grantsOf(pool, r.name), r.grants, r.name);
    });

    it('should drop the three leaked permissions exactly once, with a log entry, then keep operator additions', async () => {
        const pool = fakePool(leakedState());
        const first = await startup(pool);
        assert.equal(first.first, true);
        assert.deepEqual(first.cleaned, [
            {name: 'XECA - Quản trị', dropped: ['kv_statement_partner']},
            {name: 'XECA - Hỗ trợ', dropped: ['kv_price_partner', 'kv_statement_partner']},
        ]);
        assert.deepEqual(Object.keys(pool.settings), [MANAGE_MIGRATED]);
        // Sau đó người vận hành cố ý cấp lại cho Hỗ trợ quyền xem giá đối tác: lần khởi động sau không gỡ.
        const h = pool.rows.find(x => x.name === 'XECA - Hỗ trợ');
        h.granted += ',kv_price_partner';
        const second = await startup(pool);
        assert.equal(second.first, false);
        assert.deepEqual(second.cleaned, []);
        assert.ok(grantsOf(pool, 'XECA - Hỗ trợ').includes('kv_price_partner'));
        assert.deepEqual(LEAKED_GRANTS, {'XECA - Quản trị': ['kv_statement_partner'], 'XECA - Hỗ trợ': ['kv_price_partner', 'kv_statement_partner']});
    });

    it('should not add step permissions to a custom kv_manage-only role once the database is marked', async () => {
        const pool = fakePool([...design(), {id: 99, name: 'Quản trị cấu hình kho (tự tạo)', granted: 'kv_view,kv_manage'}],
            {settings: {[MANAGE_MIGRATED]: '2026-12-01T00:00:00Z'}});
        const out = await startup(pool);
        assert.deepEqual(out.migrated, []);
        assert.deepEqual(grantsOf(pool, 'Quản trị cấu hình kho (tự tạo)'), ['kv_view', 'kv_manage']);
    });

    it('should still convert kv_manage once on a database that never migrated (pre ADR XK-0009), then never again', async () => {
        const pool = fakePool([{id: 99, name: 'Vận hành cũ (tự tạo)', granted: 'kv_view,kv_manage'}]);
        await startup(pool);
        const once = grantsOf(pool, 'Vận hành cũ (tự tạo)');
        assert.ok(once.includes('kv_b05_assign_hn') && once.includes('kv_b12_stock_in'));
        // Người vận hành bớt hết quyền bước: lần khởi động sau không thêm lại.
        pool.rows.find(x => x.id === 99).granted = 'kv_view,kv_manage';
        await startup(pool);
        assert.deepEqual(grantsOf(pool, 'Vận hành cũ (tự tạo)'), ['kv_view', 'kv_manage']);
    });

    it('should still convert real legacy ids (kv_ops_3pl) after the database is marked', async () => {
        const pool = fakePool([{id: 99, name: 'Vận hành Sao Nghệ (tự tạo)', granted: 'kv_view,kv_ops_3pl'}],
            {settings: {[MANAGE_MIGRATED]: '2026-12-01T00:00:00Z'}});
        const out = await startup(pool);
        assert.deepEqual(out.migrated.map(m => m.name), ['Vận hành Sao Nghệ (tự tạo)']);
        const got = grantsOf(pool, 'Vận hành Sao Nghệ (tự tạo)');
        assert.ok(got.includes('kv_b03_confirm') && !got.includes('kv_ops_3pl'));
    });

    it('should run in one transaction under an advisory lock: a failure rolls back migration and the mark', async () => {
        const before = [...leakedState(), {id: 99, name: 'Vận hành cũ (tự tạo)', granted: 'kv_view,kv_ops_xeca'}];
        // ensureRoles tạo role còn thiếu -> INSERT INTO role lỗi giữa chừng.
        const pool = fakePool(before.filter(r => r.name !== 'XECA - Đối tác xem').map(r => ({...r})), {failOn: /^INSERT INTO role/});
        const snapshot = JSON.stringify(pool.rows);
        await assert.rejects(startup(pool), /lỗi giả lập/);
        assert.equal(JSON.stringify(pool.rows), snapshot, 'chuyển quyền cũ đã hoàn lại');
        assert.deepEqual(pool.settings, {}, 'chưa ghi dấu đã chuyển');
        assert.equal(pool.released, 1);
        assert.deepEqual(pool.calls.slice(0, 2), ['BEGIN', 'SELECT']);
        assert.ok(pool.calls.includes('ROLLBACK') && !pool.calls.includes('COMMIT'));
        // Lần chạy lại thành công làm đủ.
        const ok = fakePool(before.map(r => ({...r})));
        await startup(ok);
        assert.ok(ok.calls.includes('COMMIT'));
        assert.ok(!grantsOf(ok, 'Vận hành cũ (tự tạo)').includes('kv_ops_xeca'));
    });
});
