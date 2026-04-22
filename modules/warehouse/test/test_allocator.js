const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const InventoryAllocator = require('../lib/inventory-allocator');

function makeLine(id, qty_instock, receive_date, batch_id = null) {
    return { id, qty_instock, receive_date, expired_date: null, batch_id, owner: 1, product: 1 };
}

function makeClient(updateResults) {
    const queries = [];
    return {
        query: async ({ text, values }) => {
            queries.push({ text, values });
            const mode = updateResults.shift();
            if (mode === undefined) return { rows: [{ instock: 0 }] };
            return { rows: [{ instock: mode }] };
        },
        queries,
    };
}

function makeModel(tableName = 'wh_inventory_line') {
    return {
        tableName,
        writes: [],
        async search() { return []; },
        async write(record) { this.writes.push(record); },
    };
}

function makeLog() {
    const errors = [];
    return { error: (...args) => errors.push(args), errors };
}

// ─── allocate(): FIFO/FEFO auto allocation ───
describe('InventoryAllocator.allocate', () => {
    it('throws when total candidate stock is less than requested', async () => {
        const linesModel = { ...makeModel(), async search() { return [makeLine(1, 2, new Date())]; } };
        const allocator = new InventoryAllocator({ linesModel, linesOutModel: makeModel(), log: makeLog() });
        const line = { id: 99, owner: 1, product: 1, loc_from: 1, qty_approved: 10, ship_date: new Date() };
        await assert.rejects(
            () => allocator.allocate(line, { _client: makeClient([]), hold: false }),
            /không đủ/
        );
    });

    it('deducts sequentially across candidates and writes line_out records', async () => {
        const candidates = [makeLine(1, 3, new Date('2025-01-01'), 'b1'), makeLine(2, 10, new Date('2025-02-01'), 'b2')];
        const linesModel = { ...makeModel(), async search() { return candidates; } };
        const linesOutModel = makeModel('wh_inventory_line_out');
        const client = makeClient([7, 5]); // remaining instock after deduction
        const allocator = new InventoryAllocator({ linesModel, linesOutModel, log: makeLog() });

        const line = { id: 99, owner: 1, product: 1, loc_from: 1, qty_approved: 8, ship_date: new Date('2025-03-01') };
        const result = await allocator.allocate(line, { _client: client, hold: false });

        assert.equal(result, true);
        assert.equal(linesOutModel.writes.length, 2);
        assert.equal(linesOutModel.writes[0].line_source, 1);
        assert.equal(linesOutModel.writes[0].quantity, 3);
        assert.equal(linesOutModel.writes[0].batch_id, 'b1');
        assert.equal(linesOutModel.writes[1].line_source, 2);
        assert.equal(linesOutModel.writes[1].quantity, 5);
        assert.equal(linesOutModel.writes[1].batch_id, 'b2');
    });

    it('uses hold SQL variant when options.hold is true', async () => {
        const candidates = [makeLine(1, 10, new Date())];
        const linesModel = { ...makeModel(), async search() { return candidates; } };
        const linesOutModel = makeModel('wh_inventory_line_out');
        const client = makeClient([5]);
        const allocator = new InventoryAllocator({ linesModel, linesOutModel, log: makeLog() });

        const line = { id: 99, owner: 1, product: 1, loc_from: 1, qty_approved: 5, ship_date: new Date() };
        await allocator.allocate(line, { _client: client, hold: true });

        // hold mode must NOT touch last_instock_date
        assert.ok(!client.queries[0].text.includes('last_instock_date='));
    });

    it('rounds instock to zero when residual is within epsilon (floating-point drift)', async () => {
        const candidates = [makeLine(1, 5, new Date())];
        const linesModel = { ...makeModel(), async search() { return candidates; } };
        const linesOutModel = makeModel('wh_inventory_line_out');
        // Residual 0.000001 within epsilon → triggers the rounding UPDATE
        const client = makeClient([0.000001]);
        const allocator = new InventoryAllocator({ linesModel, linesOutModel, log: makeLog() });

        const line = { id: 99, owner: 1, product: 1, loc_from: 1, qty_approved: 5, ship_date: new Date() };
        await allocator.allocate(line, { _client: client, hold: false });

        // 2 queries: deduction UPDATE + rounding UPDATE to force exact zero
        assert.ok(client.queries.length >= 2);
        assert.ok(client.queries[1].text.includes('qty_instock=0'));
    });

    it('produces fifoKey scoped by owner × product × location', () => {
        const allocator = new InventoryAllocator({ linesModel: null, linesOutModel: null, log: makeLog() });
        const key1 = allocator.fifoKey({ owner: 1, product: 2 }, 3);
        const key2 = allocator.fifoKey({ owner: 1, product: 2 }, 4);
        const key3 = allocator.fifoKey({ owner: 2, product: 2 }, 3);
        // Different tenants (owner) or products must never share a lock key
        assert.notEqual(key1, key2);
        assert.notEqual(key1, key3);
        assert.equal(key1, 'whfifo:1:2:3');
    });

    it('fetchCandidates filters by owner, product, positive stock, location, ship_date', async () => {
        let capturedDomains = null;
        let capturedOptions = null;
        const linesModel = {
            ...makeModel(),
            async search(domains, options) {
                capturedDomains = domains;
                capturedOptions = options;
                return [];
            },
        };
        const allocator = new InventoryAllocator({ linesModel, linesOutModel: makeModel(), log: makeLog() });
        const line = { owner: 7, product: 42, loc_from: 3, ship_date: new Date('2025-05-01') };
        await allocator.fetchCandidates(line);

        assert.ok(capturedDomains.some(d => d[0] === 'owner' && d[2] === 7));
        assert.ok(capturedDomains.some(d => d[0] === 'product' && d[2] === 42));
        assert.ok(capturedDomains.some(d => d[0] === 'location' && d[2] === 3));
        assert.ok(capturedDomains.some(d => d[0] === 'qty_instock'));
        assert.ok(capturedDomains.some(d => d[0] === 'receive_date'));
        assert.deepEqual(capturedOptions.orderBy, ['expired_date', 'receive_date', 'asc']);
    });
});

// ─── allocateManual(): explicit source line selection ───
describe('InventoryAllocator.allocateManual', () => {
    it('rejects when selected quantity sum does not equal qty_approved', async () => {
        const linesModel = makeModel();
        const allocator = new InventoryAllocator({ linesModel, linesOutModel: makeModel(), log: makeLog() });
        const line = {
            id: 99, owner: 1, product: 1, qty_approved: 10,
            _allocated: [{ id: 1, qty_select: 3 }, { id: 2, qty_select: 4 }],
        };
        await assert.rejects(
            () => allocator.allocateManual(line, { _client: makeClient([]), hold: false }),
            /Bad data/
        );
    });

    it('rejects when source line belongs to a different owner (cross-tenant leak)', async () => {
        const linesModel = {
            ...makeModel(),
            async findById(id) {
                // source line owned by owner 2, but the ship line claims owner 1
                return { id, owner: 2, product: 1, receive_date: new Date('2025-01-01') };
            },
        };
        const allocator = new InventoryAllocator({ linesModel, linesOutModel: makeModel(), log: makeLog() });
        const line = {
            id: 99, owner: 1, product: 1, qty_approved: 5,
            ship_date: new Date('2025-05-01'),
            _allocated: [{ id: 1, qty_select: 5 }],
        };
        await assert.rejects(
            () => allocator.allocateManual(line, { _client: makeClient([5]), hold: false }),
            /chủ hàng khác/
        );
    });

    it('rejects when source product differs from ship product (data integrity)', async () => {
        const linesModel = {
            ...makeModel(),
            async findById() { return { id: 1, owner: 1, product: 999, receive_date: new Date('2025-01-01') }; },
        };
        const allocator = new InventoryAllocator({ linesModel, linesOutModel: makeModel(), log: makeLog() });
        const line = {
            id: 99, owner: 1, product: 1, qty_approved: 5,
            ship_date: new Date('2025-05-01'),
            _allocated: [{ id: 1, qty_select: 5 }],
        };
        await assert.rejects(
            () => allocator.allocateManual(line, { _client: makeClient([5]), hold: false }),
            /Dữ liệu không hợp lệ/
        );
    });

    it('rejects when ship_date is before source receive_date (can\'t ship before receipt)', async () => {
        const linesModel = {
            ...makeModel(),
            async findById() { return { id: 1, owner: 1, product: 1, receive_date: new Date('2025-06-01') }; },
        };
        const allocator = new InventoryAllocator({ linesModel, linesOutModel: makeModel(), log: makeLog() });
        const line = {
            id: 99, owner: 1, product: 1, qty_approved: 5,
            ship_date: new Date('2025-05-01'),
            _allocated: [{ id: 1, qty_select: 5 }],
        };
        await assert.rejects(
            () => allocator.allocateManual(line, { _client: makeClient([5]), hold: false }),
            /trước khi nhập/
        );
    });

    it('rejects when deduction would drive instock negative', async () => {
        const linesModel = {
            ...makeModel(),
            async findById() { return { id: 1, owner: 1, product: 1, receive_date: new Date('2025-01-01'), batch_id: 'b1' }; },
        };
        const allocator = new InventoryAllocator({ linesModel, linesOutModel: makeModel(), log: makeLog() });
        const line = {
            id: 99, owner: 1, product: 1, qty_approved: 5,
            ship_date: new Date('2025-05-01'),
            _allocated: [{ id: 1, qty_select: 5 }],
        };
        await assert.rejects(
            () => allocator.allocateManual(line, { _client: makeClient([-1]), hold: false }),
            /vượt giới hạn/
        );
    });

    it('succeeds and writes line_out records when all validations pass', async () => {
        const linesModel = {
            ...makeModel(),
            async findById(id) { return { id, owner: 1, product: 1, receive_date: new Date('2025-01-01'), batch_id: 'b' + id }; },
        };
        const linesOutModel = makeModel('wh_inventory_line_out');
        const allocator = new InventoryAllocator({ linesModel, linesOutModel, log: makeLog() });
        const line = {
            id: 99, owner: 1, product: 1, qty_approved: 5,
            ship_date: new Date('2025-05-01'),
            _allocated: [{ id: 1, qty_select: 3 }, { id: 2, qty_select: 2 }],
        };
        const result = await allocator.allocateManual(line, { _client: makeClient([7, 8]), hold: false });

        assert.ok(result.candidates);
        assert.equal(linesOutModel.writes.length, 2);
        assert.equal(linesOutModel.writes[0].batch_id, 'b1');
        assert.equal(linesOutModel.writes[1].batch_id, 'b2');
    });
});
