const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const merge_lib = require('../lib/customer-merge');

/**
 * Gộp khách hàng trùng — kiểm tra phần thuần (dựng plan, chuẩn hoá input, sinh SQL) và
 * phần thực thi với pool giả. Không đụng DB thật.
 */

// Ảnh chụp catalog thật (rút gọn) — dùng để khoá hành vi dựng plan.
const REFERENCES = [
    { table_name: 'dms_lilog_customer', column_name: 'id' },
    { table_name: 'lia_customer_payment', column_name: 'customer' },
    { table_name: 'loyalty_member', column_name: 'customer' },
    { table_name: 'rt_customer_ext', column_name: 'customer' },
    { table_name: 'sale_customer_group_member', column_name: 'customer' },
    { table_name: 'sale_order', column_name: 'customer' },
];
const UNIQUE_KEYS = [
    { table_name: 'dms_lilog_customer', columns: ['id'] },
    { table_name: 'lia_customer_payment', columns: ['id'] },
    { table_name: 'loyalty_member', columns: ['id'] },
    { table_name: 'loyalty_member', columns: ['owner', 'customer'] },
    { table_name: 'rt_customer_ext', columns: ['id'] },
    { table_name: 'rt_customer_ext', columns: ['customer'] },
    { table_name: 'sale_customer_group_member', columns: ['customer', 'customer_group'] },
    { table_name: 'sale_order', columns: ['id'] },
    { table_name: 'sale_order', columns: ['code'] },
];
const DEPENDENTS = ['loyalty_member', 'sale_order'];

function find(plan, table) {
    return plan.find(p => p.table === table);
}

describe('customer-merge build_plan', () => {
    it('should cover every FK from the catalog, not a hardcoded list', () => {
        const plan = merge_lib.build_plan(REFERENCES, UNIQUE_KEYS, DEPENDENTS);
        assert.deepEqual(plan.map(p => p.table), REFERENCES.map(r => r.table_name));
    });

    it('should mark no conflict key when the unique keys do not contain the FK column', () => {
        const plan = merge_lib.build_plan(REFERENCES, UNIQUE_KEYS, DEPENDENTS);
        // sale_order UNIQUE là (id) và (code) — remap customer không bao giờ đụng khoá.
        assert.deepEqual(find(plan, 'sale_order').conflict_keys, []);
        assert.deepEqual(find(plan, 'lia_customer_payment').conflict_keys, []);
    });

    it('should derive the remaining key columns when a unique key contains the FK column', () => {
        const plan = merge_lib.build_plan(REFERENCES, UNIQUE_KEYS, DEPENDENTS);
        assert.deepEqual(find(plan, 'sale_customer_group_member').conflict_keys, [['customer_group']]);
        // UNIQUE chỉ gồm chính cột FK → 1:1, phần còn lại của khoá rỗng.
        assert.deepEqual(find(plan, 'rt_customer_ext').conflict_keys, [[]]);
        assert.deepEqual(find(plan, 'dms_lilog_customer').conflict_keys, [[]]);
    });

    it('should flag a table as dependent only when it can actually lose rows', () => {
        const plan = merge_lib.build_plan(REFERENCES, UNIQUE_KEYS, DEPENDENTS);
        // loyalty_member vừa có khoá trùng vừa bị bảng khác trỏ vào → phải chặn.
        assert.equal(find(plan, 'loyalty_member').has_dependents, true);
        // sale_order bị trỏ vào nhưng không bao giờ bị xoá dòng → không phải blocker.
        assert.equal(find(plan, 'sale_order').has_dependents, false);
    });
});

describe('customer-merge normalize_pairs', () => {
    it('should keep valid pairs and report the line number', () => {
        const rs = merge_lib.normalize_pairs([{ from: '10', to: 20 }, { from: 11, to: '20' }]);
        assert.deepEqual(rs.pairs, [{ line: 1, from: 10, to: 20 }, { line: 2, from: 11, to: 20 }]);
        assert.deepEqual(rs.errors, []);
    });

    it('should skip fully blank rows without an error', () => {
        const rs = merge_lib.normalize_pairs([{ from: '', to: '' }, { from: '1', to: '2' }, null]);
        assert.deepEqual(rs.pairs, [{ line: 2, from: 1, to: 2 }]);
        assert.deepEqual(rs.errors, []);
    });

    it('should reject non numeric ids', () => {
        const rs = merge_lib.normalize_pairs([{ from: 'KH001', to: '5' }]);
        assert.equal(rs.pairs.length, 0);
        assert.match(rs.errors[0].message, /ID khách hàng/);
    });

    it('should reject merging a customer into itself', () => {
        const rs = merge_lib.normalize_pairs([{ from: '7', to: '7' }]);
        assert.equal(rs.pairs.length, 0);
        assert.match(rs.errors[0].message, /chính nó/);
    });

    it('should reject the same source listed twice', () => {
        const rs = merge_lib.normalize_pairs([{ from: '7', to: '8' }, { from: '7', to: '9' }]);
        assert.deepEqual(rs.pairs, [{ line: 1, from: 7, to: 8 }]);
        assert.match(rs.errors[0].message, /đã khai ở dòng 1/);
    });

    it('should reject a chained merge (A to B, B to C) because the result depends on order', () => {
        const rs = merge_lib.normalize_pairs([{ from: '1', to: '2' }, { from: '2', to: '3' }]);
        assert.equal(rs.pairs.length, 0);
        assert.equal(rs.errors.length, 2);
    });

    it('should reject zero and negative ids', () => {
        const rs = merge_lib.normalize_pairs([{ from: '0', to: '5' }, { from: '-3', to: '5' }]);
        assert.equal(rs.pairs.length, 0);
        assert.equal(rs.errors.length, 2);
    });
});

describe('customer-merge parse_text', () => {
    it('should split on space, comma, semicolon and tab', () => {
        const rows = merge_lib.parse_text('1 2\n3,4\n5;6\n7\t8');
        assert.deepEqual(rows, [
            { from: '1', to: '2' }, { from: '3', to: '4' },
            { from: '5', to: '6' }, { from: '7', to: '8' },
        ]);
    });

    it('should drop the header line and comments', () => {
        const rows = merge_lib.parse_text('from to\n# ghi chu\n\n10 20');
        assert.deepEqual(rows, [{ from: '10', to: '20' }]);
    });
});

describe('customer-merge SQL builders', () => {
    it('should reject identifiers that are not plain catalog names', () => {
        assert.throws(() => merge_lib.quote_ident('sale_order; DROP TABLE x'), /không hợp lệ/);
        assert.equal(merge_lib.quote_ident('sale_order'), '"sale_order"');
    });

    it('should emit false as the conflict test when there is no unique key on the column', () => {
        const ref = { table: 'sale_order', column: 'customer', conflict_keys: [] };
        assert.equal(merge_lib.conflict_expression(ref), 'false');
    });

    it('should compare the remaining key columns with IS NOT DISTINCT FROM (NULL safe)', () => {
        const ref = { table: 'sale_customer_group_member', column: 'customer', conflict_keys: [['customer_group']] };
        const sql = merge_lib.conflict_expression(ref);
        assert.match(sql, /"customer_group" IS NOT DISTINCT FROM s\."customer_group"/);
        assert.match(sql, /d\."customer" = \$2/);
    });

    it('should delete source rows that collide before remapping', () => {
        const ref = { table: 'rt_customer_ext', column: 'customer', conflict_keys: [[]] };
        const sql = merge_lib.delete_conflicts_sql(ref, []);
        assert.match(sql, /DELETE FROM "rt_customer_ext" s/);
        assert.match(sql, /s\."customer" = \$1/);
        assert.match(sql, /d\."customer" = \$2/);
    });

    it('should remap from ($1) to ($2)', () => {
        const sql = merge_lib.remap_sql({ table: 'sale_order', column: 'customer' });
        assert.match(sql, /UPDATE "sale_order"\s+SET "customer" = \$2\s+WHERE "customer" = \$1/);
    });
});

// ─── Thực thi với pool giả ───

function fake_pool(options) {
    const opts = options || {};
    const queries = [];
    const customers = opts.customers || [];
    const counts = opts.counts || [];
    const client = {
        query: async (sql, params) => {
            queries.push({ sql, params, client: true });
            if (opts.client_error && opts.client_error(sql)) {
                throw new Error(opts.client_error(sql));
            }
            const rowCount = opts.row_counts ? (opts.row_counts(sql) || 0) : 0;
            return { rows: [], rowCount };
        },
        release: () => { client.released = true; },
        released: false,
    };
    const pool = {
        queries,
        client,
        connect: async () => client,
        query: async (sql, params) => {
            queries.push({ sql, params });
            if (sql.includes('pg_constraint') && sql.includes('con.contype = \'f\'') && sql.includes('array_length')) {
                return { rows: REFERENCES };
            }
            if (sql.includes('pg_index')) {
                return { rows: UNIQUE_KEYS };
            }
            if (sql.includes('SELECT DISTINCT tgt.relname')) {
                return { rows: DEPENDENTS.map(t => ({ table_name: t })) };
            }
            if (sql.includes('FROM "wh_customer" WHERE id = ANY')) {
                return { rows: customers };
            }
            return { rows: counts };
        },
    };
    return pool;
}

const ACTIVE = (id, extra) => Object.assign({
    id, code: 'KH' + id, name: 'KH ' + id, contact_number: '', tax_code: null,
    address_raw: null, active: true, merged_into: null,
}, extra);

describe('customer-merge preview', () => {
    it('should report per table impact without writing anything', async () => {
        const pool = fake_pool({
            customers: [ACTIVE(1), ACTIVE(2)],
            counts: [
                { table_name: 'sale_order', column_name: 'customer', remap: 3, removed: 0 },
                { table_name: 'sale_customer_group_member', column_name: 'customer', remap: 4, removed: 1 },
                { table_name: 'lia_customer_payment', column_name: 'customer', remap: 0, removed: 0 },
            ],
        });
        const rs = await merge_lib.preview(pool, [{ from: 1, to: 2 }]);
        assert.equal(rs.pairs.length, 1);
        const pair = rs.pairs[0];
        assert.deepEqual(pair.errors, []);
        // remap đã trừ phần bị xoá: 4 dòng nguồn, 1 trùng bị xoá, 3 dòng chuyển sang.
        assert.deepEqual(pair.tables, [
            { table: 'sale_order', column: 'customer', remap: 3, removed: 0, blocked: false },
            { table: 'sale_customer_group_member', column: 'customer', remap: 3, removed: 1, blocked: false },
        ]);
        assert.equal(pair.total_remap, 6);
        assert.equal(pair.total_removed, 1);
        assert.equal(pool.queries.some(q => /^\s*(UPDATE|DELETE|INSERT)/i.test(q.sql)), false);
    });

    it('should block the pair when dropping duplicates would cascade to child rows', async () => {
        const pool = fake_pool({
            customers: [ACTIVE(1), ACTIVE(2)],
            counts: [{ table_name: 'loyalty_member', column_name: 'customer', remap: 1, removed: 1 }],
        });
        const rs = await merge_lib.preview(pool, [{ from: 1, to: 2 }]);
        assert.equal(rs.pairs[0].tables[0].blocked, true);
        assert.match(rs.pairs[0].errors[0], /loyalty_member/);
    });

    it('should reject a target that was already merged away', async () => {
        const pool = fake_pool({ customers: [ACTIVE(1), ACTIVE(2, { merged_into: 9 })] });
        const rs = await merge_lib.preview(pool, [{ from: 1, to: 2 }]);
        assert.match(rs.pairs[0].errors[0], /đã được gộp vào KH #9/);
    });

    it('should reject an inactive target', async () => {
        const pool = fake_pool({ customers: [ACTIVE(1), ACTIVE(2, { active: false })] });
        const rs = await merge_lib.preview(pool, [{ from: 1, to: 2 }]);
        assert.match(rs.pairs[0].errors[0], /ngừng hoạt động/);
    });

    it('should reject a missing source customer', async () => {
        const pool = fake_pool({ customers: [ACTIVE(2)] });
        const rs = await merge_lib.preview(pool, [{ from: 1, to: 2 }]);
        assert.match(rs.pairs[0].errors[0], /Không tìm thấy KH nguồn #1/);
    });

    it('should refuse a batch larger than the cap', async () => {
        const rows = [];
        for (let i = 1; i <= merge_lib.MAX_PAIRS + 1; i++) rows.push({ from: i, to: 999999 });
        await assert.rejects(() => merge_lib.preview(fake_pool(), rows), /Tối đa/);
    });
});

describe('customer-merge merge', () => {
    it('should remap every referencing table then deactivate the source', async () => {
        const pool = fake_pool({
            customers: [ACTIVE(1), ACTIVE(2)],
            row_counts: (sql) => (sql.includes('UPDATE "sale_order"') ? 3 : 0),
        });
        const rs = await merge_lib.merge(pool, [{ from: 1, to: 2 }], { username: 'tester' });
        assert.equal(rs.failed.length, 0);
        assert.equal(rs.success.length, 1);

        const client_sql = pool.queries.filter(q => q.client).map(q => q.sql);
        assert.equal(client_sql[0], 'BEGIN');
        assert.equal(client_sql[client_sql.length - 1], 'COMMIT');
        // Mọi bảng trong plan đều được remap, không chỉ vài bảng hardcode.
        for (const ref of REFERENCES) {
            assert.equal(
                client_sql.some(s => s.includes(`UPDATE "${ref.table_name}"`)), true,
                `thiếu remap cho ${ref.table_name}`
            );
        }
        const deactivate = client_sql.find(s => s.includes('UPDATE "wh_customer"'));
        assert.match(deactivate, /active = false/);
        assert.match(deactivate, /merged_into/);
        assert.equal(rs.success[0].total_remap, 3);
    });

    it('should record who merged and into which customer', async () => {
        const pool = fake_pool({ customers: [ACTIVE(1), ACTIVE(2)] });
        await merge_lib.merge(pool, [{ from: 1, to: 2 }], { username: 'tester' });
        const q = pool.queries.filter(q => q.client).find(q => q.sql.includes('UPDATE "wh_customer"'));
        assert.deepEqual(q.params, [1, 2, 'tester']);
    });

    it('should roll back and report the pair when a statement fails', async () => {
        const pool = fake_pool({
            customers: [ACTIVE(1), ACTIVE(2)],
            client_error: (sql) => (sql.includes('UPDATE "sale_order"') ? 'FK violation' : null),
        });
        const rs = await merge_lib.merge(pool, [{ from: 1, to: 2 }], {});
        assert.equal(rs.success.length, 0);
        assert.equal(rs.failed[0].message, 'FK violation');
        const client_sql = pool.queries.filter(q => q.client).map(q => q.sql);
        assert.equal(client_sql.includes('ROLLBACK'), true);
        assert.equal(client_sql.includes('COMMIT'), false);
        assert.equal(pool.client.released, true);
    });

    it('should abort the pair instead of cascading when a blocked table loses rows', async () => {
        const pool = fake_pool({
            customers: [ACTIVE(1), ACTIVE(2)],
            row_counts: (sql) => (sql.includes('DELETE FROM "loyalty_member"') ? 1 : 0),
        });
        const rs = await merge_lib.merge(pool, [{ from: 1, to: 2 }], {});
        assert.equal(rs.success.length, 0);
        assert.match(rs.failed[0].message, /loyalty_member/);
        assert.equal(pool.queries.filter(q => q.client).map(q => q.sql).includes('ROLLBACK'), true);
    });

    it('should not touch the database for a pair that fails validation', async () => {
        const pool = fake_pool({ customers: [ACTIVE(2)] }); // KH nguồn #1 không tồn tại
        const rs = await merge_lib.merge(pool, [{ from: 1, to: 2 }], {});
        assert.equal(rs.success.length, 0);
        assert.match(rs.failed[0].message, /Không tìm thấy KH nguồn #1/);
        assert.equal(pool.queries.some(q => q.client), false);
    });

    it('should keep going with the remaining pairs after one fails', async () => {
        const pool = fake_pool({ customers: [ACTIVE(1), ACTIVE(2), ACTIVE(3)] });
        const rs = await merge_lib.merge(pool, [{ from: 9, to: 2 }, { from: 1, to: 2 }], {});
        assert.equal(rs.failed.length, 1);
        assert.equal(rs.success.length, 1);
        assert.equal(rs.success[0].from, 1);
    });
});
