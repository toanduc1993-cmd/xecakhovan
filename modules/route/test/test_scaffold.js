const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const auth = require('../auth');
const root = require('../');

describe('E-BE-1 · module route scaffold', () => {
    it('manifest có đúng id/prefix/name/startpage', () => {
        assert.equal(root.id, 'route');
        assert.equal(root.prefix, '/admin/route');
        assert.equal(root.name, 'Quản lý đi tuyến');
        assert.equal(root.startpage, 'rt-route');
    });

    it('models là mảng (E-BE-2 sẽ điền)', () => {
        assert.ok(Array.isArray(root.models));
    });

    it('router là Express middleware function', () => {
        assert.equal(typeof root.router, 'function');
    });

    it('permissions chính là module auth', () => {
        assert.equal(root.permissions, auth);
    });
});

describe('E-BE-1 · phân quyền rt_*', () => {
    it('khai báo đủ 5 quyền', () => {
        assert.deepEqual(
            Object.keys(auth).sort(),
            ['APPROVE', 'MANAGE', 'MONITOR', 'MOBILE', 'VIEW'].sort()
        );
    });

    it('mọi id quyền prefix bằng rt_ và là duy nhất', () => {
        const ids = Object.values(auth).map((perm) => perm.id);
        for (const id of ids) {
            assert.match(id, /^rt_/, `quyền ${id} phải prefix rt_`);
        }
        assert.equal(new Set(ids).size, ids.length, 'id quyền phải duy nhất');
    });

    it('mọi quyền có text hiển thị', () => {
        for (const perm of Object.values(auth)) {
            assert.equal(typeof perm.text, 'string');
            assert.ok(perm.text.length > 0);
        }
    });
});
