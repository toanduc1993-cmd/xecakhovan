const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { Model } = require('../../../core/db/models/base');

/** Gom console.log lại để kiểm nội dung in ra. */
async function capture(fn) {
    const lines = [];
    const original = console.log;
    console.log = (...a) => lines.push(a.join(' '));
    try { await fn(); } finally { console.log = original; }
    return lines;
}

function stub(dryrun, { table_exists = true } = {}) {
    const m = Object.create(Model.prototype);
    m.name = 'sale.liability';
    m.tableName = 'sale_liability';
    m.db = { dryrun };
    m.queries = [];
    m.pool = {
        query: async (q) => {
            m.queries.push(typeof q === 'string' ? q : q.text);
            return { rows: [{ is_new: !table_exists }] };
        }
    };
    return m;
}

describe('db --sync --dryrun · nội dung in ra', () => {
    it('should print the model name and the change, not the raw ALTER TABLE', async () => {
        const m = stub(true);
        const lines = await capture(() => m._print_dryrun('ALTER TABLE sale_liability ADD COLUMN a integer;\n'));
        assert.deepEqual(lines, ['sale.liability ADD COLUMN a integer']);
        assert.deepEqual(m.queries, [], 'không câu nào chạm DB');
    });

    it('should print one line per change', async () => {
        const m = stub(true);
        const lines = await capture(() => m._print_dryrun(
            'ALTER TABLE sale_liability ADD COLUMN a integer;\nALTER TABLE sale_liability ADD COLUMN b integer;\n'));
        assert.equal(lines.length, 2);
    });

    it('should mark statements that destroy data and count them', async () => {
        const m = stub(true);
        const lines = await capture(() => m._print_dryrun(
            'ALTER TABLE sale_liability DROP COLUMN notes;\nALTER TABLE sale_liability ADD COLUMN a integer;\n'));
        assert.match(lines[0], /^sale\.liability DROP COLUMN notes\s+!! MẤT DỮ LIỆU$/);
        assert.ok(!lines[1].includes('MẤT DỮ LIỆU'));
        assert.equal(m.db.dryrun_loss, 1);
    });

    it('should count data loss across models so the CLI can exit non-zero', async () => {
        const m = stub(true);
        await capture(() => {
            m._print_dryrun('ALTER TABLE t DROP COLUMN a;');
            m._print_dryrun('DROP TABLE t;');
            m._print_dryrun('TRUNCATE t;');
            m._print_dryrun('DELETE FROM t;');
        });
        assert.equal(m.db.dryrun_loss, 4);
    });

    it('should not mistake a column named like a keyword for a destructive change', async () => {
        const m = stub(true);
        await capture(() => m._print_dryrun('ALTER TABLE t ADD COLUMN drop_table_at timestamptz;'));
        assert.equal(m.db.dryrun_loss, undefined, 'chỉ khớp khi lệnh BẮT ĐẦU bằng từ khoá xoá');
    });
});

describe('db --sync --dryrun · bảng chưa tồn tại', () => {
    it('should report a brand new table as one CREATE TABLE line', async () => {
        const m = stub(true, { table_exists: false });
        m.fields = { id: { pk: true, datatype: 'serial' } };
        m.columns = ['id'];
        const lines = await capture(() => m._create_table());
        assert.deepEqual(lines, ['sale.liability CREATE TABLE sale_liability']);
        assert.equal(m._dryrun_new_table, true);
    });

    it('should stay silent for a table that already exists', async () => {
        const m = stub(true, { table_exists: true });
        m.fields = { id: { pk: true, datatype: 'serial' } };
        m.columns = ['id'];
        const lines = await capture(() => m._create_table());
        assert.deepEqual(lines, [], 'CREATE TABLE IF NOT EXISTS là no-op, không phải thay đổi');
        assert.equal(m._dryrun_new_table, false);
    });

    it('should create the table for real when dryrun is off', async () => {
        const m = stub(false);
        m.fields = { id: { pk: true, datatype: 'serial' } };
        m.columns = ['id'];
        await m._create_table();
        assert.equal(m.queries.length, 1);
        assert.match(m.queries[0], /^CREATE TABLE IF NOT EXISTS sale_liability/);
    });
});

describe('db.dryrun_skip · model tự viết sync()', () => {
    const Db = require('../../../core/db');
    const skip = (dryrun, model) => Db.prototype.dryrun_skip.call({ dryrun }, model);
    const view = { tableName: 'vw_acc_liabilities', sync: async () => {} };

    it('should skip a model that overrides sync, because it would write for real', () => {
        // sync() của view/MV gọi thẳng pool.query -> không đi qua nhánh dryrun của base.
        assert.equal(skip(true, view), true);
    });

    it('should skip silently — view/MV không đổi bảng cột nên không cần báo', async () => {
        const lines = await capture(() => { skip(true, view); });
        assert.deepEqual(lines, []);
    });

    it('should not skip a model using the base sync', () => {
        assert.equal(skip(true, { tableName: 't', sync: Model.prototype.sync }), false);
    });

    it('should never skip when dryrun is off', () => {
        assert.equal(skip(false, view), false);
    });
});
