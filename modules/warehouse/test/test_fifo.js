const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { allocate } = require('../lib/fifo');

// Helpers
function candidate(id, qty_instock, receive_date, expired_date) {
    return { id, qty_instock, receive_date, expired_date };
}

// ─── FIFO (sorted by receive_date) ───
describe('FIFO allocation', () => {
    it('takes from oldest batch first', () => {
        const candidates = [
            candidate('a', 10, new Date('2025-01-01')),
            candidate('b', 10, new Date('2025-03-01')),
        ];
        const allocs = allocate(candidates, 5);
        assert.equal(allocs.length, 1);
        assert.equal(allocs[0].candidateId, 'a');
        assert.equal(allocs[0].take, 5);
    });

    it('spans multiple batches when one is insufficient', () => {
        const candidates = [
            candidate('a', 3, new Date('2025-01-01')),
            candidate('b', 10, new Date('2025-03-01')),
        ];
        const allocs = allocate(candidates, 8);
        assert.equal(allocs.length, 2);
        assert.equal(allocs[0].candidateId, 'a');
        assert.equal(allocs[0].take, 3);
        assert.equal(allocs[1].candidateId, 'b');
        assert.equal(allocs[1].take, 5);
    });

    it('takes exact stock when requested equals total', () => {
        const candidates = [
            candidate('a', 5, new Date('2025-01-01')),
            candidate('b', 5, new Date('2025-03-01')),
        ];
        const allocs = allocate(candidates, 10);
        assert.equal(allocs.length, 2);
        assert.equal(allocs[0].take, 5);
        assert.equal(allocs[1].take, 5);
    });

    it('throws when stock is insufficient', () => {
        const candidates = [
            candidate('a', 3, new Date('2025-01-01')),
        ];
        assert.throws(() => allocate(candidates, 10), /Số lượng tồn kho không đủ/);
    });

    it('throws for empty candidates when quantity > 0', () => {
        assert.throws(() => allocate([], 5), /Số lượng tồn kho không đủ/);
    });
});

// ─── FEFO (sorted by expired_date) ───
describe('FEFO allocation', () => {
    it('takes from soonest-expiring batch first', () => {
        // Assume caller pre-sorts by expired_date asc (FEFO), allocate respects that order
        const candidates = [
            candidate('exp-soon', 10, new Date('2025-06-01'), new Date('2025-07-01')),
            candidate('exp-later', 10, new Date('2025-01-01'), new Date('2026-01-01')),
        ];
        const allocs = allocate(candidates, 5);
        assert.equal(allocs[0].candidateId, 'exp-soon');
    });

    it('falls through to next batch when first expires first but is insufficient', () => {
        const candidates = [
            candidate('exp-soon', 2, new Date('2025-06-01'), new Date('2025-07-01')),
            candidate('exp-later', 10, new Date('2025-01-01'), new Date('2026-01-01')),
        ];
        const allocs = allocate(candidates, 7);
        assert.equal(allocs.length, 2);
        assert.equal(allocs[0].candidateId, 'exp-soon');
        assert.equal(allocs[0].take, 2);
        assert.equal(allocs[1].candidateId, 'exp-later');
        assert.equal(allocs[1].take, 5);
    });
});

// ─── Edge cases ───
describe('allocate edge cases', () => {
    it('throws for non-array candidates', () => {
        assert.throws(() => allocate(null, 5), /candidates must be an array/);
    });

    it('throws for zero requested', () => {
        assert.throws(() => allocate([], 0), /requested must be a positive number/);
    });

    it('throws for negative requested', () => {
        assert.throws(() => allocate([candidate('a', 10)], -1), /requested must be a positive number/);
    });

    it('handles floating point quantities correctly', () => {
        const candidates = [
            candidate('a', 1.5, new Date('2025-01-01')),
            candidate('b', 2.3, new Date('2025-03-01')),
        ];
        const allocs = allocate(candidates, 2.5);
        assert.equal(allocs[0].take, 1.5);
        assert.equal(allocs[1].take, 1);
    });
});
