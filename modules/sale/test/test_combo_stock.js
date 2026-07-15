const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { comboAvailable } = require('../lib/combo_stock');

/* 63A VĐ-3 — tồn combo tính từ SP lẻ. Mock check_availability đếm số lần gọi
 * để chốt "gom 1 lần, không N+1". */
function makeDb(fx) {
    const calls = [];
    const db = {
        getModel: (n) => {
            if (n === 'product.combo') return { search: async () => fx.comboRows || [] };
            if (n === 'sale.order') {
                return {
                    check_availability: async (orderId, owner, ids) => {
                        calls.push({ orderId, owner, ids: [...ids].sort((a, b) => a - b) });
                        return fx.availability || {};
                    },
                };
            }
            throw new Error('no ' + n);
        },
    };
    return { db, calls };
}

describe('sale/lib/combo_stock · comboAvailable — tồn combo = min theo thành phần', () => {
    it('🔺 combo = 2×A + 3×B; A khả dụng 100, B khả dụng 60 → min(floor(100/2), floor(60/3)) = 20', async () => {
        const { db } = makeDb({
            comboRows: [
                { product: 50, item: 101, quantity: 2 },
                { product: 50, item: 102, quantity: 3 },
            ],
            availability: { 101: { instock: 100, pending: 0 }, 102: { instock: 60, pending: 0 } },
        });
        const r = await comboAvailable(db, [50], 73);
        assert.equal(r[50], 20);
    });
    it('🔺 KHẢ DỤNG, không phải tồn thô: A instock 100, pending 20 → tính trên 80 → floor(80/2) = 40', async () => {
        const { db } = makeDb({
            comboRows: [{ product: 50, item: 101, quantity: 2 }],
            availability: { 101: { instock: 100, pending: 20 } },
        });
        const r = await comboAvailable(db, [50], 73);
        assert.equal(r[50], 40);
    });
    it('🔺 một thành phần HẾT (khả dụng 0) → tồn combo = 0', async () => {
        const { db } = makeDb({
            comboRows: [
                { product: 50, item: 101, quantity: 2 },
                { product: 50, item: 102, quantity: 1 },
            ],
            availability: { 101: { instock: 100, pending: 0 }, 102: { instock: 5, pending: 5 } },
        });
        const r = await comboAvailable(db, [50], 73);
        assert.equal(r[50], 0);
    });
    it('khả dụng ÂM (pending vượt tồn) → chặn về 0, không ra tồn combo âm', async () => {
        const { db } = makeDb({
            comboRows: [{ product: 50, item: 101, quantity: 2 }],
            availability: { 101: { instock: 3, pending: 9 } },
        });
        const r = await comboAvailable(db, [50], 73);
        assert.equal(r[50], 0);
    });
    it('floor: 5×A, A khả dụng 9 → 1 combo (không bán combo lẻ)', async () => {
        const { db } = makeDb({
            comboRows: [{ product: 50, item: 101, quantity: 5 }],
            availability: { 101: { instock: 9, pending: 0 } },
        });
        const r = await comboAvailable(db, [50], 73);
        assert.equal(r[50], 1);
    });
    it('🔺 KHÔNG N+1: nhiều combo → check_availability đúng 1 LẦN với union item của mọi combo', async () => {
        const { db, calls } = makeDb({
            comboRows: [
                { product: 50, item: 101, quantity: 2 },
                { product: 50, item: 102, quantity: 3 },
                { product: 51, item: 102, quantity: 1 }, // 102 chung 2 combo
                { product: 51, item: 103, quantity: 4 },
            ],
            availability: {
                101: { instock: 10, pending: 0 },
                102: { instock: 12, pending: 0 },
                103: { instock: 8, pending: 0 },
            },
        });
        const r = await comboAvailable(db, [50, 51], 73);
        assert.equal(calls.length, 1); // gom 1 lần
        assert.deepEqual(calls[0].ids, [101, 102, 103]); // union, không trùng
        assert.equal(calls[0].owner, 73);
        assert.equal(r[50], Math.min(Math.floor(10 / 2), Math.floor(12 / 3))); // 4
        assert.equal(r[51], Math.min(Math.floor(12 / 1), Math.floor(8 / 4)));  // 2
    });
    it('combo không có thành phần / định mức hỏng (≤0) / thiếu owner → 0, không lỗi', async () => {
        const { db: dbEmpty } = makeDb({ comboRows: [] });
        assert.deepEqual(await comboAvailable(dbEmpty, [50], 73), { 50: 0 });

        const { db: dbBad } = makeDb({
            comboRows: [{ product: 50, item: 101, quantity: 0 }],
            availability: { 101: { instock: 100, pending: 0 } },
        });
        assert.equal((await comboAvailable(dbBad, [50], 73))[50], 0);

        const { db: dbNoOwner, calls } = makeDb({ comboRows: [{ product: 50, item: 101, quantity: 1 }] });
        assert.equal((await comboAvailable(dbNoOwner, [50], null))[50], 0);
        assert.equal(calls.length, 0); // không owner → không query tồn

        assert.deepEqual(await comboAvailable(dbEmpty, [], 73), {});
    });
});
