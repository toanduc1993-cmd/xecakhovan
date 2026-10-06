const {describe, it} = require('node:test');
const assert = require('node:assert/strict');
const {ensureRoles, mergeGrants, DEFAULT_ROLES} = require('../lib/roles');

/** Bảng role giả trong bộ nhớ. */
function fakePool(rows = []){
    const calls = [];
    return {rows, calls, query: async (sql, p) => {
        calls.push(sql.trim().split(/\s+/)[0]);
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
    it('should define separate XECA / partner driver roles and the Lilog BTCOM role with least privilege', () => {
        const byName = Object.fromEntries(DEFAULT_ROLES.map(r => [r.name, r.grants]));
        assert.deepEqual(byName['XECA - Tài xế XECA'], ['kv_view', 'kv_driver', 'kv_driver_xeca']);
        assert.deepEqual(byName['XECA - Tài xế đối tác'], ['kv_view', 'kv_driver', 'kv_driver_3pl']);
        assert.deepEqual(byName['XECA - Lilog BTCOM'], ['kv_integration', 'kv_view']);
        assert.equal(DEFAULT_ROLES.some(r => r.name === 'XECA - Tài xế'), false, 'role cũ không tạo nữa');
    });

    it('should create missing roles, then be a no-op on the next start', async () => {
        const pool = fakePool();
        assert.deepEqual((await ensureRoles(pool)).map(r => r.status), ['create', 'create', 'create']);
        pool.calls.length = 0;
        assert.deepEqual((await ensureRoles(pool)).map(r => r.status), ['exists', 'exists', 'exists']);
        assert.ok(!pool.calls.includes('INSERT') && !pool.calls.includes('UPDATE'));
    });

    it('should only add missing grants and keep grants added by operators', async () => {
        const pool = fakePool([{id: 7, name: 'XECA - Tài xế XECA', granted: 'kv_driver,tp_view'}]);
        const r = await ensureRoles(pool);
        assert.equal(r[0].status, 'update');
        assert.equal(pool.rows[0].granted, 'kv_driver,tp_view,kv_view,kv_driver_xeca');
    });

    // ADR XK-0006: role "Tài xế Sao Nghệ" -> "Tài xế đối tác" — đổi tên tại chỗ, người đang gán giữ quyền.
    it('should rename the old partner driver role in place instead of creating a new one', async () => {
        const pool = fakePool([{id: 7, name: 'XECA - Tài xế Sao Nghệ', granted: 'kv_view,kv_driver,kv_driver_3pl'}]);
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
