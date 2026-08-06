const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { Model } = require('../../../core/db/models/base');

/** Gom console.log lại để kiểm nội dung in ra. */
function capture(fn) {
    const lines = [];
    const original = console.log;
    console.log = (...a) => lines.push(a.join(' '));
    try { fn(); } finally { console.log = original; }
    return lines;
}

function stub(dryrun) {
    const m = Object.create(Model.prototype);
    m.tableName = 'sale_liability';
    m.db = { dryrun };
    m.queries = [];
    m.pool = { query: async (sql) => { m.queries.push(sql); return { rows: [] }; } };
    return m;
}

describe('db --sync --dryrun', () => {
    it('should print each statement instead of running it', async () => {
        const m = stub(true);
        const lines = capture(() => m._print_dryrun(
            'ALTER TABLE sale_liability ADD COLUMN a integer;\nALTER TABLE sale_liability ADD COLUMN b integer;\n'));
        assert.equal(lines.length, 2);
        assert.deepEqual(m.queries, [], 'không câu nào chạm DB');
    });

    it('should mark statements that destroy data and count them', () => {
        const m = stub(true);
        const lines = capture(() => m._print_dryrun(
            'ALTER TABLE sale_liability DROP COLUMN notes;\nALTER TABLE sale_liability ADD COLUMN a integer;\n'));
        assert.match(lines[0], /^!! MẤT DỮ LIỆU .*DROP COLUMN notes/);
        assert.match(lines[1], /^\s+\[sale_liability\] ALTER TABLE/);
        assert.ok(!lines[1].includes('MẤT DỮ LIỆU'));
        assert.equal(m.db.dryrun_loss, 1);
    });

    it('should count data loss across models so the CLI can exit non-zero', () => {
        const m = stub(true);
        capture(() => {
            m._print_dryrun('ALTER TABLE t DROP COLUMN a;');
            m._print_dryrun('DROP TABLE t;');
            m._print_dryrun('TRUNCATE t;');
            m._print_dryrun('DELETE FROM t;');
        });
        assert.equal(m.db.dryrun_loss, 4);
    });

    it('should not touch the database when creating a table in dry-run', async () => {
        const m = stub(true);
        m.fields = { id: { pk: true, datatype: 'serial' } };
        m.columns = ['id'];
        await capture(() => m._create_table());
        assert.deepEqual(m.queries, []);
    });

    it('should run normally when dryrun is off', async () => {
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

    it('should skip a model that overrides sync, because it would write for real', () => {
        // sync() của view/MV gọi thẳng pool.query -> không đi qua nhánh dryrun của base.
        const view = { tableName: 'vw_acc_liabilities', sync: async () => {} };
        let skipped;
        capture(() => { skipped = skip(true, view); });
        assert.equal(skipped, true);
    });

    it('should not skip a model using the base sync', () => {
        assert.equal(skip(true, { tableName: 't', sync: Model.prototype.sync }), false);
    });

    it('should never skip when dryrun is off', () => {
        assert.equal(skip(false, { tableName: 'v', sync: async () => {} }), false);
    });
});
